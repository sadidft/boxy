import { Facet, Prec, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, keymap, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { linter, type Action, type Diagnostic } from '@codemirror/lint';
import {
  autocompletion,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { BUILTINS, FILTER_NAMES, FILTERS_WITH_VALUE } from '@/core/template';
import { lintTemplate, scanExpressions, variableNames, type LintDiagnostic } from '@/core/template/lint';

/**
 * Boxy's template language inside CodeMirror: `{{name|filter}}` is coloured, checked and completed.
 * Everything that depends on the rest of the app (other Cards' variables, global values, translations)
 * arrives through the `templateContext` facet so the editor component can reconfigure it on the fly.
 */

export interface TemplateContext {
  /** Variable names used by other Cards, most common first. */
  knownVars: readonly string[];
  /** Keys of defined global values. */
  globals: readonly string[];
  /** Names of counters that exist already. */
  counters: readonly string[];
  /** Translates a diagnostic into a sentence. */
  message: (d: LintDiagnostic) => string;
  /** Label of the quick fix button for a diagnostic. */
  fixLabel: (d: LintDiagnostic) => string;
  /** Short labels for the completion list ("built-in", "variable", "filter" ...). */
  detail: (kind: 'builtin' | 'variable' | 'variableElsewhere' | 'global' | 'counter' | 'filter' | 'scope') => string;
}

const noContext: TemplateContext = {
  knownVars: [],
  globals: [],
  counters: [],
  message: (d) => d.code,
  fixLabel: (d) => d.fix?.insert ?? '',
  detail: (k) => k,
};

export const templateContext = Facet.define<TemplateContext, TemplateContext>({
  combine: (values) => values[values.length - 1] ?? noContext,
});

// Decorations ------------------------------------------------------------------------------------

const okMark = Decoration.mark({ class: 'cm-boxy-var' });
const badMark = Decoration.mark({ class: 'cm-boxy-var cm-boxy-var-bad' });
const BIG_DOC = 100_000;

function buildDecorations(view: EditorView): DecorationSet {
  const doc = view.state.doc;
  const ranges: { from: number; to: number; mark: Decoration }[] = [];
  const scan = (text: string, base: number) => {
    for (const e of scanExpressions(text)) {
      if (e.to <= e.from) continue;
      ranges.push({ from: base + e.from, to: base + e.to, mark: e.node ? okMark : badMark });
    }
  };
  if (doc.length <= BIG_DOC) scan(doc.toString(), 0);
  else for (const r of view.visibleRanges) scan(doc.sliceString(r.from, r.to), r.from);
  ranges.sort((a, b) => a.from - b.from);
  return Decoration.set(ranges.map((r) => r.mark.range(r.from, r.to)));
}

const variableHighlight = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || (update.viewportChanged && update.state.doc.length > BIG_DOC))
        this.decorations = buildDecorations(update.view);
    }
  },
  { decorations: (v) => v.decorations },
);

// Lint ---------------------------------------------------------------------------------------------

function toDiagnostic(d: LintDiagnostic, ctx: TemplateContext): Diagnostic {
  const actions: Action[] = [];
  const fix = d.fix;
  if (fix) {
    actions.push({
      name: ctx.fixLabel(d),
      apply: (view) => {
        view.dispatch({ changes: { from: fix.from, to: fix.to, insert: fix.insert }, userEvent: 'input.fix' });
      },
    });
  }
  return {
    from: d.from,
    to: Math.max(d.to, d.from + 1),
    severity: d.severity,
    message: ctx.message(d),
    source: 'boxy',
    actions,
  };
}

const templateLinter = linter(
  (view) => {
    const ctx = view.state.facet(templateContext);
    const doc = view.state.doc;
    if (doc.length > BIG_DOC) return [];
    const text = doc.toString();
    // Nothing is reported for the span the user is typing in right now; it shows once the cursor leaves it.
    const cursor = view.hasFocus ? view.state.selection.main.head : -1;
    return lintTemplate(text, { knownVars: ctx.knownVars, globals: ctx.globals.length ? ctx.globals : undefined })
      .filter((d) => !(d.from <= cursor && cursor <= d.to))
      .map((d) => toDiagnostic(d, ctx));
  },
  {
    delay: 350,
    needsRefresh: (update) =>
      update.selectionSet ||
      update.focusChanged ||
      update.startState.facet(templateContext) !== update.state.facet(templateContext),
  },
);

