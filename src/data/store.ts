import * as Y from 'yjs';
import { getDB } from './db';
import { LOCAL_ORIGIN, onDocClosed, openDoc, releaseDoc, peekDoc, whenWritten, type OpenDoc } from './ydoc';
import { boxMetaFromY, cardFromY, indexFromCard } from './codec';
import type { BoxId, BoxMeta, Card, CardId, CardIndex } from './types';

/**
 * Keeps Dexie projections (`boxes`, `cards_index`) in sync with each open Y.Doc.
 * Observers are attached once per open doc. Changes are projected incrementally (only touched
 * cards are re-indexed) and debounced per box; `projectBox` performs a full rebuild.
 * The same observers keep a cache of decoded Cards (`cachedCard`), so readers of a large box do not
 * decode thousands of unchanged Y.Maps after every edit and unchanged Cards keep their identity.
 */
interface Tracker {
  off: () => void;
  dirty: Set<CardId>;
  metaDirty: boolean;
  full: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  inflight: Promise<void> | null;
  /** Decoded Cards by id, dropped when the Card changes in the doc. */
  cards: Map<CardId, Card>;
}

const trackers = new Map<BoxId, Tracker>();
const FLUSH_MS = 50;

/**
 * Stamp of the doc state the projections were last written from, kept in `settings` under
 * `projection.<boxId>` in the same transaction as the rows. It covers inserts and deletes (Yjs snapshot
 * = state vector + delete set), so an equal stamp on the next open means the index cannot have drifted
 * and the full rebuild (seconds for a box with thousands of Cards) is skipped. Bump the version whenever
 * the shape of `CardIndex` or `BoxMeta` rows changes, so existing indexes are rebuilt once.
 */
const STAMP_VERSION = 1;
/** `settings` key of the projection stamp of a box; delete it together with the box. */
export const projectionStampKey = (boxId: BoxId) => `projection.${boxId}`;
const stampKey = projectionStampKey;

function stampOf(doc: Y.Doc): string {
  const bytes = Y.encodeSnapshot(Y.snapshot(doc));
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    a = Math.imul(a ^ bytes[i]!, 0x01000193) >>> 0;
    b = Math.imul(b + bytes[i]!, 0x9e3779b1) >>> 0;
  }
  return `${STAMP_VERSION}:${bytes.length}:${a.toString(16)}${b.toString(16)}`;
}

/** Decoded Card for a Y.Map of an open box; cached until the Card changes. */
export function cachedCard(boxId: BoxId, cm: Y.Map<unknown>): Card {
  const tracker = trackers.get(boxId);
  const id = String(cm.get('id'));
  const hit = tracker?.cards.get(id);
  if (hit) return hit;
  const card = cardFromY(boxId, cm);
  tracker?.cards.set(id, card);
  return card;
}

onDocClosed((boxId) => {
  const t = trackers.get(boxId);
  if (!t) return;
  t.off();
  if (t.timer) clearTimeout(t.timer);
  trackers.delete(boxId);
});

function metaOf(doc: Y.Doc, cardCount: number): BoxMeta {
  return { ...boxMetaFromY(doc), cardCount, tabCount: doc.getMap('tabs').size };
}

/** Full rebuild of the projections of one box. */
export async function projectBox(boxId: BoxId): Promise<void> {
  const entry = peekDoc(boxId);
  if (!entry) return;
  const tracker = trackers.get(boxId);
  if (tracker) {
    tracker.dirty.clear();
    tracker.metaDirty = false;
    tracker.full = false;
    if (tracker.timer) {
      clearTimeout(tracker.timer);
      tracker.timer = null;
    }
  }
  const db = getDB();
  const doc = entry.doc;
  const cardsY = doc.getMap('cards') as Y.Map<Y.Map<unknown>>;
  const rows: CardIndex[] = [];
  cardsY.forEach((cm) => rows.push(indexFromCard(cachedCard(boxId, cm))));
  const meta = metaOf(doc, rows.length);
  const stamp = stampOf(doc);
  await db.transaction('rw', db.boxes, db.cards_index, db.settings, async () => {
    const existing = await db.cards_index.where('boxId').equals(boxId).primaryKeys();
    const keep = new Set(rows.map((r) => r.id));
    const stale = existing.filter((id) => !keep.has(id));
    if (stale.length) await db.cards_index.bulkDelete(stale);
    if (rows.length) await db.cards_index.bulkPut(rows);
    if (meta.name || meta.createdAt) await db.boxes.put(meta);
    await db.settings.put({ key: stampKey(boxId), value: stamp, updatedAt: Date.now() });
  });
}

/** Full rebuild unless the stored stamp shows the projections already match the doc. */
async function healProjection(boxId: BoxId): Promise<void> {
  const entry = peekDoc(boxId);
  const tracker = trackers.get(boxId);
  if (!entry || !tracker) return;
  const db = getDB();
  const doc = entry.doc;
  const stamp = stampOf(doc);
  const [row, count] = await Promise.all([
    db.settings.get(stampKey(boxId)),
    db.cards_index.where('boxId').equals(boxId).count(),
  ]);
  if (row?.value === stamp && count === doc.getMap('cards').size && !tracker.dirty.size && !tracker.metaDirty) {
    tracker.full = false;
    return;
  }
  await projectBox(boxId);
}

