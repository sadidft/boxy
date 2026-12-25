import type { BoxMeta, Card, Tab, TableBody, TextBody } from '../types';
import { tableToMarkdownText } from '@/core/copy';

/**
 * Markdown export: one `.md` file per Card in `<Box>/<Tab>/<Card>.md`, with a small front matter block and the
 * Card text (tables become Markdown tables with their formulas evaluated). A `README.md` at the root lists
 * everything, Smart Tabs included with their query. This is the format for reading Boxy data elsewhere
 * (Obsidian, a text editor, a git repository); the JSON export remains the round-trip format with ids,
 * history and raw formulas.
 */
export interface MarkdownFile {
  path: string;
  text: string;
}

export interface MarkdownBundle {
  files: MarkdownFile[];
  counts: { boxes: number; tabs: number; cards: number };
}

export interface FrontMatter {
  title?: string;
  id?: string;
  type?: 'text' | 'table';
  tags?: string[];
  label?: string;
  pinned?: boolean;
  created?: string;
  updated?: string;
  [key: string]: unknown;
}

const MAX_NAME = 80;

/** A file or folder name that every file system accepts; never empty. */
export function safeName(s: string, fallback: string): string {
  const cleaned = Array.from(s)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code > 0x1f && code !== 0x7f;
    })
    .join('')
    .replace(/[\\/:*?"<>|#%]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.-]+|[\s.-]+$/g, '')
    .slice(0, MAX_NAME)
    .trim();
  return cleaned || fallback;
}

const needsQuotes = (v: string) =>
  v === '' || /^[\s'"[\]{}#&*!|>%@`,:?-]|[:#]\s|\s$|^(true|false|null|yes|no|~)$|^[-+.\d]/i.test(v) || /[\n\r]/.test(v);

/** A YAML scalar: plain when harmless, otherwise a JSON string (valid YAML). */
export function yamlScalar(v: string): string {
  return needsQuotes(v) ? JSON.stringify(v) : v;
}

export function frontMatter(card: Card): string {
  const lines = [
    `title: ${yamlScalar(card.title)}`,
    `id: ${card.id}`,
    `type: ${card.type}`,
    `tags: [${card.tags.map(yamlScalar).join(', ')}]`,
  ];
  if (card.label) lines.push(`label: ${card.label}`);
  if (card.pinned) lines.push('pinned: true');
  lines.push(
    `created: ${new Date(card.createdAt).toISOString()}`,
    `updated: ${new Date(card.updatedAt).toISOString()}`,
  );
  return `---\n${lines.join('\n')}\n---\n`;
}

export function cardToMarkdown(card: Card): string {
  const body = card.type === 'table' ? tableToMarkdownText(card.body as TableBody) : ((card.body as TextBody).md ?? '');
  return `${frontMatter(card)}\n${body.replace(/\s+$/, '')}\n`;
}

const byOrder = <T extends { order: string }>(a: T, b: T) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0);

export function buildMarkdownBundle(
  boxes: readonly BoxMeta[],
  tabs: readonly Tab[],
  cards: readonly Card[],
  exportedAt = new Date(),
): MarkdownBundle {
  const used = new Set<string>();
  const unique = (path: string): string => {
    if (!used.has(path)) {
      used.add(path);
      return path;
    }
    const dot = path.lastIndexOf('.');
    const stem = dot > path.lastIndexOf('/') ? path.slice(0, dot) : path;
    const ext = dot > path.lastIndexOf('/') ? path.slice(dot) : '';
    for (let n = 2; ; n += 1) {
      const candidate = `${stem} (${n})${ext}`;
      if (!used.has(candidate)) {
        used.add(candidate);
        return candidate;
      }
    }
  };
  const files: MarkdownFile[] = [];
  const readme: string[] = [
    '# Boxy export',
    '',
    `Exported ${exportedAt.toISOString()}. ${boxes.length} Boxes, ${tabs.length} Tabs, ${cards.length} Cards.`,
    'One file per Card: `Box/Tab/Card.md`, front matter first. Tables are Markdown tables with their formulas',
    'evaluated. Import the folder (as a zip) into Boxy from Settings > Import & Export; ids in the front matter',
    'let Boxy recognise Cards it already has.',
    '',
  ];
  const boxFolders = new Map<string, string>();
  for (const box of [...boxes].sort(byOrder)) {
    const folder = unique(safeName(box.name, 'Box'));
    boxFolders.set(box.id, folder);
    readme.push(`## ${box.name}${box.archived ? ' (archived)' : ''}`, '');
    const boxTabs = tabs.filter((t) => t.boxId === box.id).sort(byOrder);
    for (const tab of boxTabs) {
      if (tab.kind === 'smart') {
        readme.push(`- Smart Tab "${tab.name}": \`${tab.smartQuery ?? ''}\``);
        continue;
      }
      const tabFolder = unique(`${folder}/${safeName(tab.name, 'Tab')}`);
      const tabCards = cards.filter((c) => c.tabId === tab.id).sort(byOrder);
      readme.push(`- ${tab.name} (${tabCards.length})`);
      for (const card of tabCards) {
        const path = unique(`${tabFolder}/${safeName(card.title, 'Untitled')}.md`);
        files.push({ path, text: cardToMarkdown(card) });
        readme.push(`  - [${card.title || 'Untitled'}](<${path}>)`);
      }
    }
    readme.push('');
  }
  files.unshift({ path: 'README.md', text: `${readme.join('\n').replace(/\n+$/, '')}\n` });
  return { files, counts: { boxes: boxes.length, tabs: tabs.length, cards: cards.length } };
}

/**
 * Reads the front matter block at the top of a Markdown file. Understands the subset Boxy writes plus the
 * forms other tools use for the same keys: `key: value`, JSON-quoted strings, `[a, b]` flow lists and
 * `- item` block lists. Anything else is kept as text under its key. Returns the body without the block.
 */
export function parseFrontMatter(text: string): { data: FrontMatter; body: string } {
  const m = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { data: {}, body: text };
  const data: FrontMatter = {};
  const lines = m[1]!.split(/\r?\n/);
  let listKey: string | null = null;
  for (const line of lines) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && listKey) {
      (data[listKey] as string[]).push(unquote(item[1]!));
      continue;
    }
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1]!;
    const raw = kv[2]!.trim();
    listKey = null;
    if (raw === '') {
      data[key] = [];
      listKey = key;
    } else if (raw.startsWith('[') && raw.endsWith(']')) {
      data[key] = splitFlow(raw.slice(1, -1)).map(unquote).filter(Boolean);
    } else data[key] = scalar(raw);
  }
  const tags = data.tags;
  if (typeof tags === 'string') data.tags = (tags as string).split(/[,\s]+/).filter(Boolean);
  if (data.pinned !== undefined && typeof data.pinned !== 'boolean') data.pinned = String(data.pinned) === 'true';
  if (data.type !== 'table' && data.type !== undefined) data.type = 'text';
  return { data, body: text.slice(m[0].length) };
}

function splitFlow(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]!;
    if (quote) {
      cur += ch;
      if (ch === '\\' && quote === '"') cur += s[++i] ?? '';
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === ',') {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function unquote(v: string): string {
  const s = v.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    try {
      return String(JSON.parse(s));
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return s.slice(1, -1).replace(/''/g, "'");
  return s.replace(/^#/, '');
}

function scalar(raw: string): unknown {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return unquote(raw);
}

/** The first Markdown table in `text` as header and rows, or null; `|` inside cells may be escaped as `\|`. */
export function parseMarkdownTable(text: string): { header: string[]; rows: string[][] } | null {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i + 1 < lines.length; i += 1) {
    if (!/^\s*\|/.test(lines[i]!) || !/^\s*\|?\s*:?-{3,}/.test(lines[i + 1]!)) continue;
    const header = splitRow(lines[i]!);
    const rows: string[][] = [];
    for (let j = i + 2; j < lines.length && /^\s*\|/.test(lines[j]!); j += 1) rows.push(splitRow(lines[j]!));
    return { header, rows };
  }
  return null;
}

function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  const s = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]!;
    if (ch === '\\' && s[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}
