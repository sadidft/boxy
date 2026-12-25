import MiniSearch, { type SearchResult } from 'minisearch';
import type { CardIndex } from '@/data/types';
import { fromIndex, matches, parseQuery, sortItems } from '@/core/query';

/**
 * Lightweight global search over the Dexie card index (title, preview, tags).
 * Runs on the main thread. Callers keep one index per session through `syncIndex` (cache.ts), which
 * re-indexes only the Cards that changed; `buildIndex` is the cold start.
 */
export interface SearchDoc {
  id: string;
  boxId: string;
  tabId: string;
  type: CardIndex['type'];
  title: string;
  preview: string;
  tags: string;
}

export function toSearchDoc(r: CardIndex): SearchDoc {
  return {
    id: r.id,
    boxId: r.boxId,
    tabId: r.tabId,
    type: r.type,
    title: r.title,
    preview: r.preview.slice(0, 20_000),
    tags: r.tags.join(' '),
  };
}

export function buildIndex(rows: readonly CardIndex[]): MiniSearch<SearchDoc> {
  const ms = new MiniSearch<SearchDoc>({
    fields: ['title', 'preview', 'tags'],
    storeFields: ['id', 'boxId', 'tabId', 'type', 'title'],
    searchOptions: { boost: { title: 3, tags: 2 }, fuzzy: 0.2, prefix: true, combineWith: 'AND' },
  });
  ms.addAll(rows.map(toSearchDoc));
  return ms;
}

export interface SearchHit {
  row: CardIndex;
  score: number;
}

/**
 * Global search: MiniSearch ranks the words (fuzzy, prefix), the structured part of the query
 * (tags, type, flags, labels, windows, negations, sort, limit) is applied by the shared query engine.
 */
export function searchIndex(
  ms: MiniSearch<SearchDoc> | null,
  rows: CardIndex[],
  boxNames: Map<string, string>,
  raw: string,
  limit = 50,
  now = Date.now(),
): SearchHit[] {
  const q = parseQuery(raw);
  // The index holds live Cards only; `in:trash` is answered by searchTrash (trash.ts) on the Search page.
  if (q.trash) return [];
  const text = q.words.join(' ');
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ranked = Boolean(text && ms);
  let candidates: SearchHit[];
  if (ranked) {
    const res: SearchResult[] = ms!.search(text);
    candidates = res.map((r) => ({ row: byId.get(String(r.id))!, score: r.score })).filter((h) => Boolean(h.row));
  } else {
    candidates = rows.map((r) => ({
      row: r,
      score: (r.lastCopiedAt ?? 0) / 1e12 + r.copyCount / 1e3 + (r.pinned ? 1 : 0),
    }));
    candidates.sort((a, b) => b.score - a.score);
  }
  const ctx = { now, boxName: (id: string) => boxNames.get(id) ?? '', scope: 'global' as const };
  let hits = candidates.filter(({ row }) => matches(fromIndex(row), q, ctx, { skipWords: ranked }));
  if (q.sort) hits = sortItems(hits, q.sort, (h) => fromIndex(h.row));
  return hits.slice(0, q.limit ? Math.min(q.limit, limit) : limit);
}
