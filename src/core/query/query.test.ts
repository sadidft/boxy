import { describe, expect, it } from 'vitest';
import type { Card } from '@/data/types';
import {
  applyQuery,
  fromCard,
  fromIndex,
  isEmptyQuery,
  lintQuery,
  matches,
  parseLocalDate,
  parseQuery,
  smartDefaults,
  tokenize,
} from './index';
import { indexFromCard } from '@/data/codec';

const DAY = 86_400_000;
const now = Date.UTC(2026, 8, 8, 12);

function card(over: Partial<Card> & { md?: string }): Card {
  const { md, ...rest } = over;
  return {
    id: rest.id ?? 'c',
    boxId: 'b1',
    tabId: 't1',
    type: 'text',
    title: 'Untitled',
    body: { md: md ?? '' },
    tags: [],
    pinned: false,
    order: 'a0',
    vars: {},
    stats: { copyCount: 0, openCount: 0 },
    rev: 0,
    createdAt: now - 30 * DAY,
    updatedAt: now - 30 * DAY,
    ...rest,
  } as Card;
}

const tabs = [
  { id: 't1', name: 'Replies' },
  { id: 't2', name: 'Follow ups' },
];
const ctx = { now, tabs, scope: 'box' as const };

const cards: Card[] = [
  card({
    id: 'thanks',
    title: 'Thanks, received',
    md: 'Hi {{name}}, thanks',
    tags: ['email'],
    pinned: true,
    order: 'a0',
    createdAt: now - 40 * DAY,
    updatedAt: now - 2 * DAY,
  }),
  card({
    id: 'decline',
    title: 'Polite decline',
    md: 'I have to pass',
    tags: ['email', 'tone'],
    label: 'amber',
    order: 'a1',
    stats: { copyCount: 9, lastCopiedAt: now - DAY, openCount: 0 },
  }),
  card({
    id: 'follow',
    title: 'Follow up',
    md: 'Quick follow-up on {{topic}}',
    tags: ['email', 'followup'],
    tabId: 't2',
    order: 'a0',
    createdAt: now - 3 * DAY,
    updatedAt: now - 3 * DAY,
  }),
  card({
    id: 'hours',
    title: 'Hours',
    type: 'table',
    body: {
      columns: [{ id: 'c1', name: 'Date', type: 'date', order: 'a0' }],
      rows: [{ id: 'r1', order: 'a0', cells: { c1: '2026-09-01' } }],
      footer: {},
    },
    tabId: 't2',
    tags: ['time'],
    label: 'mint',
    order: 'a1',
  }),
];
const ids = (list: Card[]) => list.map((c) => c.id);
const run = (q: string, sort?: 'manual' | 'title') => ids(applyQuery(cards, parseQuery(q), ctx, fromCard, sort));

describe('query tokenizer', () => {
  it('keeps quoted phrases together, also behind an operator, and reads the negation prefix', () => {
    expect(tokenize('a "b c" -d in:"Follow ups" -"e f"').map((t) => [t.text, t.negated, t.quoted])).toEqual([
      ['a', false, false],
      ['b c', false, true],
      ['d', true, false],
      ['in:Follow ups', false, false],
      ['e f', true, true],
    ]);
    expect(tokenize('  ').length).toBe(0);
    expect(tokenize('"unterminated phrase').map((t) => t.text)).toEqual(['unterminated phrase']);
  });
});

