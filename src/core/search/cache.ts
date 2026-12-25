import type MiniSearch from 'minisearch';
import type { CardIndex } from '@/data/types';
import { buildIndex, toSearchDoc, type SearchDoc } from './index';

/**
 * One search index for the whole session, kept in step with the Dexie card index by diffing rows instead of
 * rebuilding. Rebuilding costs about 130 ms for 2,000 Cards and 480 ms for 10,000 on a laptop (three to four
 * times that on a phone) and used to happen on every palette opening; the diff is a pass over the rows with a
 * string compare each, and only Cards whose signature changed are re-indexed.
 */

let index: MiniSearch<SearchDoc> | null = null;
let signatures = new Map<string, string>();

/** Everything the index stores or searches; a change in any of it must change the signature. */
function signature(r: CardIndex): string {
  return `${r.updatedAt}|${r.tabId}|${r.type}|${r.title}|${r.tags.join(',')}|${r.preview.length}`;
}

export function syncIndex(rows: readonly CardIndex[]): MiniSearch<SearchDoc> {
  if (!index) {
    index = buildIndex(rows);
    signatures = new Map(rows.map((r) => [r.id, signature(r)]));
    return index;
  }
  const seen = new Set<string>();
  for (const r of rows) {
    seen.add(r.id);
    const sig = signature(r);
    const previous = signatures.get(r.id);
    if (previous === sig) continue;
    if (previous === undefined) index.add(toSearchDoc(r));
    else index.replace(toSearchDoc(r));
    signatures.set(r.id, sig);
  }
  if (seen.size !== signatures.size) {
    for (const id of [...signatures.keys()]) {
      if (seen.has(id)) continue;
      index.discard(id);
      signatures.delete(id);
    }
  }
  return index;
}

/** Drops the shared index (tests, and after a full import or reset). */
export function resetSearchCache(): void {
  index = null;
  signatures = new Map();
}

/** How many Cards the shared index currently holds; for tests and diagnostics. */
export function searchCacheSize(): number {
  return signatures.size;
}
