import { beforeEach, describe, expect, it } from 'vitest';
import type { CardIndex } from '@/data/types';
import { resetSearchCache, searchCacheSize, syncIndex } from './cache';
import { searchIndex } from './index';

const row = (id: string, title: string, extra: Partial<CardIndex> = {}): CardIndex => ({
  id,
  boxId: 'b',
  tabId: 't',
  type: 'text',
  title,
  preview: title,
  tags: [],
  pinned: 0,
  order: 'a0',
  copyCount: 0,
  hasVars: 0,
  bytes: title.length,
  createdAt: 1,
  updatedAt: 1,
  ...extra,
});

const names = new Map([['b', 'Box']]);
const titles = (rows: CardIndex[], q: string) => searchIndex(syncIndex(rows), rows, names, q).map((h) => h.row.title);

describe('shared search index', () => {
  beforeEach(() => resetSearchCache());

  it('builds once and returns the same instance for unchanged rows', () => {
    const rows = [row('1', 'Invoice reminder'), row('2', 'Meeting agenda')];
    const first = syncIndex(rows);
    expect(syncIndex([...rows])).toBe(first);
    expect(searchCacheSize()).toBe(2);
    expect(titles(rows, 'invoice')).toEqual(['Invoice reminder']);
  });

  it('re-indexes only Cards whose content changed and forgets removed ones', () => {
    const rows = [row('1', 'Invoice reminder'), row('2', 'Meeting agenda')];
    syncIndex(rows);
    const edited = [row('1', 'Receipt reminder', { updatedAt: 2 }), row('3', 'Parking at the venue')];
    expect(titles(edited, 'invoice')).toEqual([]);
    expect(titles(edited, 'receipt')).toEqual(['Receipt reminder']);
    expect(titles(edited, 'parking')).toEqual(['Parking at the venue']);
    expect(titles(edited, 'agenda')).toEqual([]);
    expect(searchCacheSize()).toBe(2);
  });

  it('notices tag changes even when the title stays the same', () => {
    const rows = [row('1', 'Weekly summary')];
    syncIndex(rows);
    expect(titles(rows, 'report')).toEqual([]);
    const tagged = [row('1', 'Weekly summary', { tags: ['report'], updatedAt: 2 })];
    expect(titles(tagged, 'report')).toEqual(['Weekly summary']);
  });
});
