import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { Card, LabelColor, TableBody, TextBody } from '@/data/types';
import { updateCard } from '@/data/repo/cards';
import { renderMarkdown } from '@/core/markdown';
import { parseTemplate } from '@/core/template';
import { variableNames } from '@/core/template/lint';
import { copyCard, needsFill } from '@/app/actions';
import { useSettings } from '@/app/settings-store';
import { registerDraftFlusher } from '@/app/drafts';
import { labelColors } from '@/styles/tokens';
import { useAllTags, useCards, useCounters, useGlobals } from '@/hooks/data';
import { useFormat, modKey } from '@/hooks/format';
import { Icon } from '@/components/ui/Icon';
import { Button, IconButton, Menu, Tooltip, type MenuItemSpec } from '@/components/ui/primitives';
import { TableEditor } from './TableEditor';
import { HistoryPanel } from './HistoryPanel';
import type { CodeEditorHandle } from './CodeEditor';
import type { TemplateContext } from './cm/template';
import { lintFixLabel, lintMessage, type Translate } from './lintText';

const AUTOSAVE_MS = 500;

// CodeMirror is its own chunk; the textarea below stands in until it arrives (and whenever the simple editor is on).
const CodeEditor = lazy(() => import('./CodeEditor'));

export interface CardEditorProps {
  card: Card;
  onClose: () => void;
  onNeedsFill: (card: Card) => void;
  fullscreen?: boolean;
}

interface Draft {
  title: string;
  md: string;
  table: TableBody;
  tags: string[];
}

const draftOf = (card: Card): Draft => ({
  title: card.title,
  md: card.type === 'text' ? (card.body as TextBody).md : '',
  table: card.type === 'table' ? (card.body as TableBody) : { columns: [], rows: [], footer: {} },
  tags: card.tags,
});

const BUILTIN_SNIPPETS: { key: string; snippet: string }[] = [
  { key: 'builtinCustom', snippet: '{{name}}' },
  { key: 'builtinDate', snippet: '{{date}}' },
  { key: 'builtinTime', snippet: '{{time}}' },
  { key: 'builtinDatetime', snippet: '{{datetime}}' },
  { key: 'builtinWeekday', snippet: '{{weekday}}' },
  { key: 'builtinMonth', snippet: '{{month}}' },
  { key: 'builtinYear', snippet: '{{year}}' },
  { key: 'builtinRandom', snippet: '{{random}}' },
  { key: 'builtinUuid', snippet: '{{uuid}}' },
  { key: 'builtinClipboard', snippet: '{{clipboard}}' },
  { key: 'builtinCounter', snippet: '{{counter:invoice}}' },
  { key: 'builtinGlobal', snippet: '{{global:signature}}' },
];

// Variable names per Card, kept by Card identity: unchanged Cards keep their object across saves (see
// `cachedCard`), so a save in a large Box scans only the Cards that changed.
const variablesByCard = new WeakMap<Card, string[]>();
function variablesOf(card: Card): string[] {
  let names = variablesByCard.get(card);
  if (!names) {
    names = variableNames((card.body as TextBody).md);
    variablesByCard.set(card, names);
  }
  return names;
}

