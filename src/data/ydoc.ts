import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';
import type { BoxId } from './types';

/**
 * One Y.Doc per box. Layout:
 *   doc.getMap('box')    box meta
 *   doc.getMap('tabs')   Map<tabId, Y.Map>
 *   doc.getMap('cards')  Map<cardId, Y.Map>  (body.md is Y.Text)
 *   doc.getArray('activity')  reserved for Boxy Nearby
 *
 * Docs are reference counted. When the last reference is released the doc lingers for a short
 * while (so quick successive operations do not reload from IndexedDB and undo history survives),
 * then it is destroyed.
 */
export interface OpenDoc {
  boxId: BoxId;
  doc: Y.Doc;
  undo: Y.UndoManager;
  persistence: IndexeddbPersistence | null;
  whenLoaded: Promise<void>;
  refs: number;
  lingerTimer: ReturnType<typeof setTimeout> | null;
  /** Doc updates handed to y-indexeddb whose transaction has not completed yet. */
  pending: number;
  /** Resolvers waiting for `pending` to reach zero. */
  waiters: Array<() => void>;
}

export const LOCAL_ORIGIN = { by: 'local' } as const;
export const LINGER_MS = 30_000;

const open = new Map<BoxId, OpenDoc>();
const closeListeners = new Set<(boxId: BoxId, doc: Y.Doc) => void>();
const pendingListeners = new Set<(pending: number) => void>();
const persist = typeof indexedDB !== 'undefined';
let pendingTotal = 0;

export const docName = (boxId: BoxId) => `boxy-ydoc-${boxId}`;

export function openDoc(boxId: BoxId): OpenDoc {
  const existing = open.get(boxId);
  if (existing) {
    existing.refs += 1;
    if (existing.lingerTimer) {
      clearTimeout(existing.lingerTimer);
      existing.lingerTimer = null;
    }
    return existing;
  }
  const doc = new Y.Doc({ guid: boxId, gc: true });
  const scope = [doc.getMap('box'), doc.getMap('tabs'), doc.getMap('cards')];
  const undo = new Y.UndoManager(scope, { trackedOrigins: new Set([LOCAL_ORIGIN]), captureTimeout: 400 });
  const persistence = persist ? new IndexeddbPersistence(docName(boxId), doc) : null;
  const whenLoaded = persistence ? persistence.whenSynced.then(() => undefined) : Promise.resolve();
  const entry: OpenDoc = {
    boxId,
    doc,
    undo,
    persistence,
    whenLoaded,
    refs: 1,
    lingerTimer: null,
    pending: 0,
    waiters: [],
  };
  if (persistence) trackWrites(entry, persistence);
  open.set(boxId, entry);
  return entry;
}

/**
 * Follows each doc update into IndexedDB. y-indexeddb appends every update in its own fire-and-forget
 * transaction; a page that navigates or reloads right after a write can unload before that transaction
 * commits, and the write is lost. This listener runs after y-indexeddb's (both observe `update`, in
 * registration order) and opens a readwrite transaction on the same store. IndexedDB starts overlapping
 * readwrite transactions in creation order, so when this empty one completes the update before it is
 * committed. `whenWritten` and the storage indicator are built on the resulting count.
 */
function trackWrites(entry: OpenDoc, persistence: IndexeddbPersistence): void {
  const notify = () => {
    for (const cb of pendingListeners) cb(pendingTotal);
  };
  const done = () => {
    entry.pending -= 1;
    pendingTotal -= 1;
    if (entry.pending === 0) {
      const waiters = entry.waiters;
      entry.waiters = [];
      for (const resolve of waiters) resolve();
    }
    notify();
  };
  entry.doc.on('update', (_update: Uint8Array, origin: unknown) => {
    // Updates that came out of IndexedDB are not written back. Before the store is open y-indexeddb
    // writes nothing per update either; the first sync stores the whole state instead.
    const db = persistence.db;
    if (origin === persistence || !db) return;
    entry.pending += 1;
    pendingTotal += 1;
    notify();
    let settled = false;
    const once = () => {
      if (settled) return;
      settled = true;
      done();
    };
    try {
      const tx = db.transaction(['updates'], 'readwrite');
      tx.oncomplete = tx.onabort = tx.onerror = once;
    } catch {
      // The connection is closing (doc destroyed); the update cannot be waited for.
      once();
    }
  });
}

/** Resolves once every update of the box doc issued so far is committed to IndexedDB. */
export function whenWritten(boxId: BoxId): Promise<void> {
  const entry = open.get(boxId);
  if (!entry || entry.pending === 0) return Promise.resolve();
  return new Promise<void>((resolve) => entry.waiters.push(resolve));
}

/** Number of doc updates, over all open boxes, not yet committed to IndexedDB. */
export function pendingWrites(): number {
  return pendingTotal;
}

/** Fires whenever `pendingWrites()` changes. Returns an unsubscribe function. */
export function onPendingWrites(cb: (pending: number) => void): () => void {
  pendingListeners.add(cb);
  return () => pendingListeners.delete(cb);
}

export function releaseDoc(boxId: BoxId): void {
  const entry = open.get(boxId);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  if (entry.refs > 0) return;
  if (entry.lingerTimer) clearTimeout(entry.lingerTimer);
  entry.lingerTimer = setTimeout(() => closeNow(boxId), LINGER_MS);
}

function closeNow(boxId: BoxId): void {
  const entry = open.get(boxId);
  if (!entry) return;
  if (entry.lingerTimer) clearTimeout(entry.lingerTimer);
  open.delete(boxId);
  for (const cb of closeListeners) cb(boxId, entry.doc);
  entry.undo.destroy();
  entry.persistence?.destroy();
  entry.doc.destroy();
}

export function peekDoc(boxId: BoxId): OpenDoc | undefined {
  return open.get(boxId);
}

export function onDocClosed(cb: (boxId: BoxId, doc: Y.Doc) => void): () => void {
  closeListeners.add(cb);
  return () => closeListeners.delete(cb);
}

/** Removes the persisted doc entirely (used when a box is moved to Trash; a snapshot is stored there first). */
export async function destroyDocStorage(boxId: BoxId): Promise<void> {
  const entry = open.get(boxId);
  if (entry) {
    if (entry.lingerTimer) clearTimeout(entry.lingerTimer);
    open.delete(boxId);
    for (const cb of closeListeners) cb(boxId, entry.doc);
    entry.undo.destroy();
    if (entry.persistence) await entry.persistence.clearData();
    entry.persistence?.destroy();
    entry.doc.destroy();
  } else if (persist) {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(docName(boxId));
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  }
}

/** Closes every open doc immediately (tests, storage reset). */
export function closeAllDocs(): void {
  for (const id of [...open.keys()]) closeNow(id);
}

export function snapshotDoc(doc: Y.Doc): Uint8Array {
  return Y.encodeStateAsUpdate(doc);
}

export function applySnapshot(doc: Y.Doc, update: Uint8Array): void {
  Y.applyUpdate(doc, update, { by: 'restore' });
}

export { Y };