async function projectDirty(boxId: BoxId): Promise<void> {
  const entry = peekDoc(boxId);
  const tracker = trackers.get(boxId);
  if (!entry || !tracker) return;
  if (tracker.full) {
    await projectBox(boxId);
    return;
  }
  const ids = [...tracker.dirty];
  tracker.dirty.clear();
  tracker.metaDirty = false;
  const db = getDB();
  const doc = entry.doc;
  const cardsY = doc.getMap('cards') as Y.Map<Y.Map<unknown>>;
  const puts: CardIndex[] = [];
  const dels: CardId[] = [];
  for (const id of ids) {
    const cm = cardsY.get(id);
    if (cm) puts.push(indexFromCard(cachedCard(boxId, cm)));
    else dels.push(id);
  }
  const meta = metaOf(doc, cardsY.size);
  const stamp = stampOf(doc);
  try {
    await db.transaction('rw', db.boxes, db.cards_index, db.settings, async () => {
      if (dels.length) await db.cards_index.bulkDelete(dels);
      if (puts.length) await db.cards_index.bulkPut(puts);
      if (meta.name || meta.createdAt) await db.boxes.put(meta);
      await db.settings.put({ key: stampKey(boxId), value: stamp, updatedAt: Date.now() });
    });
  } catch (err) {
    // The touched ids are lost with the failed write; the next projection rebuilds everything.
    tracker.full = true;
    throw err;
  }
}

function schedule(boxId: BoxId): void {
  const tracker = trackers.get(boxId);
  if (!tracker) return;
  if (tracker.timer) clearTimeout(tracker.timer);
  tracker.timer = setTimeout(() => {
    tracker.timer = null;
    tracker.inflight = projectDirty(boxId).finally(() => {
      tracker.inflight = null;
    });
  }, FLUSH_MS);
}

/**
 * Flushes pending projections and waits until every doc update issued so far is committed to IndexedDB
 * (used before backups, exports and page hide, and by `withBox` so a write is durable when it resolves).
 */
export async function flushProjections(boxId?: BoxId): Promise<void> {
  const ids = boxId ? [boxId] : [...trackers.keys()];
  await Promise.all(
    ids.map(async (id) => {
      const t = trackers.get(id);
      if (t) {
        if (t.timer) {
          clearTimeout(t.timer);
          t.timer = null;
        }
        if (t.inflight) await t.inflight;
        if (t.full || t.metaDirty || t.dirty.size) await projectDirty(id);
      }
      await whenWritten(id);
    }),
  );
}

function attach(boxId: BoxId, entry: OpenDoc): Tracker {
  const doc = entry.doc;
  const cardsY = doc.getMap('cards') as Y.Map<Y.Map<unknown>>;
  const tabsY = doc.getMap('tabs');
  const boxY = doc.getMap('box');
  const tracker: Tracker = {
    off: () => undefined,
    dirty: new Set(),
    metaDirty: false,
    full: true,
    timer: null,
    inflight: null,
    cards: new Map(),
  };

  const touch = (id: CardId) => {
    tracker.dirty.add(id);
    tracker.cards.delete(id);
  };
  const onCards = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
    for (const ev of events) {
      if (ev.target === cardsY) {
        ev.changes.keys.forEach((_change, key) => touch(key));
      } else {
        const id = ev.path[0];
        if (typeof id === 'string') touch(id);
      }
    }
    schedule(boxId);
  };
  const onMeta = () => {
    tracker.metaDirty = true;
    schedule(boxId);
  };
  cardsY.observeDeep(onCards);
  tabsY.observe(onMeta);
  boxY.observe(onMeta);
  tracker.off = () => {
    cardsY.unobserveDeep(onCards);
    tabsY.unobserve(onMeta);
    boxY.unobserve(onMeta);
  };
  trackers.set(boxId, tracker);
  return tracker;
}

export async function acquireBox(boxId: BoxId): Promise<OpenDoc> {
  const entry = openDoc(boxId);
  await entry.whenLoaded;
  if (!trackers.has(boxId) && peekDoc(boxId) === entry) {
    const tracker = attach(boxId, entry);
    // First open in this session: heal the index from any drift. Readers of the doc do not wait for it;
    // writers do, through `flushProjections`.
    tracker.inflight = healProjection(boxId).finally(() => {
      tracker.inflight = null;
    });
  }
  return entry;
}

export function releaseBox(boxId: BoxId): void {
  releaseDoc(boxId);
}

/**
 * Runs `fn` inside a local transaction on the box doc and returns its result.
 * Projections are flushed and the update is committed to IndexedDB before returning, so Dexie reads
 * right after a write are consistent and a reload right after the promise resolves cannot lose it.
 */
export async function withBox<T>(boxId: BoxId, fn: (doc: Y.Doc, entry: OpenDoc) => T): Promise<T> {
  const entry = await acquireBox(boxId);
  try {
    let result!: T;
    entry.doc.transact(() => {
      result = fn(entry.doc, entry);
    }, LOCAL_ORIGIN);
    await flushProjections(boxId);
    return result;
  } finally {
    releaseBox(boxId);
  }
}

/** Reads from a box doc without transacting. */
export async function readBox<T>(boxId: BoxId, fn: (doc: Y.Doc) => T): Promise<T> {
  const entry = await acquireBox(boxId);
  try {
    return fn(entry.doc);
  } finally {
    releaseBox(boxId);
  }
}

/** Subscribe to any change of a box doc (used by React hooks). Returns an unsubscribe function. */
export function subscribeBox(boxId: BoxId, cb: () => void): () => void {
  let active = true;
  let held: OpenDoc | null = null;
  const handler = () => cb();
  void acquireBox(boxId).then((e) => {
    if (!active) {
      releaseBox(boxId);
      return;
    }
    held = e;
    e.doc.on('update', handler);
    cb();
  });
  return () => {
    active = false;
    if (held) {
      held.doc.off('update', handler);
      releaseBox(boxId);
    }
  };
}

export function detachAllForTests(): void {
  for (const [id, t] of trackers) {
    t.off();
    if (t.timer) clearTimeout(t.timer);
    trackers.delete(id);
  }
}
