import { describe, expect, it, vi } from 'vitest';
import { getDB } from './db';
import { createBox, removeBox } from './repo/boxes';
import { createTab } from './repo/tabs';
import { createCard, getCard, listCards, removeCard, updateCard } from './repo/cards';
import { acquireBox, detachAllForTests, flushProjections, projectionStampKey, releaseBox } from './store';
import { closeAllDocs } from './ydoc';

/** Drops the in-memory doc and tracker, the way a fresh page load starts. */
function reopenFromDisk(): void {
  detachAllForTests();
  closeAllDocs();
}

/** Opens the box the way the first reader of a page does and waits for the heal pass to settle. */
async function firstOpen(boxId: string): Promise<void> {
  await acquireBox(boxId);
  await flushProjections(boxId);
  releaseBox(boxId);
}

describe('projection stamp', () => {
  it('is written with the rows and skips the full rebuild when the doc did not change', async () => {
    const boxId = await createBox({ name: 'Stamp', icon: 'box', color: 'mint' });
    const tabId = await createTab(boxId, { name: 'Inbox' });
    await createCard(boxId, tabId, { title: 'One', body: { md: 'one' } });
    await createCard(boxId, tabId, { title: 'Two', body: { md: 'two' } });
    const db = getDB();
    const stamp = await db.settings.get(projectionStampKey(boxId));
    expect(typeof stamp?.value).toBe('string');

    reopenFromDisk();
    const bulkPut = vi.spyOn(db.cards_index, 'bulkPut');
    await firstOpen(boxId);
    expect(bulkPut).not.toHaveBeenCalled();
    expect(await db.cards_index.where('boxId').equals(boxId).count()).toBe(2);
    bulkPut.mockRestore();
  });

  it('rebuilds when the index drifted from the doc, including after deletes only', async () => {
    const boxId = await createBox({ name: 'Drift', icon: 'box', color: 'mint' });
    const tabId = await createTab(boxId, { name: 'Inbox' });
    const a = await createCard(boxId, tabId, { title: 'A', body: { md: 'a' } });
    await createCard(boxId, tabId, { title: 'B', body: { md: 'b' } });
    const db = getDB();

    // A stale stamp (from before the delete) must not hide the change: deletes move the Yjs delete set.
    const before = (await db.settings.get(projectionStampKey(boxId)))?.value;
    await removeCard(boxId, a);
    const after = (await db.settings.get(projectionStampKey(boxId)))?.value;
    expect(after).not.toBe(before);

    // Index rows lost behind the stamp's back are restored by the heal pass.
    await db.cards_index.where('boxId').equals(boxId).delete();
    reopenFromDisk();
    await firstOpen(boxId);
    expect((await db.cards_index.where('boxId').equals(boxId).toArray()).map((r) => r.title)).toEqual(['B']);
  });

  it('is removed with the box', async () => {
    const boxId = await createBox({ name: 'Gone', icon: 'box', color: 'mint' });
    const db = getDB();
    expect(await db.settings.get(projectionStampKey(boxId))).toBeDefined();
    await removeBox(boxId);
    expect(await db.settings.get(projectionStampKey(boxId))).toBeUndefined();
  });
});

describe('decoded card cache', () => {
  it('keeps the identity of unchanged cards across reads and refreshes the edited one', async () => {
    const boxId = await createBox({ name: 'Cache', icon: 'box', color: 'mint' });
    const tabId = await createTab(boxId, { name: 'Inbox' });
    const a = await createCard(boxId, tabId, { title: 'A', body: { md: 'a' } });
    const b = await createCard(boxId, tabId, { title: 'B', body: { md: 'b' } });

    const first = await listCards(boxId, tabId);
    const again = await listCards(boxId, tabId);
    expect(again.find((c) => c.id === a)).toBe(first.find((c) => c.id === a));
    expect(await getCard(boxId, b)).toBe(first.find((c) => c.id === b));

    await updateCard(boxId, a, { title: 'A2' });
    const third = await listCards(boxId, tabId);
    expect(third.find((c) => c.id === a)).not.toBe(first.find((c) => c.id === a));
    expect(third.find((c) => c.id === a)?.title).toBe('A2');
    expect(third.find((c) => c.id === b)).toBe(first.find((c) => c.id === b));
  });
});
