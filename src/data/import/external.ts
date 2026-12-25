import { labelColors, type LabelColor } from '@/styles/tokens';
import { getDB } from '../db';
import { newId } from '../ids';
import { keysBetween } from '../order';
import { createBox, listBoxes } from '../repo/boxes';
import { createTab, listTabs } from '../repo/tabs';
import { createCard, getCard, listCards, updateCard } from '../repo/cards';
import { flushProjections } from '../store';
import type { BoxId, CardBody, MigrationLog, TableBody } from '../types';
import { parseFrontMatter, parseMarkdownTable } from '../export/markdown';
import { mapCsvHeader, parseCsv, type CsvColumn } from '../export/csv';

/**
 * Import of Markdown files (one Card per file, Boxy's own export or any folder of notes) and CSV. Both become
 * the same plan: Boxes named by folder or column, Tabs inside them, Cards with as much metadata as the source
 * carries. `applyExternalImport` matches existing Boxes and Tabs by name and existing Cards by id, so Boxy's
 * own Markdown export round-trips without duplicates and local edits newer than the file are kept.
 */
export interface ExternalCard {
  id?: string;
  title: string;
  type: 'text' | 'table';
  md: string;
  table?: { header: string[]; rows: string[][] };
  tags: string[];
  label?: LabelColor;
  pinned: boolean;
  createdAt?: number;
  updatedAt?: number;
}

export interface ExternalTab {
  name: string;
  cards: ExternalCard[];
}

export interface ExternalBox {
  name: string;
  tabs: ExternalTab[];
}

export interface ExternalPlan {
  kind: 'markdown' | 'csv';
  boxes: ExternalBox[];
  counts: { boxes: number; tabs: number; cards: number };
  warnings: string[];
}

export interface ExternalFile {
  path: string;
  text: string;
}

/** Names used when the source does not say where a Card belongs; the caller passes translated ones. */
export interface ExternalNames {
  box: string;
  tab: string;
}

const MD_EXT = /\.(md|markdown|mdown|txt)$/i;
const SKIP_PATH = /(^|\/)(\.|__MACOSX\/|README\.md$|readme\.md$|index\.md$)/;

export function isMarkdownPath(path: string): boolean {
  return MD_EXT.test(path) && !SKIP_PATH.test(path);
}

/**
 * Drops the wrapper folder a zip gets when it is made from a folder (`boxy-export/Work/Mail/x.md`): one
 * leading segment, only when every file shares it and at least one file has Box, Tab and name underneath.
 */
export function stripCommonRoot(paths: readonly string[]): string[] {
  const parts = paths.map((p) => p.split('/').filter(Boolean));
  const first = parts[0]?.[0];
  const wrapped =
    first !== undefined && parts.every((p) => p.length >= 2 && p[0] === first) && parts.some((p) => p.length >= 4);
  return parts.map((p) => (wrapped ? p.slice(1) : p).join('/'));
}

export function planFromMarkdown(files: readonly ExternalFile[], names: ExternalNames): ExternalPlan {
  const warnings: string[] = [];
  const usable = files.filter((f) => isMarkdownPath(f.path));
  const paths = stripCommonRoot(usable.map((f) => f.path));
  const boxes = new Map<string, Map<string, ExternalCard[]>>();
  usable.forEach((file, i) => {
    const segs = paths[i]!.split('/').filter(Boolean);
    const fileName = segs.pop() ?? file.path;
    const boxName = segs[0] ?? names.box;
    const tabName = segs.length > 1 ? segs.slice(1).join(' / ') : names.tab;
    const card = cardFromMarkdown(file.text, fileName.replace(MD_EXT, ''));
    if (!card) {
      warnings.push(file.path);
      return;
    }
    const tabs = boxes.get(boxName) ?? new Map<string, ExternalCard[]>();
    boxes.set(boxName, tabs);
    const list = tabs.get(tabName) ?? [];
    tabs.set(tabName, list);
    list.push(card);
  });
  return finish('markdown', boxes, warnings);
}

