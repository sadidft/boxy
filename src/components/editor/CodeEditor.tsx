import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { Compartment, EditorSelection, EditorState, Prec, type Extension } from '@codemirror/state';
import { EditorView, keymap, placeholder as placeholderExt } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentLess, indentMore } from '@codemirror/commands';
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { acceptCompletion, completionStatus, startCompletion } from '@codemirror/autocomplete';
import { diagnosticCount, nextDiagnostic } from '@codemirror/lint';
import { markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { tags } from '@lezer/highlight';
import { boxyTemplate, templateContext, type TemplateContext } from './cm/template';

/**
 * The Card text editor: CodeMirror 6 with Markdown awareness and Boxy's template language
 * (colours, completion, linting). Loaded lazily; CardEditor falls back to a textarea while it loads.
 */

export interface CodeEditorHandle {
  focus(): void;
  /** Replaces the selection with `text` and leaves the cursor after it (or selects `select` inside it). */
  insert(text: string, select?: [number, number]): void;
  /** Wraps the selection (or a placeholder) with markers; unwraps when already wrapped. */
  wrap(before: string, after: string, placeholder: string): void;
  /** Adds (or removes) a prefix on every selected line. */
  prefixLines(prefix: string): void;
  /** Opens the variable completion at the cursor, inserting `{{}}` when needed. */
  insertVariable(): void;
  nextHint(): void;
  getSelection(): { from: number; to: number; text: string };
}

export interface CodeEditorProps {
  value: string;
  /**
   * Bump when `value` changed outside the editor (another Card, a restored version, undo elsewhere). The editor
   * is otherwise the owner of its text: it never re-reads `value` on its own, so a fast typist cannot be undone by
   * a render that lags one keystroke behind.
   */
  version: number;
  onChange: (next: string) => void;
  context: TemplateContext;
  ariaLabel: string;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
  /** Ctrl/Cmd+Enter. The event does not bubble further when handled here. */
  onSubmit?: () => void;
  /** Focus left the editor (a good moment to save). */
  onBlur?: () => void;
  onHints?: (count: number) => void;
}

const markdownHighlight = HighlightStyle.define([
  { tag: tags.heading, class: 'cm-md-heading' },
  { tag: tags.strong, class: 'cm-md-strong' },
  { tag: tags.emphasis, class: 'cm-md-em' },
  { tag: tags.strikethrough, class: 'cm-md-strike' },
  { tag: tags.monospace, class: 'cm-md-code' },
  { tag: tags.link, class: 'cm-md-link' },
  { tag: tags.url, class: 'cm-md-url' },
  { tag: tags.quote, class: 'cm-md-quote' },
  { tag: tags.processingInstruction, class: 'cm-md-mark' },
  { tag: tags.contentSeparator, class: 'cm-md-mark' },
  { tag: tags.list, class: 'cm-md-list' },
]);

function insertTwoSpaces(view: EditorView): boolean {
  if (completionStatus(view.state) === 'active') return acceptCompletion(view);
  if (view.state.selection.ranges.some((r) => !r.empty)) return indentMore(view);
  view.dispatch(
    view.state.changeByRange((r) => ({
      changes: { from: r.from, to: r.to, insert: '  ' },
      range: EditorSelection.cursor(r.from + 2),
    })),
    { userEvent: 'input', scrollIntoView: true },
  );
  return true;
}

function wrapSelection(view: EditorView, before: string, after: string, placeholder: string): boolean {
  view.dispatch(
    view.state.changeByRange((r) => {
      const outer = view.state.sliceDoc(r.from - before.length, r.to + after.length);
      const inner = view.state.sliceDoc(r.from, r.to);
      if (r.from >= before.length && outer === before + inner + after) {
        // Already wrapped: unwrap.
        return {
          changes: [
            { from: r.from - before.length, to: r.from },
            { from: r.to, to: r.to + after.length },
          ],
          range: EditorSelection.range(r.from - before.length, r.to - before.length),
        };
      }
      if (inner.startsWith(before) && inner.endsWith(after) && inner.length >= before.length + after.length) {
        const stripped = inner.slice(before.length, inner.length - after.length);
        return {
          changes: { from: r.from, to: r.to, insert: stripped },
          range: EditorSelection.range(r.from, r.from + stripped.length),
        };
      }
      const text = inner || placeholder;
      return {
        changes: { from: r.from, to: r.to, insert: before + text + after },
        range: EditorSelection.range(r.from + before.length, r.from + before.length + text.length),
      };
    }),
    { userEvent: 'input', scrollIntoView: true },
  );
  view.focus();
  return true;
}

function prefixLines(view: EditorView, prefix: string): boolean {
  const { state } = view;
  const changes: { from: number; to?: number; insert?: string }[] = [];
  const seen = new Set<number>();
  let allPrefixed = true;
  const lines: number[] = [];
  for (const r of state.selection.ranges) {
    for (let pos = r.from; ;) {
      const line = state.doc.lineAt(pos);
      if (!seen.has(line.from)) {
        seen.add(line.from);
        lines.push(line.from);
        if (!line.text.startsWith(prefix)) allPrefixed = false;
      }
      if (line.to >= r.to) break;
      pos = line.to + 1;
    }
  }
  for (const from of lines) {
    if (allPrefixed) changes.push({ from, to: from + prefix.length });
    else changes.push({ from, insert: prefix });
  }
  view.dispatch({ changes, userEvent: 'input', scrollIntoView: true });
  view.focus();
  return true;
}

function insertVariableAtCursor(view: EditorView): boolean {
  const { from, to } = view.state.selection.main;
  const line = view.state.doc.lineAt(from);
  const before = line.text.slice(0, from - line.from);
  const open = before.lastIndexOf('{{');
  const inside = open !== -1 && !before.slice(open).includes('}}');
  if (!inside) {
    const selected = view.state.sliceDoc(from, to);
    view.dispatch({
      changes: { from, to, insert: `{{${selected}}}` },
      selection: { anchor: from + 2 + selected.length },
      userEvent: 'input',
    });
  }
  view.focus();
  startCompletion(view);
  return true;
}

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  { value, version, onChange, context, ariaLabel, placeholder, className, autoFocus, onSubmit, onBlur, onHints },
  ref,
) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const latest = useRef({ onChange, onSubmit, onBlur, onHints, value });
  latest.current = { onChange, onSubmit, onBlur, onHints, value };
  const contextCompartment = useRef(new Compartment());
  const attrsCompartment = useRef(new Compartment());

  useLayoutEffect(() => {
    if (!host.current) return;
    const extensions: Extension[] = [
      history(),
      EditorView.lineWrapping,
      indentUnit.of('  '),
      markdownLanguage,
      syntaxHighlighting(markdownHighlight),
      contextCompartment.current.of(templateContext.of(context)),
      attrsCompartment.current.of(
        EditorView.contentAttributes.of({
          'aria-label': ariaLabel,
          spellcheck: 'true',
          autocapitalize: 'sentences',
          autocorrect: 'on',
        }),
      ),
      boxyTemplate(),
      placeholderExt(placeholder ?? ''),
      Prec.highest(
        EditorView.domEventHandlers({
          keydown: (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && latest.current.onSubmit) {
              e.preventDefault();
              e.stopPropagation();
              latest.current.onSubmit();
              return true;
            }
            return false;
          },
          blur: () => {
            latest.current.onBlur?.();
            return false;
          },
        }),
      ),
      Prec.high(
        keymap.of([
          { key: 'Tab', run: insertTwoSpaces },
          { key: 'Shift-Tab', run: (v) => (v.state.selection.ranges.some((r) => !r.empty) ? indentLess(v) : false) },
          { key: 'Mod-b', run: (v) => wrapSelection(v, '**', '**', 'text') },
          { key: 'Mod-i', run: (v) => wrapSelection(v, '_', '_', 'text') },
          { key: 'Mod-Shift-v', run: insertVariableAtCursor },
        ]),
      ),
      keymap.of([...markdownKeymap, ...historyKeymap, ...defaultKeymap.filter((b) => b.key !== 'Mod-Enter')]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) latest.current.onChange(update.state.doc.toString());
        if (latest.current.onHints && (update.docChanged || update.transactions.some((tr) => tr.effects.length))) {
          latest.current.onHints(diagnosticCount(update.state));
        }
      }),
    ];
    const view = new EditorView({
      state: EditorState.create({ doc: latest.current.value, extensions }),
      parent: host.current,
    });
    viewRef.current = view;
    if (autoFocus) view.focus();
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The editor is created once; later prop changes are applied through dispatch below.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // External value changes (restore, undo elsewhere, another device) replace the document.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const next = latest.current.value;
    const current = view.state.doc.toString();
    if (current === next) return;
    const anchor = Math.min(view.state.selection.main.anchor, next.length);
    view.dispatch({
      changes: { from: 0, to: current.length, insert: next },
      selection: { anchor },
      userEvent: 'external',
    });
  }, [version]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: contextCompartment.current.reconfigure(templateContext.of(context)) });
  }, [context]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: attrsCompartment.current.reconfigure(
        EditorView.contentAttributes.of({
          'aria-label': ariaLabel,
          spellcheck: 'true',
          autocapitalize: 'sentences',
          autocorrect: 'on',
        }),
      ),
    });
  }, [ariaLabel]);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => viewRef.current?.focus(),
      insert: (text, select) => {
        const view = viewRef.current;
        if (!view) return;
        const { from, to } = view.state.selection.main;
        const selection = select
          ? EditorSelection.range(from + select[0], from + select[1])
          : EditorSelection.cursor(from + text.length);
        view.dispatch({ changes: { from, to, insert: text }, selection, userEvent: 'input', scrollIntoView: true });
        view.focus();
      },
      wrap: (before, after, placeholder) =>
        viewRef.current && wrapSelection(viewRef.current, before, after, placeholder),
      prefixLines: (prefix) => viewRef.current && prefixLines(viewRef.current, prefix),
      insertVariable: () => viewRef.current && insertVariableAtCursor(viewRef.current),
      nextHint: () => {
        const view = viewRef.current;
        if (!view) return;
        view.focus();
        nextDiagnostic(view);
      },
      getSelection: () => {
        const view = viewRef.current;
        if (!view) return { from: 0, to: 0, text: '' };
        const { from, to } = view.state.selection.main;
        return { from, to, text: view.state.sliceDoc(from, to) };
      },
    }),
    [],
  );

  return <div ref={host} className={`boxy-cm ${className ?? ''}`} data-testid="card-editor" />;
});

export default CodeEditor;