export function CardEditor({ card, onClose, onNeedsFill, fullscreen }: CardEditorProps) {
  const { t } = useTranslation();
  // The linter takes a plain (key, options) => string; i18next's TFunction overloads do not narrow to that.
  const tr = useCallback<Translate>((key, opts) => t(key, opts ?? {}), [t]);
  const fmt = useFormat();
  const [draft, setDraft] = useState<Draft>(() => draftOf(card));
  const [mode, setMode] = useState<'write' | 'preview' | 'history'>('write');
  const [status, setStatus] = useState<'saved' | 'dirty' | 'saving'>('saved');
  const [tagInput, setTagInput] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(draft);
  const lastSaved = useRef(draftOf(card));
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editorRef = useRef<CodeEditorHandle>(null);
  const [hints, setHints] = useState(0);
  // Counts the times the draft was replaced from outside the editor (see CodeEditor `version`).
  const [docVersion, setDocVersion] = useState(0);
  const allTags = useAllTags();
  const plainEditor = useSettings((s) => s.settings.plainEditor);
  const boxCards = useCards(card.type === 'text' ? card.boxId : undefined, '*');
  const globals = useGlobals();
  const counters = useCounters();
  latest.current = draft;

  // Variables used by the other Cards of this Box, most used first (for completion and typo hints).
  // Keyed by content so that routine saves (which refresh the Card list) do not reconfigure the editor.
  const knownVarsKey = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of boxCards ?? []) {
      if (c.id === card.id || c.type !== 'text') continue;
      for (const v of variablesOf(c)) counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name]) => name)
      .join('\n');
  }, [boxCards, card.id]);
  const globalsKey = (globals ?? []).map((g) => g.key).join('\n');
  const countersKey = (counters ?? []).map((c) => c.name).join('\n');
  const editorContext = useMemo<TemplateContext>(
    () => ({
      knownVars: knownVarsKey ? knownVarsKey.split('\n') : [],
      globals: globalsKey ? globalsKey.split('\n') : [],
      counters: countersKey ? countersKey.split('\n') : [],
      message: (d) => lintMessage(tr, d),
      fixLabel: (d) => lintFixLabel(tr, d),
      detail: (kind) => t(`editor.complete${kind[0]!.toUpperCase()}${kind.slice(1)}`),
    }),
    [knownVarsKey, globalsKey, countersKey, t, tr],
  );

  // Reset when a different card opens.
  useEffect(() => {
    const d = draftOf(card);
    setDraft(d);
    lastSaved.current = d;
    setStatus('saved');
    setMode('write');
    setDocVersion((v) => v + 1);
  }, [card.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Adopt content written by someone else (history restore, undo, another tab) when there is no unsaved draft.
  useEffect(() => {
    if (status !== 'saved') return;
    const d = draftOf(card);
    const prev = lastSaved.current;
    if (
      d.title === prev.title &&
      d.md === prev.md &&
      d.tags.join('\u0000') === prev.tags.join('\u0000') &&
      JSON.stringify(d.table) === JSON.stringify(prev.table)
    )
      return;
    setDraft(d);
    lastSaved.current = d;
    if (d.md !== prev.md) setDocVersion((v) => v + 1);
  }, [card, status]);

  const persist = useCallback(async () => {
    const d = latest.current;
    const prev = lastSaved.current;
    if (d.title === prev.title && d.md === prev.md && d.table === prev.table && d.tags === prev.tags) {
      setStatus('saved');
      return;
    }
    setStatus('saving');
    await updateCard(card.boxId, card.id, {
      title: d.title,
      tags: d.tags,
      body: card.type === 'text' ? { md: d.md } : d.table,
    });
    lastSaved.current = d;
    setStatus('saved');
  }, [card.boxId, card.id, card.type]);

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    return persist();
  }, [persist]);

  const change = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setStatus('dirty');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void persist(), AUTOSAVE_MS);
  };

  // Flush on hide/unmount so nothing is lost when the tab closes, and register with the draft flushers so a planned
  // reload (applying an update) saves first instead of racing `pagehide`.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    const unregister = registerDraftFlusher(flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
      unregister();
      void flush();
    };
  }, [flush]);

  const parsed = useMemo(() => (card.type === 'text' ? parseTemplate(draft.md) : null), [card.type, draft.md]);
  const previewHtml = useMemo(() => (mode === 'preview' ? renderMarkdown(draft.md) : ''), [mode, draft.md]);

  /** Replaces the textarea selection and restores focus; `select` picks a range inside the inserted text. */
  const plainReplace = (before: string, text: string, after: string, select?: [number, number]) => {
    const el = textareaRef.current;
    if (!el) {
      change({ md: draft.md + before + text + after });
      return;
    }
    const start = el.selectionStart ?? draft.md.length;
    const end = el.selectionEnd ?? start;
    const inner = text || draft.md.slice(start, end);
    const insert = before + inner + after;
    change({ md: draft.md.slice(0, start) + insert + draft.md.slice(end) });
    requestAnimationFrame(() => {
      el.focus();
      if (select) el.setSelectionRange(start + select[0], start + select[1]);
      else el.setSelectionRange(start + before.length, start + before.length + inner.length);
    });
  };

  const insertAtCursor = (snippet: string) => {
    const name = snippet.match(/^\{\{([A-Za-z_]+)\}\}$/)?.[1];
    const select: [number, number] | undefined = name === 'name' ? [2, 2 + name.length] : undefined;
    if (editorRef.current) editorRef.current.insert(snippet, select);
    else plainReplace('', snippet, '', select ?? [snippet.length, snippet.length]);
  };

  const toolbar = {
    bold: () => (editorRef.current ? editorRef.current.wrap('**', '**', 'text') : plainReplace('**', '', '**')),
    italic: () => (editorRef.current ? editorRef.current.wrap('_', '_', 'text') : plainReplace('_', '', '_')),
    code: () => (editorRef.current ? editorRef.current.wrap('`', '`', 'code') : plainReplace('`', '', '`')),
    link: () =>
      editorRef.current ? editorRef.current.wrap('[', '](https://)', 'text') : plainReplace('[', '', '](https://)'),
    list: () => (editorRef.current ? editorRef.current.prefixLines('- ') : plainReplace('- ', '', '')),
    variable: () => (editorRef.current ? editorRef.current.insertVariable() : plainReplace('{{', 'name', '}}', [2, 6])),
  };

  const addTag = (raw: string) => {
    const tag = raw.trim().replace(/^#/, '').replace(/,+$/, '');
    if (!tag) return;
    if (draft.tags.some((x) => x.toLowerCase() === tag.toLowerCase())) return;
    change({ tags: [...draft.tags, tag] });
    setTagInput('');
  };

  const copyNow = async () => {
    await flush();
    const current: Card = {
      ...card,
      title: draft.title,
      tags: draft.tags,
      body: card.type === 'text' ? { md: draft.md } : draft.table,
    };
    if (needsFill(current)) onNeedsFill(current);
    else await copyCard(current);
  };

  const labelMenu: MenuItemSpec[] = [
    {
      id: 'none',
      label: t('cards.noLabel'),
      checked: !card.label,
      onSelect: () => void updateCard(card.boxId, card.id, { label: null }),
    },
    ...labelColors.map((c) => ({
      id: c,
      label: t(`cards.labels.${c}`),
      checked: card.label === c,
      onSelect: () => void updateCard(card.boxId, card.id, { label: c as LabelColor }),
    })),
  ];

  return (
    <div
      className={`flex h-full flex-col bg-surface ${fullscreen ? '' : 'border-l border-line'}`}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          void copyNow();
        }
      }}
    >
      <header className="flex items-center gap-1 border-b border-line px-2 py-1.5">
        <IconButton
          icon={fullscreen ? 'arrow-left' : 'x'}
          label={t('editor.closeEditor')}
          onClick={() => void flush().then(onClose)}
        />
        <span
          className={`flex h-[22px] w-[22px] items-center justify-center rounded-[6px] text-[var(--bg)] ${card.type === 'table' ? 'bg-label-amber' : 'bg-label-mint'}`}
          aria-hidden="true"
        >
          <Icon name={card.type === 'table' ? 'table' : 'file-text'} size={13} strokeWidth={2.4} />
        </span>
        <span className="text-[0.85em] text-dim">
          {t(card.type === 'table' ? 'cards.typeTable' : 'cards.typeText')}
        </span>
        <span className="ml-auto text-[0.8em] text-dim" aria-live="polite">
          {status === 'saved' ? t('editor.saved') : t('editor.saving')}
        </span>
        <Tooltip label={t('cards.label')}>
          <span>
            <Menu
              label={t('cards.label')}
              trigger={
                <button type="button" className="icon-btn" aria-label={t('cards.label')}>
                  <span
                    className="h-3 w-3 rounded-full border border-line-strong"
                    style={
                      card.label ? { background: `var(--label-${card.label})`, borderColor: 'transparent' } : undefined
                    }
                  />
                </button>
              }
              items={labelMenu}
            />
          </span>
        </Tooltip>
        <IconButton
          icon={card.pinned ? 'pin-off' : 'pin'}
          label={card.pinned ? t('cards.unpin') : t('cards.pin')}
          active={card.pinned}
          onClick={() => void updateCard(card.boxId, card.id, { pinned: !card.pinned })}
        />
        <Button variant="primary" size="sm" icon="copy" onClick={() => void copyNow()}>
          {t('cards.copy')}
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        <input
          className="w-full bg-transparent text-[1.15em] font-semibold outline-none placeholder:text-dim"
          value={draft.title}
          onChange={(e) => change({ title: e.target.value })}
          placeholder={t('editor.titlePlaceholder')}
          aria-label={t('editor.titlePlaceholder')}
          maxLength={200}
        />

        {mode === 'history' ? (
          <>
            <div className="flex flex-wrap items-center gap-1">
              <div className="seg">
                <button type="button" aria-pressed={false} onClick={() => setMode('write')}>
                  <Icon name="pencil" size={13} /> {t('editor.write')}
                </button>
                {card.type === 'text' ? (
                  <button type="button" aria-pressed={false} onClick={() => setMode('preview')}>
                    <Icon name="eye" size={13} /> {t('editor.preview')}
                  </button>
                ) : null}
                <button type="button" aria-pressed={true} onClick={() => setMode('history')}>
                  <Icon name="history" size={13} /> {t('editor.history')}
                </button>
              </div>
            </div>
            <HistoryPanel
              card={card}
              currentTitle={draft.title}
              currentBody={card.type === 'text' ? { md: draft.md } : draft.table}
              onRestored={() => setMode('write')}
            />
          </>
        ) : card.type === 'text' ? (
          <>
            <div className="sticky -top-3 z-[1] -my-1 flex flex-wrap items-center gap-1 bg-surface py-1">
              <div className="seg">
                <button type="button" aria-pressed={mode === 'write'} onClick={() => setMode('write')}>
                  <Icon name="pencil" size={13} /> {t('editor.write')}
                </button>
                <button type="button" aria-pressed={mode === 'preview'} onClick={() => setMode('preview')}>
                  <Icon name="eye" size={13} /> {t('editor.preview')}
                </button>
                <button type="button" aria-pressed={false} onClick={() => void flush().then(() => setMode('history'))}>
                  <Icon name="history" size={13} /> {t('editor.history')}
                </button>
              </div>
              {mode === 'write' ? (
                <div className="flex items-center gap-0.5" role="toolbar" aria-label={t('editor.write')}>
                  <IconButton icon="bold" label={`${t('editor.toolbarBold')} (${modKey}+B)`} onClick={toolbar.bold} />
                  <IconButton
                    icon="italic"
                    label={`${t('editor.toolbarItalic')} (${modKey}+I)`}
                    onClick={toolbar.italic}
                  />
                  <IconButton icon="code" label={t('editor.toolbarCode')} onClick={toolbar.code} />
                  <IconButton icon="list" label={t('editor.toolbarList')} onClick={toolbar.list} />
                  <IconButton icon="link" label={t('editor.toolbarLink')} onClick={toolbar.link} />
                  <IconButton
                    icon="braces"
                    label={`${t('editor.toolbarVariable')} (${modKey}+Shift+V)`}
                    onClick={toolbar.variable}
                  />
                </div>
              ) : null}
              <Menu
                label={t('editor.insertVariable')}
                trigger={
                  <button type="button" className="btn btn-sm btn-ghost">
                    <Icon name="variable" size={14} /> {t('editor.insertVariable')}
                  </button>
                }
                items={BUILTIN_SNIPPETS.map((s) => ({
                  id: s.key,
                  label: `${t(`editor.${s.key}`)}  ${s.snippet}`,
                  onSelect: () => insertAtCursor(s.snippet),
                }))}
                align="start"
              />
              <span className="ml-auto text-[0.8em] text-dim">{t('editor.chars', { count: draft.md.length })}</span>
            </div>
            {mode === 'write' ? (
              plainEditor ? (
                <PlainEditor
                  textareaRef={textareaRef}
                  value={draft.md}
                  onChange={(md) => change({ md })}
                  onTab={() => insertAtCursor('  ')}
                  onBlur={() => void flush()}
                  placeholder={t('editor.bodyPlaceholder')}
                />
              ) : (
                <div className="flex min-h-[240px] flex-1 flex-col rounded-control border border-line-strong bg-surface focus-within:border-accent">
                  <Suspense
                    fallback={
                      <PlainEditor
                        textareaRef={textareaRef}
                        value={draft.md}
                        onChange={(md) => change({ md })}
                        onTab={() => insertAtCursor('  ')}
                        onBlur={() => void flush()}
                        placeholder={t('editor.bodyPlaceholder')}
                        bare
                      />
                    }
                  >
                    <CodeEditor
                      ref={editorRef}
                      value={draft.md}
                      version={docVersion}
                      onChange={(md) => change({ md })}
                      context={editorContext}
                      ariaLabel={t('editor.bodyPlaceholder')}
                      placeholder={t('editor.bodyPlaceholder')}
                      className="reading min-h-0 flex-1"
                      onSubmit={() => void copyNow()}
                      onBlur={() => void flush()}
                      onHints={setHints}
                    />
                  </Suspense>
                </div>
              )
            ) : (
              <div
                className="md reading min-h-[240px] flex-1 rounded-control border border-line bg-bg p-3 text-[0.98em] leading-relaxed text-muted"
                dangerouslySetInnerHTML={{ __html: previewHtml }}
              />
            )}
            {parsed &&
            (parsed.vars.length || parsed.counters.length || parsed.globals.length || parsed.usesClipboard) ? (
              <div className="flex flex-wrap items-center gap-1 text-[0.85em]">
                <span className="text-dim">{t('editor.variablesDetected')}:</span>
                {parsed.vars.map((v) => (
                  <span key={v.name} className="var">
                    {v.name}
                    {v.choices ? ` (${v.choices.join('/')})` : ''}
                  </span>
                ))}
                {parsed.counters.map((c) => (
                  <span key={`c-${c}`} className="var">
                    counter:{c}
                  </span>
                ))}
                {parsed.globals.map((g) => (
                  <span key={`g-${g}`} className="var">
                    global:{g}
                  </span>
                ))}
                {parsed.usesClipboard ? <span className="var">clipboard</span> : null}
              </div>
            ) : null}
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-1">
              <div className="seg">
                <button type="button" aria-pressed={true} onClick={() => setMode('write')}>
                  <Icon name="pencil" size={13} /> {t('editor.write')}
                </button>
                <button type="button" aria-pressed={false} onClick={() => void flush().then(() => setMode('history'))}>
                  <Icon name="history" size={13} /> {t('editor.history')}
                </button>
              </div>
            </div>
            <TableEditor value={draft.table} onChange={(table) => change({ table })} />
          </>
        )}

        <div>
          <div className="mb-1 text-[0.8em] font-semibold tracking-wide text-dim uppercase">{t('editor.tags')}</div>
          <div className="flex flex-wrap items-center gap-1 rounded-control border border-line-strong bg-surface px-2 py-1 focus-within:border-accent">
            {draft.tags.map((tag) => (
              <span key={tag} className="chip" data-on="true">
                #{tag}
                <button
                  type="button"
                  aria-label={`${t('common.remove')} ${tag}`}
                  onClick={() => change({ tags: draft.tags.filter((x) => x !== tag) })}
                  className="ml-0.5 text-accent/70 hover:text-accent"
                >
                  <Icon name="x" size={11} />
                </button>
              </span>
            ))}
            <input
              className="h-6 min-w-[120px] flex-1 bg-transparent text-[0.95em] outline-none placeholder:text-dim"
              value={tagInput}
              list="all-tags"
              onChange={(e) => {
                const v = e.target.value;
                if (v.endsWith(',') || v.endsWith(' ')) addTag(v);
                else setTagInput(v);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addTag(tagInput);
                } else if (e.key === 'Backspace' && !tagInput && draft.tags.length)
                  change({ tags: draft.tags.slice(0, -1) });
              }}
              onBlur={() => addTag(tagInput)}
              placeholder={t('editor.tagsPlaceholder')}
              aria-label={t('editor.tags')}
            />
            <datalist id="all-tags">
              {allTags?.slice(0, 50).map((x) => (
                <option key={x.tag} value={x.tag} />
              ))}
            </datalist>
          </div>
        </div>

        <div className="mt-auto flex flex-wrap gap-x-4 gap-y-1 text-[0.8em] text-dim">
          <span>{t('editor.created', { when: fmt.dateTime(card.createdAt) })}</span>
          <span>{t('editor.updated', { when: fmt.relative(card.updatedAt) })}</span>
          <span>
            {card.stats.copyCount ? t('cards.copies', { count: card.stats.copyCount }) : t('cards.neverCopied')}
          </span>
          {hints > 0 && mode === 'write' && card.type === 'text' && !plainEditor ? (
            <button
              type="button"
              className="inline-flex items-center gap-1 text-accent2 hover:underline"
              onClick={() => editorRef.current?.nextHint()}
              title={t('editor.lintNextProblem')}
            >
              <Icon name="lightbulb" size={12} /> {t('editor.lintProblems', { count: hints })}
            </button>
          ) : null}
          <span className="ml-auto">{t('editor.shortcuts')}</span>
        </div>
      </div>
    </div>
  );
}

interface PlainEditorProps {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (md: string) => void;
  onTab: () => void;
  onBlur: () => void;
  placeholder: string;
  /** Without its own border, for use inside the code editor frame while that loads. */
  bare?: boolean;
}

function PlainEditor({ textareaRef, value, onChange, onTab, onBlur, placeholder, bare }: PlainEditorProps) {
  return (
    <textarea
      ref={textareaRef}
      className={`${bare ? 'w-full bg-transparent px-2.5 py-2 text-text outline-none placeholder:text-dim' : 'textarea min-h-[240px]'} reading flex-1 resize-none font-ui leading-relaxed`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={placeholder}
      spellCheck
      onBlur={onBlur}
      onKeyDown={(e) => {
        if (e.key === 'Tab' && !e.shiftKey) {
          e.preventDefault();
          onTab();
        }
      }}
    />
  );
}
