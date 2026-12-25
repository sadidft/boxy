import { describe, expect, it } from 'vitest';
import type { BoxMeta, Card, Tab } from '../types';
import {
  buildMarkdownBundle,
  cardToMarkdown,
  parseFrontMatter,
  parseMarkdownTable,
  safeName,
  yamlScalar,
} from './markdown';

const box = (id: string, name: string, order: string, archived = false): BoxMeta => ({
  id,
  name,
  icon: 'box',
  color: 'mint',
  order,
  archived,
  sync: 'local',
  cardCount: 0,
  tabCount: 0,
  createdAt: 1,
  updatedAt: 1,
});
const tab = (id: string, boxId: string, name: string, order: string, smart?: string): Tab => ({
  id,
  boxId,
  name,
  icon: 'folder',
  pinned: false,
  order,
  kind: smart ? 'smart' : 'manual',
  ...(smart ? { smartQuery: smart } : {}),
  createdAt: 1,
  updatedAt: 1,
});
const card = (
  id: string,
  boxId: string,
  tabId: string,
  title: string,
  order: string,
  extra: Partial<Card> = {},
): Card => ({
  id,
  boxId,
  tabId,
  type: 'text',
  title,
  body: { md: `Body of ${title}` },
  tags: [],
  pinned: false,
  order,
  vars: {},
  stats: { copyCount: 0, openCount: 0 },
  rev: 1,
  createdAt: Date.UTC(2026, 0, 2, 3, 4, 5),
  updatedAt: Date.UTC(2026, 1, 3, 4, 5, 6),
  ...extra,
});

describe('cardToMarkdown', () => {
  it('writes front matter Boxy can read back, with quoting only where YAML needs it', () => {
    const c = card('c1', 'b1', 't1', 'Hello: world', 'a0', {
      tags: ['email', 'to do', '#x', '2026'],
      label: 'amber',
      pinned: true,
    });
    const text = cardToMarkdown(c);
    expect(
      text.startsWith(
        '---\ntitle: "Hello: world"\nid: c1\ntype: text\ntags: [email, to do, "#x", "2026"]\nlabel: amber\npinned: true\n',
      ),
    ).toBe(true);
    expect(text).toContain('created: 2026-01-02T03:04:05.000Z');
    expect(text.endsWith('---\n\nBody of Hello: world\n')).toBe(true);
    const back = parseFrontMatter(text);
    expect(back.data).toMatchObject({
      title: 'Hello: world',
      id: 'c1',
      type: 'text',
      tags: ['email', 'to do', '#x', '2026'],
      label: 'amber',
      pinned: true,
    });
    expect(back.body.trim()).toBe('Body of Hello: world');
  });

  it('renders a table Card as a Markdown table with the footer evaluated', () => {
    const c = card('c2', 'b1', 't1', 'Prices', 'a0', {
      type: 'table',
      body: {
        columns: [
          { id: 'a', name: 'Item', type: 'text', order: 'a0' },
          { id: 'b', name: 'Price', type: 'number', order: 'a1' },
        ],
        rows: [
          { id: 'r1', order: 'a0', cells: { a: 'Tea', b: '2' } },
          { id: 'r2', order: 'a1', cells: { a: 'Cake | slice', b: '3' } },
        ],
        footer: { b: 'sum//all' },
      },
    });
    const text = cardToMarkdown(c);
    expect(text).toContain('| Item | Price |\n| --- | --- |\n| Tea | 2 |\n| Cake \\| slice | 3 |\n|  | 5 |');
    const table = parseMarkdownTable(parseFrontMatter(text).body);
    expect(table?.header).toEqual(['Item', 'Price']);
    expect(table?.rows[1]).toEqual(['Cake | slice', '3']);
  });
});

describe('buildMarkdownBundle', () => {
  it('places files under Box/Tab, keeps names unique and lists Smart Tabs in the README', () => {
    const boxes = [box('b2', 'Work', 'a1'), box('b1', 'Home / Garden?', 'a0', true)];
    const tabs = [
      tab('t1', 'b1', 'Plants', 'a0'),
      tab('t2', 'b2', 'Mail', 'a0'),
      tab('t3', 'b2', 'Pinned', 'a1', 'is:pinned'),
    ];
    const cards = [
      card('c1', 'b1', 't1', 'Water', 'a0'),
      card('c2', 'b2', 't2', 'Thanks', 'a1'),
      card('c3', 'b2', 't2', 'Thanks', 'a0'),
      card('c4', 'b2', 't2', '', 'a2'),
    ];
    const bundle = buildMarkdownBundle(boxes, tabs, cards, new Date(Date.UTC(2026, 8, 4)));
    expect(bundle.counts).toEqual({ boxes: 2, tabs: 3, cards: 4 });
    expect(bundle.files.map((f) => f.path)).toEqual([
      'README.md',
      'Home - Garden/Plants/Water.md',
      'Work/Mail/Thanks.md',
      'Work/Mail/Thanks (2).md',
      'Work/Mail/Untitled.md',
    ]);
    const readme = bundle.files[0]!.text;
    expect(readme).toContain('## Home / Garden? (archived)');
    expect(readme).toContain('- Smart Tab "Pinned": `is:pinned`');
    expect(readme).toContain('[Thanks](<Work/Mail/Thanks (2).md>)');
    expect(bundle.files[2]!.text).toContain('id: c3');
  });
});

describe('parseFrontMatter', () => {
  it('reads block lists, quoted strings, CRLF files and leaves text without a block alone', () => {
    const text =
      "\uFEFF---\r\ntitle: 'It''s fine'\r\ntags:\r\n  - one\r\n  - \"two words\"\r\npinned: yes\r\n---\r\n# Heading\r\n";
    const { data, body } = parseFrontMatter(text);
    expect(data.title).toBe("It's fine");
    expect(data.tags).toEqual(['one', 'two words']);
    expect(data.pinned).toBe(false);
    expect(body).toBe('# Heading\r\n');
    expect(parseFrontMatter('--- not front matter\ntext')).toEqual({ data: {}, body: '--- not front matter\ntext' });
  });

  it('keeps unknown keys and normalises tags given as a string', () => {
    const { data } = parseFrontMatter('---\ntags: a, #b  c\naliases: [x]\n---\nbody');
    expect(data.tags).toEqual(['a', '#b', 'c']);
    expect(data.aliases).toEqual(['x']);
  });
});

describe('safeName and yamlScalar', () => {
  it('produces file names every file system accepts', () => {
    expect(safeName('  a/b\\c:d*e?f"g<h>i|j#k%l  ', 'x')).toBe('a-b-c-d-e-f-g-h-i-j-k-l');
    expect(safeName('...', 'Untitled')).toBe('Untitled');
    expect(safeName('x'.repeat(100), 'x')).toHaveLength(80);
  });

  it('quotes scalars YAML would otherwise misread', () => {
    expect(yamlScalar('plain words')).toBe('plain words');
    expect(yamlScalar('2026-01-02')).toBe('"2026-01-02"');
    expect(yamlScalar('yes')).toBe('"yes"');
    expect(yamlScalar('a: b')).toBe('"a: b"');
    expect(yamlScalar('#tag')).toBe('"#tag"');
    expect(yamlScalar('')).toBe('""');
  });
});
