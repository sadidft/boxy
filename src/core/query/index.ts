import type { Card, CardIndex, LabelColor, TableBody, TextBody } from '@/data/types';
import { labelColors } from '@/styles/tokens';
import { hasDynamicContent } from '@/core/template';

/**
 * The one query language of Boxy. The same string works in the search field of a Tab, as the
 * definition of a Smart Tab, in the palette and on the Search page.
 *
 *   word            title, body or tags contain the word (case-insensitive)
 *   "two words"     contain the phrase
 *   #tag            a tag starts with "tag" (tag:tag is the same)
 *   type:text       or type:table
 *   is:pinned       is:template (a Card with variables, has:vars is the same), is:recent (7 days)
 *   label:mint      one of the label colours; several label: tokens match any of them
 *   in:Replies      only Cards of that Tab (quote names with spaces: in:"Follow ups")
 *   created:7d      updated:2w, copied:3m, 1y: within that window (d, w, m, y)
 *   before:2026-01  last edited before that date (a year, a month or a day); after:2025-06-15 is on or after
 *   in:trash        Cards in the Trash instead of live Cards (Search page only; a Smart Tab never sees the Trash)
 *   sort:updated    manual, title, newest, oldest, updated, copied, lastcopied
 *   limit:20        keep the first N results
 *   -token          any token can be negated: -#draft, -is:pinned, -type:table, -word
 *   @box            Box names, useful in the palette only
 *
 * Unknown "name:value" tokens are searched as plain text so URLs and times keep working.
 */

export type CardKind = 'text' | 'table';
export type Flag = 'pinned' | 'template' | 'recent';
export type SortKey = 'manual' | 'title' | 'newest' | 'oldest' | 'updated' | 'mostCopied' | 'lastCopied';
export type WindowField = 'created' | 'updated' | 'copied';

export interface Window {
  field: WindowField;
  ms: number;
  negated: boolean;
}

/** An absolute bound on the last edit: `before:` is exclusive, `after:` inclusive, both at local midnight. */
export interface Bound {
  op: 'before' | 'after';
  at: number;
  negated: boolean;
}

export interface Query {
  raw: string;
  words: string[];
  notWords: string[];
  tags: string[];
  notTags: string[];
  types: CardKind[];
  notTypes: CardKind[];
  flags: Flag[];
  notFlags: Flag[];
  labels: LabelColor[];
  notLabels: LabelColor[];
  tabs: string[];
  notTabs: string[];
  boxes: string[];
  windows: Window[];
  bounds: Bound[];
  /** `in:trash`: evaluate against the Trash instead of live Cards. */
  trash: boolean;
  sort?: SortKey;
  limit?: number;
  issues: QueryIssue[];
}

export type IssueCode =
  | 'unknownValue'
  | 'unknownWindow'
  | 'badLimit'
  | 'sortTwice'
  | 'emptyOperator'
  | 'asText'
  | 'unknownTab'
  | 'boxNotHere'
  | 'unknownDate'
  | 'trashNotHere';

export interface QueryIssue {
  level: 'error' | 'warning' | 'hint';
  code: IssueCode;
  token: string;
  /** Extra values for the message (allowed values, operator name). */
  detail?: string;
}

/** What a query is evaluated against; Cards and index rows both adapt to it. */
export interface Matchable {
  id: string;
  boxId: string;
  tabId: string;
  type: CardKind;
  title: string;
  tags: string[];
  pinned: boolean;
  label?: LabelColor;
  copyCount: number;
  lastCopiedAt?: number;
  createdAt: number;
  updatedAt: number;
  order: string;
  /** Lower-cased title, body and tags, built on first use. */
  readonly hay: string;
  readonly hasVars: boolean;
}

export interface QueryContext {
  now: number;
  /** Tabs of the Box in display order; needed for in: and the manual sort of a Smart Tab. */
  tabs?: { id: string; name: string }[];
  /** Box name lookup for @box; without it Box tokens are ignored. */
  boxName?: (boxId: string) => string;
  /** 'box' marks a query that already lives in one Box (Smart Tab, Tab search). */
  scope?: 'box' | 'global';
}

