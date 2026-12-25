import { describe, expect, it } from 'vitest';
import type { BoxMeta, Card, Tab } from '../types';
import { CSV_COLUMNS, cardsToCsv, detectSeparator, mapCsvHeader, parseCsv } from './csv';

const box: BoxMeta = {
  id: 'b1',
  name: 'Work',
  icon: 'box',
  color: 'mint',
  order: 'a0',
  archived: false,
  sync: 'local',
  cardCount: 0,
  tabCount: 0,
  createdAt: 1,
  updatedAt: 1,
};
const tab: Tab = {
  id: 't1',
  boxId: 'b1',
  name: 'Mail',
  icon: 'folder',
  pinned: false,
  order: 'a0',
  kind: 'manual',
  createdAt: 1,
  updatedAt: 1,
};
const card = (id: string, title: string, md: string, order: string): Card => ({
  id,
  boxId: 'b1',
  tabId: 't1',
  type: 'text',
  title,
  body: { md },
  tags: ['a', 'b'],
  pinned: true,
  order,
  vars: {},
  stats: { copyCount: 0, openCount: 0 },
  rev: 1,
  createdAt: Date.UTC(2026, 0, 1),
  updatedAt: Date.UTC(2026, 0, 2),
});

describe('cardsToCsv', () => {
  it('writes a header, quotes what needs quoting and keeps Box then Tab then Card order', () => {
    const csv = cardsToCsv(
      [box],
      [tab],
      [card('c2', 'Second', 'line 1\nline 2', 'a1'), card('c1', 'Say "hi", please', 'plain', 'a0')],
    );
    expect(csv.startsWith('\uFEFF' + CSV_COLUMNS.join(',') + '\r\n')).toBe(true);
    const rows = parseCsv(csv);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toEqual([
      'Work',
      'Mail',
      'Say "hi", please',
      'text',
      'a b',
      '',
      'true',
      'plain',
      '2026-01-01T00:00:00.000Z',
      '2026-01-02T00:00:00.000Z',
      'c1',
    ]);
    expect(rows[2]![7]).toBe('line 1\nline 2');
  });
});

describe('parseCsv', () => {
  it('handles quotes, embedded separators and line breaks, CR line ends and a byte order mark', () => {
    expect(parseCsv('\uFEFFa,b\r"x,1","he said ""no"""\r\n"multi\nline",z\n')).toEqual([
      ['a', 'b'],
      ['x,1', 'he said "no"'],
      ['multi\nline', 'z'],
    ]);
  });

  it('detects semicolon and tab separators from the header line', () => {
    expect(detectSeparator('title;text;tags\n')).toBe(';');
    expect(detectSeparator('title\ttext\n')).toBe('\t');
    expect(detectSeparator('title,text;x\n')).toBe(',');
    expect(parseCsv('title\ttext\nA\tone\n')).toEqual([
      ['title', 'text'],
      ['A', 'one'],
    ]);
  });

  it('ignores blank lines and keeps empty cells', () => {
    expect(parseCsv('a,,c\n\n,,\n')).toEqual([
      ['a', '', 'c'],
      ['', '', ''],
    ]);
  });
});

describe('mapCsvHeader', () => {
  it('recognises the names other tools use, case and spacing aside', () => {
    const m = mapCsvHeader(['Name', 'Content', 'Keywords', 'Created At', 'Folder']);
    expect(m.hasHeader).toBe(true);
    expect(m.index).toEqual({ title: 0, text: 1, tags: 2, created: 3, box: 4 });
  });

  it('falls back to first column title and last column text when there is no header', () => {
    expect(mapCsvHeader(['Hello', 'some', 'words'])).toEqual({ index: { title: 0, text: 2 }, hasHeader: false });
    expect(mapCsvHeader(['only text'])).toEqual({ index: { text: 0 }, hasHeader: false });
  });
});