// Completion ---------------------------------------------------------------------------------------

const NAME_TYPED = /^\s*([A-Za-z_][A-Za-z0-9_]*:?[A-Za-z0-9_]*|)$/;
const FMT_PRESETS = ['DD MMM YYYY', 'YYYY-MM-DD', 'D MMMM YYYY', 'dddd, D MMMM', 'HH:mm', 'DD/MM/YYYY'];

/** Inserts `text` and, unless the braces are already closed right after the cursor, the closing `}}` too. */
function applyName(text: string, closeAfter = true) {
  return (view: EditorView, _c: Completion, from: number, to: number) => {
    const after = view.state.sliceDoc(to, to + 2);
    const closed = after === '}}';
    const insert = closeAfter && !closed ? `${text}}}` : text;
    const anchor = from + insert.length + (closed && closeAfter ? 2 : 0);
    view.dispatch({ changes: { from, to, insert }, selection: { anchor }, userEvent: 'input.complete' });
  };
}

/** Inserts a scope prefix and opens the list of names in that scope. */
function applyScope(scope: 'global' | 'counter') {
  return (view: EditorView, _c: Completion, from: number, to: number) => {
    view.dispatch({
      changes: { from, to, insert: `${scope}:` },
      selection: { anchor: from + scope.length + 1 },
      userEvent: 'input.complete',
    });
    startCompletion(view);
  };
}

function nameOptions(ctx: TemplateContext, typed: string, ownVars: string[]): Completion[] {
  const colon = typed.indexOf(':');
  if (colon !== -1) {
    const scope = typed.slice(0, colon).toLowerCase();
    if (scope === 'global')
      return ctx.globals.map((g) => ({
        label: `global:${g}`,
        type: 'variable',
        detail: ctx.detail('global'),
        apply: applyName(`global:${g}`),
      }));
    if (scope === 'counter')
      return ctx.counters.map((c) => ({
        label: `counter:${c}`,
        type: 'variable',
        detail: ctx.detail('counter'),
        apply: applyName(`counter:${c}`),
      }));
    return [];
  }
  const out: Completion[] = [];
  const seen = new Set<string>();
  for (const v of ownVars) {
    seen.add(v);
    out.push({ label: v, type: 'variable', detail: ctx.detail('variable'), boost: 3, apply: applyName(v) });
  }
  for (const v of ctx.knownVars) {
    if (seen.has(v)) continue;
    seen.add(v);
    out.push({ label: v, type: 'variable', detail: ctx.detail('variableElsewhere'), boost: 2, apply: applyName(v) });
  }
  for (const b of BUILTINS)
    out.push({
      label: b,
      type: 'keyword',
      detail: ctx.detail('builtin'),
      boost: b === 'date' || b === 'time' ? 1 : 0,
      apply: applyName(b),
    });
  out.push({
    label: 'global:',
    type: 'namespace',
    detail: ctx.detail('scope'),
    boost: -1,
    apply: applyScope('global'),
  });
  out.push({
    label: 'counter:',
    type: 'namespace',
    detail: ctx.detail('scope'),
    boost: -1,
    apply: applyScope('counter'),
  });
  for (const g of ctx.globals.slice(0, 20))
    out.push({
      label: `global:${g}`,
      type: 'variable',
      detail: ctx.detail('global'),
      boost: -2,
      apply: applyName(`global:${g}`),
    });
  for (const c of ctx.counters.slice(0, 20))
    out.push({
      label: `counter:${c}`,
      type: 'variable',
      detail: ctx.detail('counter'),
      boost: -2,
      apply: applyName(`counter:${c}`),
    });
  return out;
}

function filterOptions(ctx: TemplateContext): Completion[] {
  const detail = ctx.detail('filter');
  const out: Completion[] = FILTER_NAMES.map((f) => {
    const needsValue = FILTERS_WITH_VALUE.includes(f);
    return { label: f, type: 'function', detail, apply: applyName(needsValue ? `${f}:` : f, false) };
  });
  for (const p of FMT_PRESETS)
    out.push({ label: `fmt:${p}`, type: 'function', detail, boost: -1, apply: applyName(`fmt:${p}`, false) });
  return out;
}

