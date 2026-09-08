import * as Y from 'yjs';
import { getDB } from '../db';
import { newId } from '../ids';
import { keyAfterAll } from '../order';
import { flushProjections, readBox, withBox } from '../store';
import { cardFromY } from '../codec';
import { BoxyError, type BoxId, type Card, type CardId, type LabelColor, type TabId } from '../types';
import { insertCardRaw, normaliseTags } from './cards';
import { assertManualTab } from './tabs';

/**
 * Bulk operations on a set of cards that live in one Box (the current tab or selection).
 * Each function is one Y transaction per Box, so session undo (Ctrl+Z) reverts the whole batch.
 * Cross-Box moves cannot be a single transaction (two documents); they return a receipt that
 * `undoMove` uses to bring the cards back.
 */

const cardsMap = (doc: Y.Doc) => doc.getMap('cards') as Y.Map<Y.Map<unknown>>;

export interface BulkPatch {
  pinned?: boolean;
  label?: LabelColor | null;
  addTags?: string[];
  removeTags?: string[];
}

export async function bulkUpdate(boxId: BoxId, ids: CardId[], patch: BulkPatch): Promise<number> {
  if (!ids.length) return 0;
  const add = normaliseTags(patch.addTags ?? []);
  const remove = new Set(normaliseTags(patch.removeTags ?? []).map((x) => x.toLowerCase()));
  return withBox(boxId, (doc) => {
    const cards = cardsMap(doc);
    let n = 0;
    for (const id of ids) {
      const cm = cards.get(id);
      if (!cm) continue;
      if (patch.pinned !== undefined) cm.set('pinned', patch.pinned);
      if (patch.label !== undefined) {
        if (patch.label === null) cm.delete('label');
        else cm.set('label', patch.label);
      }
      if (add.length || remove.size) {
        const currentY = cm.get('tags');
        const current = currentY instanceof Y.Array ? (currentY.toArray() as string[]) : [];
        const next = normaliseTags([...current.filter((x) => !remove.has(x.toLowerCase())), ...add]);
        if (next.join('\u0000') !== current.join('\u0000')) {
          const tags = new Y.Array<string>();
          tags.push(next);
          cm.set('tags', tags);
        }
      }
      cm.set('updatedAt', Date.now());
      n += 1;
    }
    return n;
  });
}

/** Moves cards to another tab of the same Box, appended in their current relative order. */
export async function bulkMoveToTab(boxId: BoxId, ids: CardId[], toTabId: TabId): Promise<number> {
  if (!ids.length) return 0;
  return withBox(boxId, (doc) => {
    assertManualTab(doc, toTabId);
    const cards = cardsMap(doc);
    const keys: string[] = [];
    cards.forEach((cm) => {
      if (cm.get('tabId') === toTabId) keys.push(String(cm.get('order') ?? ''));
    });
    const moving = ids
      .map((id) => cards.get(id))
      .filter((cm): cm is Y.Map<unknown> => Boolean(cm) && cm!.get('tabId') !== toTabId);
    moving.sort((a, b) => String(a.get('order')).localeCompare(String(b.get('order'))));
    let last = keyAfterAll(keys);
    for (const cm of moving) {
      cm.set('tabId', toTabId);
      cm.set('order', last);
      cm.set('updatedAt', Date.now());
      last = keyAfterAll([last]);
    }
    return moving.length;
  });
}

export interface MoveReceipt {
  fromBoxId: BoxId;
  toBoxId: BoxId;
  toTabId: TabId;
  /** Cards exactly as they were before the move (ids, tab, order) for undo. */
  cards: Card[];
}

/** Moves cards into a tab of another Box. Ids are kept; revisions follow the card. */
export async function moveCardsToBox(
  fromBoxId: BoxId,
  ids: CardId[],
  toBoxId: BoxId,
  toTabId: TabId,
): Promise<MoveReceipt> {
  if (fromBoxId === toBoxId) {
    const before = await withBox(fromBoxId, (doc) =>
      ids
        .map((id) => cardsMap(doc).get(id))
        .filter(Boolean)
        .map((cm) => cardFromY(fromBoxId, cm!)),
    );
    await bulkMoveToTab(fromBoxId, ids, toTabId);
    return { fromBoxId, toBoxId, toTabId, cards: before };
  }
  const targetOk = await withBox(
    toBoxId,
    (doc) => Boolean(doc.getMap('box').get('id')) && doc.getMap('tabs').has(toTabId),
  );
  if (!targetOk) throw new BoxyError('NotFound', `Tab ${toTabId} not found in box ${toBoxId}`);
  await withBox(toBoxId, (doc) => assertManualTab(doc, toTabId));
  const taken = await withBox(fromBoxId, (doc) => {
    const cards = cardsMap(doc);
    const out: Card[] = [];
    for (const id of ids) {
      const cm = cards.get(id);
      if (!cm) continue;
      out.push(cardFromY(fromBoxId, cm));
      cards.delete(id);
    }
    if (out.length) doc.getMap('box').set('updatedAt', Date.now());
    return out;
  });
  taken.sort((a, b) => a.order.localeCompare(b.order));
  const existing = await withBox(toBoxId, (doc) => {
    const keys: string[] = [];
    cardsMap(doc).forEach((cm) => {
      if (cm.get('tabId') === toTabId) keys.push(String(cm.get('order') ?? ''));
    });
    return keys;
  });
  let last = keyAfterAll(existing);
  for (const card of taken) {
    await insertCardRaw(toBoxId, {
      ...card,
      boxId: toBoxId,
      tabId: toTabId,
      order: last,
      quickSlot: undefined,
      updatedAt: Date.now(),
    });
    last = keyAfterAll([last]);
  }
  const db = getDB();
  if (taken.length)
    await db.revisions
      .where('cardId')
      .anyOf(taken.map((c) => c.id))
      .modify({ boxId: toBoxId });
  await flushProjections(fromBoxId);
  await flushProjections(toBoxId);
  return { fromBoxId, toBoxId, toTabId, cards: taken };
}

