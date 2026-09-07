import { describe, expect, it } from 'vitest';
import { getDB } from './db';
import { createBox } from './repo/boxes';
import { createTab } from './repo/tabs';
import { createCard, getCard, listCards, updateCard } from './repo/cards';
import { listRevisions } from './repo/revisions';
import { bulkDuplicate, bulkMoveToTab, bulkTrash, bulkUpdate, moveCardsToBox, undoMove } from './repo/bulk';
import { canUndo, undo } from './repo/undo';
import { listTrash, restore } from './repo/trash';
import type { TextBody } from './types';

async function seed() {
  const boxId = await createBox({ name: 'Work', icon: 'briefcase', color: 'cyan' });
  const tabId = await createTab(boxId, { name: 'Email' });
  const other = await createTab(boxId, { name: 'Other' });
  const a = await createCard(boxId, tabId, { title: 'A', body: { md: 'a' }, tags: ['x'] });
  const b = await createCard(boxId, tabId, { title: 'B', body: { md: 'b' } });
  const c = await createCard(boxId, tabId, { title: 'C', body: { md: 'c' }, tags: ['x', 'y'] });
  return { boxId, tabId, other, a, b, c };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('bulk actions', () => {
  it('pins, labels and tags many cards in one transaction that undo reverts at once', async () => {
    const { boxId, a, b, c } = await seed();
    await sleep(450); // leave the creation capture window of the undo manager
    const n = await bulkUpdate(boxId, [a, b, c], {
      pinned: true,
      label: 'amber',
      addTags: ['Team'],
      removeTags: ['x'],
    });
    expect(n).toBe(3);
    const cards = await listCards(boxId);
    expect(cards.every((x) => x.pinned && x.label === 'amber')).toBe(true);
    expect((await getCard(boxId, c))!.tags).toEqual(['y', 'Team']);
    expect((await getCard(boxId, a))!.tags).toEqual(['Team']);
    expect(canUndo(boxId)).toBe(true);
    await undo(boxId);
    const after = await listCards(boxId);
    expect(after.every((x) => !x.pinned && !x.label)).toBe(true);
    expect((await getCard(boxId, c))!.tags).toEqual(['x', 'y']);
  });

  it('moves cards to another tab keeping their relative order, appended after existing ones', async () => {
    const { boxId, tabId, other, a, b, c } = await seed();
    const existing = await createCard(boxId, other, { title: 'Z', body: { md: 'z' } });
    expect(await bulkMoveToTab(boxId, [c, a], other)).toBe(2);
    const moved = (await listCards(boxId, other)).sort((x, y) => x.order.localeCompare(y.order)).map((x) => x.id);
    expect(moved).toEqual([existing, a, c]);
    expect((await listCards(boxId, tabId)).map((x) => x.id)).toEqual([b]);
    expect(await getDB().cards_index.where('[boxId+tabId]').equals([boxId, other]).count()).toBe(3);
  });

  it('moves cards to a different Box with their history and can bring them back', async () => {
    const { boxId, tabId, a, b } = await seed();
    await updateCard(boxId, a, { body: { md: 'a2' } });
    const box2 = await createBox({ name: 'Home', icon: 'house', color: 'pink' });
    const tab2 = await createTab(box2, { name: 'Inbox' });
    const receipt = await moveCardsToBox(boxId, [a, b], box2, tab2);
    expect(receipt.cards.map((x) => x.id)).toEqual([a, b]);
    expect(await listCards(boxId, tabId)).toHaveLength(1);
    const there = await listCards(box2, tab2);
    expect(there.map((x) => x.title)).toEqual(['A', 'B']);
    expect(there[0]!.boxId).toBe(box2);
    expect((there[0]!.body as TextBody).md).toBe('a2');
    const revs = await listRevisions(a);
    expect(revs).toHaveLength(1);
    expect(revs[0]!.boxId).toBe(box2);
    expect(await getDB().cards_index.where('boxId').equals(box2).count()).toBe(2);

    await undoMove(receipt);
    expect(await listCards(box2, tab2)).toHaveLength(0);
    const back = await listCards(boxId, tabId);
    expect(back.map((x) => x.id).sort()).toEqual([a, b, back.find((x) => x.title === 'C')!.id].sort());
    expect((await listRevisions(a))[0]!.boxId).toBe(boxId);
    expect(await getDB().cards_index.where('boxId').equals(boxId).count()).toBe(3);
  });

  it('trashes many cards as separate restorable entries', async () => {
    const { boxId, a, b } = await seed();
    const trashIds = await bulkTrash(boxId, [a, b]);
    expect(trashIds).toHaveLength(2);
    expect(await listCards(boxId)).toHaveLength(1);
    expect(await listTrash()).toHaveLength(2);
    await restore(trashIds[0]!);
    expect((await getCard(boxId, a))?.title).toBe('A');
    expect(await listTrash()).toHaveLength(1);
  });

  it('duplicates cards with fresh ids, no stats and a suffix', async () => {
    const { boxId, tabId, a, c } = await seed();
    const ids = await bulkDuplicate(boxId, [a, c], 'copy');
    expect(ids).toHaveLength(2);
    const all = await listCards(boxId, tabId);
    expect(all).toHaveLength(5);
    const dupA = (await getCard(boxId, ids[0]!))!;
    expect(dupA.title).toBe('A (copy)');
    expect((dupA.body as TextBody).md).toBe('a');
    expect(dupA.tags).toEqual(['x']);
    expect(dupA.stats.copyCount).toBe(0);
    // Editing the duplicate does not touch the original (bodies are deep copies).
    await updateCard(boxId, ids[0]!, { body: { md: 'changed' } });
    expect(((await getCard(boxId, a))!.body as TextBody).md).toBe('a');
  });
});