describe('query parser', () => {
  it('reads every operator and keeps unknown name:value pairs as text', () => {
    const q = parseQuery(
      'hello #Email -#draft type:table -type:text is:pinned has:vars -is:recent label:amber in:Replies -in:"Follow ups" created:7d -updated:2w sort:copied limit:5 @work http://x',
    );
    expect(q.words).toEqual(['hello', 'http://x']);
    expect(q.tags).toEqual(['email']);
    expect(q.notTags).toEqual(['draft']);
    expect(q.types).toEqual(['table']);
    expect(q.notTypes).toEqual(['text']);
    expect(q.flags).toEqual(['pinned', 'template']);
    expect(q.notFlags).toEqual(['recent']);
    expect(q.labels).toEqual(['amber']);
    expect(q.tabs).toEqual(['replies']);
    expect(q.notTabs).toEqual(['follow ups']);
    expect(q.windows).toEqual([
      { field: 'created', ms: 7 * DAY, negated: false },
      { field: 'updated', ms: 14 * DAY, negated: true },
    ]);
    expect(q.sort).toBe('mostCopied');
    expect(q.limit).toBe(5);
    expect(q.boxes).toEqual(['work']);
    expect(q.issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('reports bad values without dropping the rest of the query', () => {
    const q = parseQuery('type:code is:starred label:red sort:size sort:title limit:0 created:soon tag: word');
    expect(q.issues.map((i) => `${i.level}:${i.code}:${i.token}`)).toEqual([
      'error:unknownValue:type:code',
      'error:unknownValue:is:starred',
      'error:unknownValue:label:red',
      'error:unknownValue:sort:size',
      'error:badLimit:limit:0',
      'error:unknownWindow:created:soon',
      'hint:emptyOperator:tag:',
    ]);
    expect(q.sort).toBe('title');
    expect(q.words).toEqual(['word']);
    expect(isEmptyQuery(parseQuery('sort:title limit:3'))).toBe(true);
    expect(isEmptyQuery(parseQuery('#x'))).toBe(false);
  });

  it('lints against the tabs of the box and flags box tokens inside a box', () => {
    const q = parseQuery('in:Replies in:Nowhere @work');
    expect(lintQuery(q, ctx).map((i) => `${i.level}:${i.code}`)).toEqual(['warning:unknownTab', 'warning:boxNotHere']);
    expect(lintQuery(q, { tabs, scope: 'global' }).map((i) => i.code)).toEqual(['unknownTab']);
  });

  it('reads before:, after: and in:trash, and rejects dates that do not exist', () => {
    const q = parseQuery('before:2026-01 after:2025-06-15 in:trash');
    expect(
      q.bounds.map((b) => [
        b.op,
        new Date(b.at).getFullYear(),
        new Date(b.at).getMonth() + 1,
        new Date(b.at).getDate(),
        b.negated,
      ]),
    ).toEqual([
      ['before', 2026, 1, 1, false],
      ['after', 2025, 6, 15, false],
    ]);
    expect(q.trash).toBe(true);
    expect(q.tabs).toEqual([]);
    expect(isEmptyQuery(q)).toBe(false);
    expect(parseQuery('-in:trash').trash).toBe(false);
    expect(parseQuery('-before:2026').bounds[0]?.negated).toBe(true);
    for (const bad of ['before:2026-13', 'after:2026-02-30', 'before:yesterday', 'after:']) {
      const issues = parseQuery(bad).issues.map((i) => i.code);
      expect(issues, bad).toEqual([bad.endsWith(':') ? 'emptyOperator' : 'unknownDate']);
    }
    expect(parseLocalDate('2026-2-5')).toBe(new Date(2026, 1, 5).getTime());
    expect(parseLocalDate('2026')).toBe(new Date(2026, 0, 1).getTime());
    expect(parseLocalDate('20260205')).toBeNull();
    // A Smart Tab never shows the Trash; the Search page does.
    expect(lintQuery(parseQuery('in:trash'), ctx).map((i) => i.code)).toEqual(['trashNotHere']);
    expect(lintQuery(parseQuery('in:trash'), { tabs, scope: 'global' })).toEqual([]);
  });
});

describe('query matching', () => {
  it('matches words in title, body and tags, phrases, and negations', () => {
    expect(run('thanks')).toEqual(['thanks']);
    expect(run('"quick follow-up"')).toEqual(['follow']);
    expect(run('tone')).toEqual(['decline']);
    expect(run('-email')).toEqual(['hours']);
    expect(run('email -follow')).toEqual(['thanks', 'decline']);
  });

  it('filters by tag prefix, type, label, flags, tab and time windows', () => {
    expect(run('#follow')).toEqual(['follow']);
    expect(run('#email -#tone')).toEqual(['thanks', 'follow']);
    expect(run('type:table')).toEqual(['hours']);
    expect(run('label:amber label:mint')).toEqual(['decline', 'hours']);
    expect(run('-label:amber')).toEqual(['thanks', 'follow', 'hours']);
    expect(run('is:pinned')).toEqual(['thanks']);
    expect(run('is:template')).toEqual(['thanks', 'follow']);
    expect(run('has:vars -is:pinned')).toEqual(['follow']);
    expect(run('is:recent')).toEqual(['thanks', 'decline', 'follow']);
    expect(run('in:"Follow ups"')).toEqual(['follow', 'hours']);
    expect(run('in:t1')).toEqual(['thanks', 'decline']);
    expect(run('-in:Replies')).toEqual(['follow', 'hours']);
    expect(run('created:7d')).toEqual(['follow']);
    expect(run('updated:1w')).toEqual(['thanks', 'follow']);
    expect(run('copied:2d')).toEqual(['decline']);
    expect(run('-updated:1w')).toEqual(['decline', 'hours']);
  });

  it('bounds the last edit with before: (exclusive) and after: (inclusive)', () => {
    // thanks and follow were edited in September 2026, decline and hours in August.
    expect(run('before:2026-09-01')).toEqual(['decline', 'hours']);
    expect(run('after:2026-09-01')).toEqual(['thanks', 'follow']);
    expect(run('-before:2026-09-01')).toEqual(['thanks', 'follow']);
    expect(run('after:2026')).toEqual(['thanks', 'decline', 'follow', 'hours']);
    expect(run('before:2026')).toEqual([]);
    expect(run('after:2026-08 before:2026-09-01 #email')).toEqual(['decline']);
    const edge = card({ id: 'edge', updatedAt: new Date(2026, 8, 1).getTime() });
    expect(matches(fromCard(edge), parseQuery('after:2026-09-01'), ctx)).toBe(true);
    expect(matches(fromCard(edge), parseQuery('before:2026-09-01'), ctx)).toBe(false);
  });

  it('sorts with pinned first, follows the tab order for manual, and applies limit', () => {
    expect(run('')).toEqual(['thanks', 'decline', 'follow', 'hours']);
    expect(run('sort:title')).toEqual(['thanks', 'follow', 'hours', 'decline']);
    expect(run('sort:newest')).toEqual(['thanks', 'follow', 'decline', 'hours']);
    expect(run('sort:oldest -is:pinned')).toEqual(['decline', 'hours', 'follow']);
    expect(run('sort:copied')).toEqual(['thanks', 'decline', 'follow', 'hours']);
    expect(run('sort:lastcopied -is:pinned')).toEqual(['decline', 'follow', 'hours']);
    expect(run('limit:2')).toEqual(['thanks', 'decline']);
    expect(run('', 'title')).toEqual(['thanks', 'follow', 'hours', 'decline']);
    expect(run('sort:manual', 'title')).toEqual(['thanks', 'decline', 'follow', 'hours']);
  });

  it('gives the same verdict for full cards and index rows', () => {
    for (const q of ['email', 'is:template', 'type:table', 'label:mint', '#fol', 'in:Replies', 'created:7d']) {
      const parsed = parseQuery(q);
      for (const c of cards)
        expect(matches(fromIndex(indexFromCard(c)), parsed, ctx)).toBe(matches(fromCard(c), parsed, ctx));
    }
  });

  it('derives defaults for a new card from the query', () => {
    expect(smartDefaults(parseQuery('#email #tone -#draft is:pinned label:amber type:text in:Replies'))).toEqual({
      tags: ['email', 'tone'],
      pinned: true,
      label: 'amber',
      type: 'text',
      tab: 'replies',
    });
    expect(smartDefaults(parseQuery('label:amber label:mint type:text type:table'))).toEqual({
      tags: [],
      pinned: undefined,
      label: undefined,
      type: undefined,
      tab: undefined,
    });
  });
});
