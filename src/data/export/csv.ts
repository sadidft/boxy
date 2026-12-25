import type { BoxMeta, Card, Tab, TableBody, TextBody } from '../types';
import { tableToMarkdownText } from '@/core/copy';

/**
 * CSV export and parse. One row per Card with the columns below; tables are written as Markdown tables in the
 * `text` column so a spreadsheet shows them as one cell and Boxy reads them back as a table. RFC 4180 quoting,
 * CRLF line ends, UTF-8 with a byte order mark so Excel opens it with the right encoding.
 */
export const CSV_COLUMNS = [
  'box',
  'tab',
  'title',
  'type',
  'tags',
  'label',
  'pinned',
  'text',
  'created',
  'updated',
  'id',
] as const;
export type CsvColumn = (typeof CSV_COLUMNS)[number];

export type CsvRow = Record<CsvColumn, string>;

const quote = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function cardToCsvRow(card: Card, boxName: string, tabName: string): CsvRow {
  return {
    box: boxName,
    tab: tabName,
    title: card.title,
    type: card.type,
    tags: card.tags.join(' '),
    label: card.label ?? '',
    pinned: card.pinned ? 'true' : '',
    text: card.type === 'table' ? tableToMarkdownText(card.body as TableBody) : ((card.body as TextBody).md ?? ''),
    created: new Date(card.createdAt).toISOString(),
    updated: new Date(card.updatedAt).toISOString(),
    id: card.id,
  };
}

export function rowsToCsv(rows: readonly CsvRow[]): string {
  const lines = [CSV_COLUMNS.join(','), ...rows.map((r) => CSV_COLUMNS.map((c) => quote(r[c] ?? '')).join(','))];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function cardsToCsv(boxes: readonly BoxMeta[], tabs: readonly Tab[], cards: readonly Card[]): string {
  const boxName = new Map(boxes.map((b) => [b.id, b.name]));
  const tabName = new Map(tabs.map((t) => [t.id, t.name]));
  const order = <T extends { order: string }>(a: T, b: T) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0);
  const sorted = [...cards].sort((a, b) => {
    const ba = boxes.find((x) => x.id === a.boxId)?.order ?? '';
    const bb = boxes.find((x) => x.id === b.boxId)?.order ?? '';
    if (ba !== bb) return ba < bb ? -1 : 1;
    const ta = tabs.find((x) => x.id === a.tabId)?.order ?? '';
    const tb = tabs.find((x) => x.id === b.tabId)?.order ?? '';
    if (ta !== tb) return ta < tb ? -1 : 1;
    return order(a, b);
  });
  return rowsToCsv(sorted.map((c) => cardToCsvRow(c, boxName.get(c.boxId) ?? 'Box', tabName.get(c.tabId) ?? 'Tab')));
}

/**
 * Parses CSV or TSV text into rows of strings. Handles quoted fields with embedded separators, quotes and line
 * breaks; a byte order mark; CR, LF and CRLF line ends. The separator is detected from the header line
 * (comma, semicolon or tab) unless given.
 */
export function parseCsv(text: string, sep?: ',' | ';' | '\t'): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const delimiter = sep ?? detectSeparator(src);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  const pushCell = () => {
    row.push(cell);
    cell = '';
  };
  const pushRow = () => {
    pushCell();
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };
  while (i < src.length) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      cell += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && cell === '') {
      quoted = true;
      i += 1;
    } else if (ch === delimiter) {
      pushCell();
      i += 1;
    } else if (ch === '\r' || ch === '\n') {
      pushRow();
      i += ch === '\r' && src[i + 1] === '\n' ? 2 : 1;
    } else {
      cell += ch;
      i += 1;
    }
  }
  if (cell !== '' || row.length) pushRow();
  return rows;
}

export function detectSeparator(text: string): ',' | ';' | '\t' {
  const head = text.split(/\r?\n/, 1)[0] ?? '';
  const count = (c: string) => head.split(c).length - 1;
  const tabs = count('\t');
  const semis = count(';');
  const commas = count(',');
  if (tabs > commas && tabs > semis) return '\t';
  if (semis > commas) return ';';
  return ',';
}

/** The header names Boxy understands, in the spelling other tools use; the first match per column wins. */
const ALIASES: Record<CsvColumn, string[]> = {
  box: ['box', 'notebook', 'folder', 'collection'],
  tab: ['tab', 'section', 'group', 'category'],
  title: ['title', 'name', 'subject', 'heading'],
  type: ['type', 'kind'],
  tags: ['tags', 'tag', 'labels', 'keywords'],
  label: ['label', 'color', 'colour'],
  pinned: ['pinned', 'pin', 'starred', 'favorite', 'favourite'],
  text: ['text', 'body', 'content', 'snippet', 'note', 'markdown', 'description', 'value'],
  created: ['created', 'createdat', 'created_at', 'date', 'createdon'],
  updated: ['updated', 'updatedat', 'updated_at', 'modified', 'modifiedat', 'lastmodified'],
  id: ['id', 'uid', 'guid', 'cardid'],
};

export interface CsvMapping {
  /** Column index per field, when the header has it. */
  index: Partial<Record<CsvColumn, number>>;
  /** True when the first row looked like a header and was consumed. */
  hasHeader: boolean;
}

/** Maps a header row onto Boxy's fields. Without a recognisable header the first column is the title and the last is the text. */
export function mapCsvHeader(header: readonly string[]): CsvMapping {
  const norm = header.map((h) =>
    h
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, ''),
  );
  const index: Partial<Record<CsvColumn, number>> = {};
  for (const col of CSV_COLUMNS) {
    const i = norm.findIndex((h) => ALIASES[col].some((a) => a.replace(/[\s_-]+/g, '') === h));
    if (i >= 0) index[col] = i;
  }
  const hasHeader = index.title !== undefined || index.text !== undefined;
  if (!hasHeader) {
    if (header.length >= 2) return { index: { title: 0, text: header.length - 1 }, hasHeader: false };
    return { index: { text: 0 }, hasHeader: false };
  }
  return { index, hasHeader: true };
}
