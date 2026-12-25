import { describe, expect, it } from 'vitest';
import type { Card, TrashItem } from '@/data/types';
import { parseQuery } from '@/core/query';
import { searchTrash, trashedCards } from './trash';

const DAY = 86_400_000;
const now = Date.UTC(2026, 8, 8, 12);

function card(id: string, title: string, md: string, over: Partial<Card> = {}): Card {
  return {
    id,
    boxId: 'b1',
    tabId: 't1',
    type: 'text',
    title,
    body: { md },
    tags: [],
    pinned: false,
    order: 'a0',
    vars: {},
    stats: { copyCount: 0, openCount: 0 },
    rev: 0,
    createdAt: now - 10 * DAY,
    updatedAt: now - 10 * DAY,
    ...over,
  } as Card;
}

function trashed(id: string, c: Card, deletedAt: number, boxId = 'b1'): TrashItem {
  return { id, entity: 'card', entityId: c.id, boxId, label: c.title, deletedAt, payload: c };
}

const items: TrashItem[] = [
  trashed('x1', card('c1', 'Thanks, received', 'Hi {{name}}, thanks', { tags: ['email'] }), now - 3 * DAY),
  trashed('x2', card('c2', 'Polite decline', 'I have to pass', { tags: ['email', 'tone'], label: 'amber' }), now - DAY),
  trashed('x3', card('c3', 'Standup notes', 'yesterday, today, blockers', { boxId: 'b2' }), now - 2 * DAY, 'b2'),
  {
    id: 'x4',
    entity: 'tab',
    entityId: 't9',
    boxId: 'b1',
    label: 'Old tab',
    deletedAt: now,
    payload: { tab: {}, cards: [] },
  },
  { id: 'x5', entity: 'card', entityId: 'c9', boxId: 'b1', label: 'broken', deletedAt: now, payload: null },
];
const boxNames = new Map([
  ['b1', 'Email replies'],
  ['b2', 'Work'],
]);
const ids = (hits: { item: TrashItem }[]) => hits.map((h) => h.item.id);

describe('in:trash search', () => {
  it('only considers Card snapshots with a usable payload', () => {
    expect(trashedCards(items).map((h) => h.card.id)).toEqual(['c1', 'c2', 'c3']);
  });

  it('matches words, tags, labels and Box names on the snapshot, most recently deleted first', () => {
    expect(ids(searchTrash(items, boxNames, 'in:trash', 200, now))).toEqual(['x2', 'x3', 'x1']);
    expect(ids(searchTrash(items, boxNames, 'in:trash thanks', 200, now))).toEqual(['x1']);
    expect(ids(searchTrash(items, boxNames, 'in:trash #email', 200, now))).toEqual(['x2', 'x1']);
    expect(ids(searchTrash(items, boxNames, 'in:trash label:amber', 200, now))).toEqual(['x2']);
    expect(ids(searchTrash(items, boxNames, 'in:trash @work', 200, now))).toEqual(['x3']);
    expect(ids(searchTrash(items, boxNames, 'in:trash has:vars', 200, now))).toEqual(['x1']);
    expect(ids(searchTrash(items, boxNames, 'in:trash -#email', 200, now))).toEqual(['x3']);
  });

  it('honours sort: and limit: and accepts a parsed query', () => {
    expect(ids(searchTrash(items, boxNames, 'in:trash sort:title', 200, now))).toEqual(['x2', 'x3', 'x1']);
    expect(ids(searchTrash(items, boxNames, 'in:trash limit:1', 200, now))).toEqual(['x2']);
    expect(ids(searchTrash(items, boxNames, parseQuery('in:trash blockers'), 200, now))).toEqual(['x3']);
    expect(ids(searchTrash(items, boxNames, 'in:trash', 2, now))).toEqual(['x2', 'x3']);
  });
});
