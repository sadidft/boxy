import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createBox } from './repo/boxes';
import { createTab, updateTab } from './repo/tabs';
import { createCard, removeCard } from './repo/cards';
import { bulkTrash } from './repo/bulk';
import { listTrash } from './repo/trash';
import { closeAllDocs, docName, peekDoc, pendingWrites } from './ydoc';
import { getDB } from './db';

/**
 * Reads the box doc straight from IndexedDB, the way a fresh page load would, bypassing the open doc.
 * Every persisted update is applied to an empty doc.
 */
async function loadFromDisk(boxId: string): Promise<Y.Doc> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(docName(boxId));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const updates = await new Promise<Uint8Array[]>((resolve, reject) => {
    const req = db.transaction('updates', 'readonly').objectStore('updates').getAll();
    req.onsuccess = () => resolve(req.result as Uint8Array[]);
    req.onerror = () => reject(req.error);
  });
  db.close();
  const doc = new Y.Doc();
  for (const u of updates) Y.applyUpdate(doc, u);
  return doc;
}

describe('write durability', () => {
  it('a resolved repository write is already on disk (no pending IndexedDB transaction)', async () => {
    const boxId = await createBox({ name: 'Durable', icon: 'box', color: 'mint' });
    const tabId = await createTab(boxId, { name: 'Inbox' });
    await createCard(boxId, tabId, { title: 'First', body: { md: 'one' } });
    await updateTab(boxId, tabId, { name: 'Renamed' });
    expect(pendingWrites()).toBe(0);

    // Simulate an unload right after the promise resolved: drop the in-memory doc, read the store back.
    closeAllDocs();
    const disk = await loadFromDisk(boxId);
    const tabs = disk.getMap('tabs') as Y.Map<Y.Map<unknown>>;
    expect(tabs.get(tabId)?.get('name')).toBe('Renamed');
    const cards = disk.getMap('cards') as Y.Map<Y.Map<unknown>>;
    expect([...cards.values()].map((c) => c.get('title'))).toEqual(['First']);
  });

  it('moving a card to Trash writes the Trash row before the card leaves the doc', async () => {
    const boxId = await createBox({ name: 'Durable', icon: 'box', color: 'mint' });
    const tabId = await createTab(boxId, { name: 'Inbox' });
    const a = await createCard(boxId, tabId, { title: 'A', body: { md: '' } });
    const b = await createCard(boxId, tabId, { title: 'B', body: { md: '' } });
    const c = await createCard(boxId, tabId, { title: 'C', body: { md: '' } });

    // Watch the order across the two databases: the Trash rows must exist by the time the doc changes.
    const db = getDB();
    let trashRowsWhenDocChanged = -1;
    const onUpdate = () => {
      void db.trash.count().then((n) => {
        trashRowsWhenDocChanged = n;
      });
    };
    await removeCard(boxId, a);
    expect(await db.trash.count()).toBe(1);

    const entry = peekDoc(boxId)!;
    entry.doc.on('update', onUpdate);
    await bulkTrash(boxId, [b, c]);
    entry.doc.off('update', onUpdate);
    await new Promise((r) => setTimeout(r, 0));
    expect(trashRowsWhenDocChanged).toBe(3);
    expect((await listTrash()).map((t) => t.label).sort()).toEqual(['A', 'B', 'C']);

    closeAllDocs();
    const disk = await loadFromDisk(boxId);
    expect((disk.getMap('cards') as Y.Map<unknown>).size).toBe(0);
  });
});