/** Reverts a cross-Box move: removes the cards from the target and re-inserts the originals. */
export async function undoMove(receipt: MoveReceipt): Promise<void> {
  if (receipt.fromBoxId === receipt.toBoxId) {
    await withBox(receipt.fromBoxId, (doc) => {
      const cards = cardsMap(doc);
      for (const c of receipt.cards) {
        const cm = cards.get(c.id);
        if (!cm) continue;
        cm.set('tabId', c.tabId);
        cm.set('order', c.order);
        cm.set('updatedAt', Date.now());
      }
    });
    return;
  }
  const ids = receipt.cards.map((c) => c.id);
  await withBox(receipt.toBoxId, (doc) => {
    const cards = cardsMap(doc);
    for (const id of ids) cards.delete(id);
  });
  const sourceTabs = await withBox(receipt.fromBoxId, (doc) => new Set([...doc.getMap('tabs').keys()]));
  for (const c of receipt.cards) {
    if (!sourceTabs.has(c.tabId)) throw new BoxyError('Conflict', 'The original tab no longer exists');
    await insertCardRaw(receipt.fromBoxId, c);
  }
  await getDB().revisions.where('cardId').anyOf(ids).modify({ boxId: receipt.fromBoxId });
  await flushProjections(receipt.toBoxId);
  await flushProjections(receipt.fromBoxId);
}

/**
 * Moves several cards to Trash as one entry each (so each can be restored alone) but in one doc transaction.
 * The Trash rows are committed before the cards leave the doc (see `removeCard`).
 */
export async function bulkTrash(boxId: BoxId, ids: CardId[]): Promise<string[]> {
  if (!ids.length) return [];
  const db = getDB();
  const now = Date.now();
  const removed = await readBox(boxId, (doc) => {
    const cards = cardsMap(doc);
    const out: Card[] = [];
    for (const id of ids) {
      const cm = cards.get(id);
      if (cm) out.push(cardFromY(boxId, cm));
    }
    return out;
  });
  if (!removed.length) return [];
  const trashIds: string[] = [];
  await db.transaction('rw', db.trash, async () => {
    for (const card of removed) {
      const id = newId();
      trashIds.push(id);
      await db.trash.put({
        id,
        entity: 'card',
        entityId: card.id,
        boxId,
        label: card.title || card.type,
        deletedAt: now,
        payload: card,
      });
    }
  });
  await withBox(boxId, (doc) => {
    const cards = cardsMap(doc);
    for (const card of removed) cards.delete(card.id);
    doc.getMap('box').set('updatedAt', now);
  });
  return trashIds;
}

/** Duplicates cards next to the originals (same tab). Returns new ids. */
export async function bulkDuplicate(boxId: BoxId, ids: CardId[], suffix: string): Promise<CardId[]> {
  if (!ids.length) return [];
  const created: CardId[] = [];
  await withBox(boxId, (doc) => {
    const cards = cardsMap(doc);
    const byTab = new Map<TabId, string[]>();
    cards.forEach((cm) => {
      const tab = String(cm.get('tabId'));
      byTab.set(tab, [...(byTab.get(tab) ?? []), String(cm.get('order') ?? '')]);
    });
    for (const id of ids) {
      const cm = cards.get(id);
      if (!cm) continue;
      const src = cardFromY(boxId, cm);
      const keys = byTab.get(src.tabId) ?? [];
      const order = keyAfterAll(keys);
      byTab.set(src.tabId, [...keys, order]);
      const now = Date.now();
      const newIdValue = newId(now);
      const copy: Card = {
        ...src,
        id: newIdValue,
        title: `${src.title} (${suffix})`,
        order,
        pinned: false,
        quickSlot: undefined,
        stats: { copyCount: 0, openCount: 0 },
        rev: 0,
        createdAt: now,
        updatedAt: now,
        vars: {},
      };
      created.push(newIdValue);
      // Reuse the raw inserter logic inline: build the Y.Map exactly like insertCardRaw does.
      const ycm = new Y.Map<unknown>();
      ycm.set('id', copy.id);
      ycm.set('tabId', copy.tabId);
      ycm.set('type', copy.type);
      ycm.set('title', copy.title);
      const body = cm.get('body');
      ycm.set('body', body instanceof Y.Map ? body.clone() : body);
      const tags = new Y.Array<string>();
      tags.push(copy.tags);
      ycm.set('tags', tags);
      if (copy.label) ycm.set('label', copy.label);
      ycm.set('pinned', false);
      ycm.set('order', order);
      ycm.set('vars', new Y.Map());
      const stats = new Y.Map<unknown>();
      stats.set('copyCount', 0);
      stats.set('openCount', 0);
      ycm.set('stats', stats);
      ycm.set('rev', 0);
      ycm.set('createdAt', now);
      ycm.set('updatedAt', now);
      cards.set(copy.id, ycm);
    }
  });
  await flushProjections(boxId);
  return created;
}
