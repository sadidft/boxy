import type { Card, TrashItem } from '@/data/types';
import { fromCard, matches, parseQuery, sortItems, type Query } from '@/core/query';

/**
 * `in:trash` on the Search page: the same query language evaluated against the Card snapshots in the Trash.
 * Trashed Cards are not in the MiniSearch index (they are not live), so words are matched by the query engine
 * on title, body and tags. Boxes and Tabs in the Trash carry their Cards inside their payload and are not
 * searched: restoring them is a Trash page action.
 */
export interface TrashHit {
  item: TrashItem;
  card: Card;
}

export function trashedCards(items: readonly TrashItem[]): TrashHit[] {
  const out: TrashHit[] = [];
  for (const item of items) {
    if (item.entity !== 'card') continue;
    const card = item.payload as Card | undefined;
    if (!card || typeof card !== 'object' || !('id' in card)) continue;
    out.push({ item, card });
  }
  return out;
}

/** Most recently deleted first unless the query says otherwise; `limit:` is honoured. */
export function searchTrash(
  items: readonly TrashItem[],
  boxNames: Map<string, string>,
  raw: string | Query,
  limit = 200,
  now = Date.now(),
): TrashHit[] {
  const q = typeof raw === 'string' ? parseQuery(raw) : raw;
  const ctx = { now, boxName: (id: string) => boxNames.get(id) ?? '', scope: 'global' as const };
  let hits = trashedCards(items).filter((h) => matches(fromCard(h.card), q, ctx));
  hits = q.sort
    ? sortItems(hits, q.sort, (h) => fromCard(h.card))
    : hits.sort((a, b) => b.item.deletedAt - a.item.deletedAt);
  return hits.slice(0, q.limit ? Math.min(q.limit, limit) : limit);
}
