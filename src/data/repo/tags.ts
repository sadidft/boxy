import * as Y from 'yjs';
import { getDB } from '../db';
import { flushProjections, withBox } from '../store';
import type { BoxId, CardId } from '../types';
import { normaliseTags } from './cards';

/**
 * Tag maintenance across every Box. Tags live on each Card, so a rename touches each affected Box document in
 * one transaction (session undo inside that Box reverts it) and then the projections. Matching is case
 * insensitive, like the rest of the tag handling; the replacement keeps the spelling the user typed.
 */

export interface TagChange {
  cards: number;
  boxes: number;
  /** Smart Tab queries that mentioned the tag and were rewritten. */
  queries: number;
  /** What each touched Card and query looked like before, so the change can be put back exactly. */
  receipt: TagReceipt;
}

export interface TagReceipt {
  cards: { boxId: BoxId; cardId: CardId; tags: string[] }[];
  queries: { boxId: BoxId; tabId: string; query: string }[];
}

const cardsMap = (doc: Y.Doc) => doc.getMap('cards') as Y.Map<Y.Map<unknown>>;
const tabsMap = (doc: Y.Doc) => doc.getMap('tabs') as Y.Map<Y.Map<unknown>>;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Rewrites `#tag`, `-#tag`, `tag:tag` and `-tag:tag` terms of a query; returns null when nothing matched. */
export function rewriteTagInQuery(query: string, from: string, to: string | null): string | null {
  const re = new RegExp(`(^|\\s)(-?)(#|tag:)${escapeRegExp(from)}(?=\\s|$)`, 'gi');
  if (!re.test(query)) return null;
  re.lastIndex = 0;
  const next = query
    .replace(re, (_m, lead: string, neg: string, prefix: string) =>
      to === null ? lead : `${lead}${neg}${prefix}${to}`,
    )
    .replace(/\s{2,}/g, ' ')
    .trim();
  return next;
}

/** Cards carrying the tag, grouped by Box, from the index (multi-entry `tags`). */
async function affectedCards(tag: string): Promise<Map<BoxId, CardId[]>> {
  const rows = await getDB().cards_index.toArray();
  const key = tag.toLowerCase();
  const byBox = new Map<BoxId, CardId[]>();
  for (const r of rows) {
    if (!r.tags.some((t) => t.toLowerCase() === key)) continue;
    const list = byBox.get(r.boxId) ?? [];
    list.push(r.id);
    byBox.set(r.boxId, list);
  }
  return byBox;
}

async function applyToBoxes(tag: string, to: string | null): Promise<TagChange> {
  const key = tag.toLowerCase();
  const byBox = await affectedCards(tag);
  const boxIds = new Set<BoxId>(byBox.keys());
  // Smart Tabs may mention a tag that no Card carries any more; check every Box for queries.
  for (const b of await getDB().boxes.toArray()) boxIds.add(b.id);
  const change: TagChange = { cards: 0, boxes: 0, queries: 0, receipt: { cards: [], queries: [] } };
  for (const boxId of boxIds) {
    const ids = byBox.get(boxId) ?? [];
    const touched = await withBox(boxId, (doc) => {
      let cards = 0;
      let queries = 0;
      const cm = cardsMap(doc);
      for (const id of ids) {
        const card = cm.get(id);
        if (!card) continue;
        const currentY = card.get('tags');
        const current = currentY instanceof Y.Array ? (currentY.toArray() as string[]) : [];
        const replaced = current.flatMap((t) => (t.toLowerCase() === key ? (to === null ? [] : [to]) : [t]));
        const next = normaliseTags(replaced);
        if (next.join('\u0000') === current.join('\u0000')) continue;
        change.receipt.cards.push({ boxId, cardId: id, tags: current });
        setTags(card, next);
        cards += 1;
      }
      tabsMap(doc).forEach((tab, tabId) => {
        if (tab.get('kind') !== 'smart') return;
        const q = String(tab.get('smartQuery') ?? '');
        const next = rewriteTagInQuery(q, tag, to);
        if (next === null || next === q) return;
        change.receipt.queries.push({ boxId, tabId, query: q });
        tab.set('smartQuery', next);
        tab.set('updatedAt', Date.now());
        queries += 1;
      });
      return { cards, queries };
    });
    if (touched.cards || touched.queries) {
      change.cards += touched.cards;
      change.queries += touched.queries;
      change.boxes += 1;
    }
  }
  await flushProjections();
  return change;
}

function setTags(card: Y.Map<unknown>, tags: string[]): void {
  const arr = new Y.Array<string>();
  arr.push(tags);
  card.set('tags', arr);
  card.set('updatedAt', Date.now());
}

/** Puts every Card and query of a receipt back to how it was; Cards deleted since are skipped. */
export async function undoTagChange(receipt: TagReceipt): Promise<void> {
  const boxIds = new Set<BoxId>([...receipt.cards.map((c) => c.boxId), ...receipt.queries.map((q) => q.boxId)]);
  for (const boxId of boxIds) {
    await withBox(boxId, (doc) => {
      const cm = cardsMap(doc);
      for (const c of receipt.cards) {
        if (c.boxId !== boxId) continue;
        const card = cm.get(c.cardId);
        if (card) setTags(card, c.tags);
      }
      const tm = tabsMap(doc);
      for (const q of receipt.queries) {
        if (q.boxId !== boxId) continue;
        const tab = tm.get(q.tabId);
        if (tab) {
          tab.set('smartQuery', q.query);
          tab.set('updatedAt', Date.now());
        }
      }
    });
  }
  await flushProjections();
}

/** Renames a tag everywhere; renaming onto an existing tag merges them. */
export async function renameTag(from: string, to: string): Promise<TagChange> {
  const [target] = normaliseTags([to]);
  if (!target) throw new Error('Tag name is empty');
  if (target === from) return { cards: 0, boxes: 0, queries: 0, receipt: { cards: [], queries: [] } };
  return applyToBoxes(from, target);
}

/** Removes a tag from every Card and from Smart Tab queries. */
export async function removeTagEverywhere(tag: string): Promise<TagChange> {
  return applyToBoxes(tag, null);
}