const TYPES: CardKind[] = ['text', 'table'];
const FLAGS: Flag[] = ['pinned', 'template', 'recent'];
const SORTS: Record<string, SortKey> = {
  manual: 'manual',
  title: 'title',
  name: 'title',
  newest: 'newest',
  created: 'newest',
  oldest: 'oldest',
  updated: 'updated',
  edited: 'updated',
  copied: 'mostCopied',
  mostcopied: 'mostCopied',
  'most-copied': 'mostCopied',
  copies: 'mostCopied',
  lastcopied: 'lastCopied',
  'last-copied': 'lastCopied',
  recent: 'lastCopied',
};
const WINDOW_UNITS: Record<string, number> = {
  d: 86_400_000,
  w: 7 * 86_400_000,
  m: 30 * 86_400_000,
  y: 365 * 86_400_000,
};
const RECENT_MS = 7 * 86_400_000;
const MAX_LIMIT = 10_000;

export const OPERATORS = [
  'tag',
  'type',
  'is',
  'has',
  'label',
  'in',
  'box',
  'created',
  'updated',
  'copied',
  'before',
  'after',
  'sort',
  'limit',
] as const;
export const SORT_VALUES = ['manual', 'title', 'newest', 'oldest', 'updated', 'copied', 'lastcopied'] as const;

interface Token {
  text: string;
  negated: boolean;
  quoted: boolean;
  source: string;
}

/** Splits on whitespace, keeps quoted phrases together (also after an operator: in:"Follow ups"). */
export function tokenize(raw: string): Token[] {
  const out: Token[] = [];
  const s = raw;
  let i = 0;
  while (i < s.length) {
    if (/\s/.test(s[i]!)) {
      i++;
      continue;
    }
    const start = i;
    let negated = false;
    if (s[i] === '-' && i + 1 < s.length && s[i + 1] !== '-' && !/\s/.test(s[i + 1]!)) {
      negated = true;
      i++;
    }
    let quoted = false;
    let text = '';
    if (s[i] === '"') {
      quoted = true;
      const j = s.indexOf('"', i + 1);
      text = j < 0 ? s.slice(i + 1) : s.slice(i + 1, j);
      i = j < 0 ? s.length : j + 1;
      // A phrase glued to more characters (rare) ends at the next whitespace.
      while (i < s.length && !/\s/.test(s[i]!)) text += s[i++];
    } else {
      while (i < s.length && !/\s/.test(s[i]!)) {
        if (s[i] === '"') {
          const j = s.indexOf('"', i + 1);
          text += j < 0 ? s.slice(i + 1) : s.slice(i + 1, j);
          i = j < 0 ? s.length : j + 1;
        } else text += s[i++];
      }
    }
    if (text) out.push({ text, negated, quoted, source: s.slice(start, i) });
  }
  return out;
}

function lower(x: string): string {
  return x.toLowerCase();
}