/** One Markdown file as a Card; null when the file has nothing to keep. */
export function cardFromMarkdown(text: string, fallbackTitle: string): ExternalCard | null {
  const { data, body } = parseFrontMatter(text);
  let md = body.replace(/^\s*\n/, '').replace(/\s+$/, '');
  let title = typeof data.title === 'string' ? data.title.trim() : '';
  if (!title) {
    const h = /^#\s+(.+?)\s*$/m.exec(md);
    if (h && md.trimStart().startsWith(h[0])) {
      title = h[1]!.trim();
      md = md.replace(h[0], '').replace(/^\s*\n/, '');
    }
  }
  if (!title) title = fallbackTitle.trim();
  const table =
    data.type === 'table' || (data.type === undefined && looksLikeOnlyTable(md)) ? parseMarkdownTable(md) : null;
  if (!md && !(typeof data.title === 'string' && data.title.trim())) return null;
  const tags = Array.isArray(data.tags) ? data.tags.map((t) => String(t).replace(/^#/, '').trim()).filter(Boolean) : [];
  const label =
    typeof data.label === 'string' && (labelColors as readonly string[]).includes(data.label)
      ? (data.label as LabelColor)
      : undefined;
  return {
    id: typeof data.id === 'string' && /^[\w-]{6,64}$/.test(data.id) ? data.id : undefined,
    title: title.slice(0, 200),
    type: table ? 'table' : 'text',
    md,
    ...(table ? { table } : {}),
    tags,
    ...(label ? { label } : {}),
    pinned: data.pinned === true,
    createdAt: toMs(data.created),
    updatedAt: toMs(data.updated),
  };
}

function looksLikeOnlyTable(md: string): boolean {
  const lines = md.split(/\r?\n/).filter((l) => l.trim());
  return lines.length >= 2 && lines.every((l) => /^\s*\|.*\|\s*$/.test(l)) && /^\s*\|?\s*:?-{3,}/.test(lines[1]!);
}

function toMs(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v > 1e12 ? v : v * 1000;
  if (typeof v !== 'string' || !v.trim()) return undefined;
  const n = Number(v);
  if (Number.isFinite(n)) return n > 1e12 ? n : n * 1000;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : undefined;
}

export function planFromCsv(text: string, names: ExternalNames): ExternalPlan {
  const rows = parseCsv(text);
  const warnings: string[] = [];
  const boxes = new Map<string, Map<string, ExternalCard[]>>();
  if (rows.length === 0) return finish('csv', boxes, warnings);
  const mapping = mapCsvHeader(rows[0]!);
  const body = mapping.hasHeader ? rows.slice(1) : rows;
  const get = (row: string[], col: CsvColumn) => {
    const i = mapping.index[col];
    return i === undefined ? '' : (row[i] ?? '').trim();
  };
  body.forEach((row, n) => {
    const text = get(row, 'text');
    const title = get(row, 'title');
    if (!text && !title) return;
    const type = get(row, 'type').toLowerCase();
    const table = type === 'table' || (!type && looksLikeOnlyTable(text)) ? parseMarkdownTable(text) : null;
    const labelRaw = get(row, 'label').toLowerCase();
    const label = (labelColors as readonly string[]).includes(labelRaw) ? (labelRaw as LabelColor) : undefined;
    const pinnedRaw = get(row, 'pinned').toLowerCase();
    const id = get(row, 'id');
    const card: ExternalCard = {
      id: /^[\w-]{6,64}$/.test(id) ? id : undefined,
      title: (title || firstLine(text) || `${names.tab} ${n + 1}`).slice(0, 200),
      type: table ? 'table' : 'text',
      md: text,
      ...(table ? { table } : {}),
      tags: get(row, 'tags')
        .split(/[\s,;]+/)
        .map((t) => t.replace(/^#/, ''))
        .filter(Boolean),
      ...(label ? { label } : {}),
      pinned: pinnedRaw === 'true' || pinnedRaw === 'yes' || pinnedRaw === '1',
      createdAt: toMs(get(row, 'created')),
      updatedAt: toMs(get(row, 'updated')),
    };
    const boxName = get(row, 'box') || names.box;
    const tabName = get(row, 'tab') || names.tab;
    const tabs = boxes.get(boxName) ?? new Map<string, ExternalCard[]>();
    boxes.set(boxName, tabs);
    const list = tabs.get(tabName) ?? [];
    tabs.set(tabName, list);
    list.push(card);
  });
  return finish('csv', boxes, warnings);
}

const firstLine = (text: string) =>
  text
    .split(/\r?\n/)
    .find((l) => l.trim())
    ?.replace(/^#+\s*/, '')
    .trim() ?? '';

function finish(
  kind: ExternalPlan['kind'],
  boxes: Map<string, Map<string, ExternalCard[]>>,
  warnings: string[],
): ExternalPlan {
  const out: ExternalBox[] = [];
  let tabs = 0;
  let cards = 0;
  for (const [name, tabMap] of boxes) {
    const t: ExternalTab[] = [];
    for (const [tabName, list] of tabMap) {
      t.push({ name: tabName, cards: list });
      tabs += 1;
      cards += list.length;
    }
    out.push({ name, tabs: t });
  }
  return { kind, boxes: out, counts: { boxes: out.length, tabs, cards }, warnings };
}

export interface ApplyExternalOptions {
  source: string;
  /** When set, every Card goes into this Box; Tabs are still matched or created by name inside it. */
  boxId?: BoxId;
}

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

export async function applyExternalImport(plan: ExternalPlan, opts: ApplyExternalOptions): Promise<MigrationLog> {
  const db = getDB();
  const existingBoxes = await listBoxes();
  const counts = { boxes: 0, tabs: 0, cards: 0, created: 0, updated: 0, unchanged: 0 };
  const warnings = [...plan.warnings];
  const touched = new Set<BoxId>();
  for (const box of plan.boxes) {
    let boxId = opts.boxId;
    if (!boxId) {
      const match =
        existingBoxes.find((b) => !b.archived && sameName(b.name, box.name)) ??
        existingBoxes.find((b) => sameName(b.name, box.name));
      if (match) boxId = match.id;
      else {
        boxId = await createBox({ name: box.name.slice(0, 80) || 'Box' });
        counts.boxes += 1;
        existingBoxes.push({ id: boxId, name: box.name, archived: false } as (typeof existingBoxes)[number]);
      }
    }
    touched.add(boxId);
    const tabs = await listTabs(boxId);
    for (const tab of box.tabs) {
      let tabId = tabs.find((t) => t.kind === 'manual' && sameName(t.name, tab.name))?.id;
      if (!tabId) {
        tabId = await createTab(boxId, { name: tab.name.slice(0, 80) || 'Tab' });
        tabs.push({ id: tabId, name: tab.name, kind: 'manual' } as (typeof tabs)[number]);
        counts.tabs += 1;
      }
      const known = new Set((await listCards(boxId, tabId)).map((c) => c.id));
      const inBox = new Set((await listCards(boxId)).map((c) => c.id));
      for (const card of tab.cards) {
        counts.cards += 1;
        const body = bodyOf(card);
        if (card.id && inBox.has(card.id)) {
          const current = await getCard(boxId, card.id);
          if (current && card.updatedAt !== undefined && current.updatedAt >= card.updatedAt) {
            counts.unchanged += 1;
            continue;
          }
          if (current && current.type !== card.type) {
            warnings.push(`${card.title}: ${current.type} / ${card.type}`);
            counts.unchanged += 1;
            continue;
          }
          await updateCard(boxId, card.id, {
            title: card.title,
            tags: card.tags,
            label: card.label ?? null,
            pinned: card.pinned,
            body,
          });
          counts.updated += 1;
          continue;
        }
        const idFree = card.id && !known.has(card.id) && !(await db.cards_index.get(card.id));
        await createCard(boxId, tabId, {
          ...(idFree ? { id: card.id } : {}),
          type: card.type,
          title: card.title,
          body,
          tags: card.tags,
          ...(card.label ? { label: card.label } : {}),
          pinned: card.pinned,
          ...(card.createdAt ? { createdAt: card.createdAt } : {}),
          ...(card.updatedAt ? { updatedAt: card.updatedAt } : {}),
        });
        counts.created += 1;
      }
    }
  }
  for (const id of touched) await flushProjections(id);
  const log: MigrationLog = { id: newId(), at: Date.now(), kind: plan.kind, source: opts.source, counts, warnings };
  await db.migrations.put(log);
  return log;
}

function bodyOf(card: ExternalCard): CardBody {
  if (card.type !== 'table' || !card.table) return { md: card.md };
  const { header, rows } = card.table;
  const width = Math.max(header.length, ...rows.map((r) => r.length), 1);
  const colKeys = keysBetween(null, null, width);
  const rowKeys = keysBetween(null, null, Math.max(rows.length, 1));
  const columns = Array.from({ length: width }, (_, i) => ({
    id: `c${i + 1}`,
    name: (header[i] ?? '').trim() || `C${i + 1}`,
    type: 'text' as const,
    order: colKeys[i]!,
  }));
  const body: TableBody = {
    columns,
    rows: rows.map((r, ri) => ({
      id: `r${ri + 1}`,
      order: rowKeys[ri]!,
      cells: Object.fromEntries(columns.map((c, ci) => [c.id, r[ci] ?? ''])),
    })),
    footer: {},
  };
  return body;
}