export function templateCompletionSource(context: CompletionContext): CompletionResult | null {
  const line = context.state.doc.lineAt(context.pos);
  const before = line.text.slice(0, context.pos - line.from);
  const open = before.lastIndexOf('{{');
  if (open === -1) return null;
  if (open > 0 && before[open - 1] === '\\') return null;
  const inner = before.slice(open + 2);
  if (inner.includes('}}')) return null;
  const ctx = context.state.facet(templateContext);

  const pipe = inner.lastIndexOf('|');
  if (pipe === -1) {
    const m = inner.match(NAME_TYPED);
    if (!m) return null;
    const typed = m[1] ?? '';
    const doc = context.state.doc;
    // Variables of this Card, except the one being typed right now.
    const ownVars = doc.length <= BIG_DOC ? variableNames(doc.toString(), line.from + open) : [];
    const options = nameOptions(ctx, typed, ownVars);
    if (!options.length) return null;
    return { from: context.pos - typed.length, options, validFor: /^[A-Za-z0-9_:]*$/ };
  }

  const afterPipe = inner.slice(pipe + 1);
  if (afterPipe.includes(':') && !/^\s*fmt:/i.test(afterPipe)) return null;
  const typed = afterPipe.replace(/^\s+/, '');
  if (!/^[A-Za-z]*(:.*)?$/.test(typed)) return null;
  return { from: context.pos - typed.length, options: filterOptions(ctx), validFor: /^[A-Za-z]*(:[^|}]*)?$/ };
}

// Closing braces -----------------------------------------------------------------------------------

/**
 * Typing the second `{` of `{{` adds `}}` after the cursor (unless they are already there), and typing
 * `}` in front of an automatically added closer steps over it instead of doubling it.
 */
const closeBraces = EditorView.inputHandler.of((view, from, to, text) => {
  if (from !== to) return false;
  const state = view.state;
  if (text === '}') {
    if (state.sliceDoc(from, from + 1) !== '}') return false;
    const line = state.doc.lineAt(from);
    const before = line.text.slice(0, from - line.from);
    const open = before.lastIndexOf('{{');
    if (open === -1 || before.slice(open).includes('}}')) return false;
    view.dispatch({ selection: { anchor: from + 1 }, userEvent: 'input.type' });
    return true;
  }
  if (text !== '{' || from === 0) return false;
  if (state.sliceDoc(from - 1, from) !== '{') return false;
  if (state.sliceDoc(from - 2, from - 1) === '\\') return false;
  if (state.sliceDoc(from, from + 2) === '}}') return false;
  const line = state.doc.lineAt(from);
  const rest = line.text.slice(from - line.from);
  // Inside an open expression already: do not add a second closer.
  const openBefore = line.text.slice(0, from - line.from).lastIndexOf('{{');
  if (openBefore !== -1 && !line.text.slice(openBefore, from - line.from).includes('}}') && rest.includes('}}'))
    return false;
  view.dispatch({ changes: { from, to, insert: '{}}' }, selection: { anchor: from + 1 }, userEvent: 'input.type' });
  startCompletion(view);
  return true;
});

/** Backspace right after `{{` with `}}` following removes the whole pair. */
const deletePair = keymap.of([
  {
    key: 'Backspace',
    run: (view) => {
      const { from, to } = view.state.selection.main;
      if (from !== to || from < 2) return false;
      if (view.state.sliceDoc(from - 2, from + 2) !== '{{}}') return false;
      view.dispatch({ changes: { from: from - 2, to: from + 2, insert: '' }, userEvent: 'delete.backward' });
      return true;
    },
  },
]);

export function boxyTemplate(): Extension {
  return [
    variableHighlight,
    templateLinter,
    autocompletion({
      override: [templateCompletionSource],
      icons: false,
      activateOnTyping: true,
      maxRenderedOptions: 40,
      closeOnBlur: true,
    }),
    closeBraces,
    Prec.high(deletePair),
  ];
}