/** `2026`, `2026-01` or `2026-01-15` as local midnight of the first day of that period; null when not a date. */
export function parseLocalDate(v: string): number | null {
  const m = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/.exec(v);
  if (!m) return null;
  const year = Number(m[1]);
  const month = m[2] ? Number(m[2]) : 1;
  const day = m[3] ? Number(m[3]) : 1;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(year, month - 1, day);
  if (d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d.getTime();
}

export function parseQuery(raw: string): Query {
  const q: Query = {
    raw,
    words: [],
    notWords: [],
    tags: [],
    notTags: [],
    types: [],
    notTypes: [],
    flags: [],
    notFlags: [],
    labels: [],
    notLabels: [],
    tabs: [],
    notTabs: [],
    boxes: [],
    windows: [],
    bounds: [],
    trash: false,
    issues: [],
  };
  const issue = (level: QueryIssue['level'], code: IssueCode, token: string, detail?: string) =>
    q.issues.push({ level, code, token, detail });
  const put = <T>(pos: T[], neg: T[], negated: boolean, value: T) => (negated ? neg : pos).push(value);

  for (const tok of tokenize(raw)) {
    const { negated, source } = tok;
    if (tok.quoted) {
      put(q.words, q.notWords, negated, lower(tok.text));
      continue;
    }
    const text = tok.text;
    if (text.startsWith('#')) {
      const tag = lower(text.slice(1));
      if (tag) put(q.tags, q.notTags, negated, tag);
      else issue('hint', 'emptyOperator', source, 'tag');
      continue;
    }
    if (text.startsWith('@')) {
      const name = lower(text.slice(1));
      if (name) q.boxes.push(name);
      else issue('hint', 'emptyOperator', source, 'box');
      continue;
    }
    const colon = text.indexOf(':');
    const op = colon > 0 ? lower(text.slice(0, colon)) : '';
    const value = colon > 0 ? text.slice(colon + 1) : '';
    const v = lower(value);
    switch (op) {
      case 'tag':
        if (v) put(q.tags, q.notTags, negated, v.replace(/^#/, ''));
        else issue('hint', 'emptyOperator', source, op);
        continue;
      case 'box':
        if (v) q.boxes.push(v);
        else issue('hint', 'emptyOperator', source, op);
        continue;
      case 'type':
        if ((TYPES as string[]).includes(v)) put(q.types, q.notTypes, negated, v as CardKind);
        else issue('error', 'unknownValue', source, TYPES.join(', '));
        continue;
      case 'is':
      case 'has': {
        const flag = op === 'has' ? (v === 'vars' || v === 'variables' ? 'template' : v) : v;
        if ((FLAGS as string[]).includes(flag)) put(q.flags, q.notFlags, negated, flag as Flag);
        else issue('error', 'unknownValue', source, op === 'has' ? 'vars' : FLAGS.join(', '));
        continue;
      }
      case 'label':
        if ((labelColors as readonly string[]).includes(v)) put(q.labels, q.notLabels, negated, v as LabelColor);
        else issue('error', 'unknownValue', source, labelColors.join(', '));
        continue;
      case 'in':
        if (v === 'trash') q.trash = !negated;
        else if (v) put(q.tabs, q.notTabs, negated, v);
        else issue('hint', 'emptyOperator', source, op);
        continue;
      case 'before':
      case 'after': {
        if (!v) {
          issue('hint', 'emptyOperator', source, op);
          continue;
        }
        const at = parseLocalDate(v);
        if (at === null) {
          issue('error', 'unknownDate', source, '2026, 2026-01, 2026-01-15');
          continue;
        }
        q.bounds.push({ op, at, negated });
        continue;
      }
      case 'created':
      case 'updated':
      case 'copied': {
        const m = /^(\d{1,4})([dwmy])?$/.exec(v);
        if (!m) {
          issue('error', 'unknownWindow', source, '7d, 2w, 3m, 1y');
          continue;
        }
        const ms = Number(m[1]) * WINDOW_UNITS[m[2] ?? 'd']!;
        q.windows.push({ field: op, ms, negated });
        continue;
      }
      case 'sort': {
        const key = SORTS[v];
        if (!key) {
          issue('error', 'unknownValue', source, SORT_VALUES.join(', '));
          continue;
        }
        if (q.sort) issue('warning', 'sortTwice', source);
        q.sort = key;
        continue;
      }
      case 'limit': {
        const n = /^\d+$/.test(v) ? Number(v) : NaN;
        if (!Number.isFinite(n) || n < 1 || n > MAX_LIMIT) {
          issue('error', 'badLimit', source, String(MAX_LIMIT));
          continue;
        }
        q.limit = n;
        continue;
      }
      default:
        break;
    }
    if (op && (OPERATORS as readonly string[]).includes(op) && !value) {
      issue('hint', 'emptyOperator', source, op);
      continue;
    }
    if (op && /^[a-z]{2,10}$/.test(op) && value && !/^\/\//.test(value)) issue('hint', 'asText', source, op);
    put(q.words, q.notWords, negated, lower(text));
  }
  return q;
}

/** True when the query narrows nothing (empty or only sort/limit). */
export function isEmptyQuery(q: Query): boolean {
  return (
    q.words.length +
      q.notWords.length +
      q.tags.length +
      q.notTags.length +
      q.types.length +
      q.notTypes.length +
      q.flags.length +
      q.notFlags.length +
      q.labels.length +
      q.notLabels.length +
      q.tabs.length +
      q.notTabs.length +
      q.boxes.length +
      q.windows.length +
      q.bounds.length ===
      0 && !q.trash
  );
}

/** Context-dependent checks the parser cannot do alone (Tab names, Box tokens inside a Box). */
export function lintQuery(q: Query, ctx: Pick<QueryContext, 'tabs' | 'scope'>): QueryIssue[] {
  const issues = [...q.issues];
  if (ctx.tabs) {
    const names = new Set(ctx.tabs.map((t) => lower(t.name)));
    const ids = new Set(ctx.tabs.map((t) => t.id));
    for (const name of [...q.tabs, ...q.notTabs]) {
      if (!names.has(lower(name)) && !ids.has(name))
        issues.push({ level: 'warning', code: 'unknownTab', token: `in:${name}`, detail: name });
    }
  }
  if (ctx.scope === 'box') {
    for (const b of q.boxes) issues.push({ level: 'warning', code: 'boxNotHere', token: `@${b}` });
    if (q.trash) issues.push({ level: 'warning', code: 'trashNotHere', token: 'in:trash' });
  }
  return issues;
}

function resolveTabs(names: string[], ctx: QueryContext): Set<string> {
  const out = new Set<string>();
  for (const name of names) {
    const n = lower(name);
    for (const t of ctx.tabs ?? []) if (t.id === name || lower(t.name) === n) out.add(t.id);
  }
  return out;
}

function flagOf(m: Matchable, flag: Flag, now: number): boolean {
  if (flag === 'pinned') return m.pinned;
  if (flag === 'template') return m.hasVars;
  return (m.lastCopiedAt ?? 0) > now - RECENT_MS || m.updatedAt > now - RECENT_MS;
}

function windowOf(m: Matchable, w: Window, now: number): boolean {
  const ts = w.field === 'created' ? m.createdAt : w.field === 'updated' ? m.updatedAt : (m.lastCopiedAt ?? 0);
  const inside = ts > now - w.ms;
  return w.negated ? !inside : inside;
}

export interface MatchOptions {
  /** Positive words were already matched elsewhere (MiniSearch); only the structured part runs. */
  skipWords?: boolean;
}

export function matches(m: Matchable, q: Query, ctx: QueryContext, opts: MatchOptions = {}): boolean {
  if (!opts.skipWords) for (const w of q.words) if (!m.hay.includes(w)) return false;
  for (const w of q.notWords) if (m.hay.includes(w)) return false;
  if (q.tags.length || q.notTags.length) {
    const tags = m.tags.map(lower);
    for (const t of q.tags) if (!tags.some((x) => x.startsWith(t))) return false;
    for (const t of q.notTags) if (tags.some((x) => x.startsWith(t))) return false;
  }
  if (q.types.length && !q.types.includes(m.type)) return false;
  if (q.notTypes.includes(m.type)) return false;
  if (q.labels.length && !(m.label && q.labels.includes(m.label))) return false;
  if (m.label && q.notLabels.includes(m.label)) return false;
  for (const f of q.flags) if (!flagOf(m, f, ctx.now)) return false;
  for (const f of q.notFlags) if (flagOf(m, f, ctx.now)) return false;
  // Tab and Box tokens need their lookups; without them (global search) they are ignored, not fatal.
  if (ctx.tabs) {
    if (q.tabs.length && !resolveTabs(q.tabs, ctx).has(m.tabId)) return false;
    if (q.notTabs.length && resolveTabs(q.notTabs, ctx).has(m.tabId)) return false;
  }
  if (q.boxes.length && ctx.boxName) {
    const name = lower(ctx.boxName(m.boxId));
    if (!q.boxes.some((b) => name.includes(b))) return false;
  }
  for (const w of q.windows) if (!windowOf(m, w, ctx.now)) return false;
  for (const b of q.bounds) {
    const inside = b.op === 'before' ? m.updatedAt < b.at : m.updatedAt >= b.at;
    if (inside === b.negated) return false;
  }
  return true;
}

/**
 * Comparator for one sort key. Pinned Cards come first in every order. "manual" follows the Tab
 * order (when tabs are known) and then the fractional key of the Card, so a Smart Tab that spans
 * several Tabs lists them the way the Box shows them.
 */
export function compareBy(key: SortKey, ctx: Pick<QueryContext, 'tabs'> = {}): (a: Matchable, b: Matchable) => number {
  const tabIndex = new Map((ctx.tabs ?? []).map((t, i) => [t.id, i]));
  const pinnedFirst = (a: Matchable, b: Matchable) => Number(b.pinned) - Number(a.pinned);
  const manual = (a: Matchable, b: Matchable) =>
    (tabIndex.get(a.tabId) ?? 0) - (tabIndex.get(b.tabId) ?? 0) || (a.order < b.order ? -1 : a.order > b.order ? 1 : 0);
  switch (key) {
    case 'title':
      return (a, b) =>
        pinnedFirst(a, b) || a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || manual(a, b);
    case 'newest':
      return (a, b) => pinnedFirst(a, b) || b.createdAt - a.createdAt || manual(a, b);
    case 'oldest':
      return (a, b) => pinnedFirst(a, b) || a.createdAt - b.createdAt || manual(a, b);
    case 'updated':
      return (a, b) => pinnedFirst(a, b) || b.updatedAt - a.updatedAt || manual(a, b);
    case 'mostCopied':
      return (a, b) => pinnedFirst(a, b) || b.copyCount - a.copyCount || b.updatedAt - a.updatedAt || manual(a, b);
    case 'lastCopied':
      return (a, b) => pinnedFirst(a, b) || (b.lastCopiedAt ?? 0) - (a.lastCopiedAt ?? 0) || manual(a, b);
    default:
      return (a, b) => pinnedFirst(a, b) || manual(a, b);
  }
}

export function sortItems<T>(
  items: T[],
  key: SortKey,
  pick: (item: T) => Matchable,
  ctx: Pick<QueryContext, 'tabs'> = {},
): T[] {
  const cmp = compareBy(key, ctx);
  return [...items].sort((a, b) => cmp(pick(a), pick(b)));
}

/** Filter, sort and limit in one go: the contents of a Smart Tab. `sort` is the fallback when the query has none. */
export function applyQuery<T>(
  items: T[],
  q: Query,
  ctx: QueryContext,
  pick: (item: T) => Matchable,
  sort: SortKey = 'manual',
): T[] {
  const kept = items.filter((item) => matches(pick(item), q, ctx));
  const sorted = sortItems(kept, q.sort ?? sort, pick, ctx);
  return q.limit ? sorted.slice(0, q.limit) : sorted;
}

/** Values a new Card should start with so that it shows up in the Smart Tab it was created from. */
export interface SmartDefaults {
  tags: string[];
  pinned?: boolean;
  label?: LabelColor;
  type?: CardKind;
  /** Name (or id) of the Tab the query is limited to, when it is exactly one. */
  tab?: string;
}

export function smartDefaults(q: Query): SmartDefaults {
  return {
    tags: q.tags.filter((t) => !q.notTags.includes(t)),
    pinned: q.flags.includes('pinned') ? true : undefined,
    label: q.labels.length === 1 ? q.labels[0] : undefined,
    type: q.types.length === 1 ? q.types[0] : undefined,
    tab: q.tabs.length === 1 ? q.tabs[0] : undefined,
  };
}

const cardCache = new WeakMap<Card, Matchable>();

function cardText(card: Card): string {
  if (card.type === 'table') {
    const b = card.body as TableBody;
    return [...b.columns.map((c) => c.name), ...b.rows.flatMap((r) => Object.values(r.cells))].join(' ');
  }
  return (card.body as TextBody).md ?? '';
}

/** Adapter for full Cards. Cached per object: the same array is matched again on every keystroke. */
export function fromCard(card: Card): Matchable {
  let m = cardCache.get(card);
  if (m) return m;
  let hay: string | undefined;
  let vars: boolean | undefined;
  m = {
    id: card.id,
    boxId: card.boxId,
    tabId: card.tabId,
    type: card.type === 'table' ? 'table' : 'text',
    title: card.title,
    tags: card.tags,
    pinned: card.pinned,
    label: card.label,
    copyCount: card.stats.copyCount,
    lastCopiedAt: card.stats.lastCopiedAt,
    createdAt: card.createdAt,
    updatedAt: card.updatedAt,
    order: card.order,
    get hay() {
      return (hay ??= `${card.title}\n${cardText(card)}\n${card.tags.join(' ')}`.toLowerCase());
    },
    get hasVars() {
      return (vars ??=
        card.type === 'text' && (hasDynamicContent(card.title) || hasDynamicContent((card.body as TextBody).md)));
    },
  };
  cardCache.set(card, m);
  return m;
}

/** Adapter for index rows (palette, Search page): the body is the stored preview. */
export function fromIndex(row: CardIndex): Matchable {
  return {
    id: row.id,
    boxId: row.boxId,
    tabId: row.tabId,
    type: row.type === 'table' ? 'table' : 'text',
    title: row.title,
    tags: row.tags,
    pinned: Boolean(row.pinned),
    label: row.label,
    copyCount: row.copyCount,
    lastCopiedAt: row.lastCopiedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    order: row.order,
    hay: `${row.title}\n${row.preview}\n${row.tags.join(' ')}`.toLowerCase(),
    hasVars: Boolean(row.hasVars),
  };
}
