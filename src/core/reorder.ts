/**
 * Ordering rules shared by pointer and keyboard reordering of Cards, Tabs and Boxes.
 *
 * Lists are displayed pinned-first, so a drop is resolved inside the moved item's own group: the
 * neighbours used for the fractional key are the nearest items with the same `pinned` flag. The
 * returned `next` array is the order the store will produce, so the UI can show it right away.
 */
export interface Reorderable {
  id: string;
  pinned?: boolean;
}

export interface ReorderPlan<T extends Reorderable> {
  /** The item that moved. */
  activeId: string;
  /** The list as it will read once the store applied the move. */
  next: T[];
  /** Item the moved one goes right after, or null when it becomes first of its group. */
  afterId: string | null;
  /** Item the moved one goes right before, or null when it becomes last of its group. */
  beforeId: string | null;
}

export function arrayMove<T>(items: readonly T[], from: number, to: number): T[] {
  const out = items.slice();
  const [moved] = out.splice(from, 1);
  out.splice(to, 0, moved as T);
  return out;
}

/** Returns null when the drop changes nothing (same spot, unknown ids, or alone in its group). */
export function planReorder<T extends Reorderable>(
  items: readonly T[],
  activeId: string,
  overId: string,
): ReorderPlan<T> | null {
  const from = items.findIndex((i) => i.id === activeId);
  const to = items.findIndex((i) => i.id === overId);
  if (from < 0 || to < 0 || from === to) return null;
  const moved = items[from]!;
  const group = Boolean(moved.pinned);
  const dropped = arrayMove(items, from, to);

  let afterId: string | null = null;
  for (let i = to - 1; i >= 0; i--) {
    if (Boolean(dropped[i]!.pinned) === group) {
      afterId = dropped[i]!.id;
      break;
    }
  }
  let beforeId: string | null = null;
  for (let i = to + 1; i < dropped.length; i++) {
    if (Boolean(dropped[i]!.pinned) === group) {
      beforeId = dropped[i]!.id;
      break;
    }
  }
  if (afterId === null && beforeId === null) return null;

  // Already between those two neighbours: nothing to write.
  const afterIdx = afterId ? items.findIndex((i) => i.id === afterId) : -1;
  const beforeIdx = beforeId ? items.findIndex((i) => i.id === beforeId) : items.length;
  if (afterIdx < from && from < beforeIdx) return null;

  const without = items.filter((i) => i.id !== activeId);
  const at = afterId ? without.findIndex((i) => i.id === afterId) + 1 : without.findIndex((i) => i.id === beforeId);
  const next = without.slice();
  next.splice(at, 0, moved);
  return { activeId, next, afterId, beforeId };
}

/** Re-sorts `items` to follow `ids` (unknown items keep their relative order at the end). */
export function orderByIds<T extends { id: string }>(items: readonly T[], ids: readonly string[]): T[] {
  const rank = new Map(ids.map((id, i) => [id, i] as const));
  return items
    .map((item, i) => ({ item, key: rank.get(item.id) ?? ids.length + i }))
    .sort((a, b) => a.key - b.key)
    .map((x) => x.item);
}
