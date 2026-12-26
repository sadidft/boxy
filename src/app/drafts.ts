/**
 * Edits that live outside the data layer for a moment (the Card editor saves 500 ms after the last keystroke)
 * register a flusher here. Anything that reloads the page on purpose, such as applying an update, awaits
 * `flushDrafts()` first, so a title typed a moment before the click is on disk before the page goes. The `pagehide`
 * flush stays as the last resort for a tab the user closes, but Firefox does not always let an IndexedDB write started
 * in `pagehide` finish, which is why a planned reload must not rely on it.
 */
type Flusher = () => Promise<void> | void;

const flushers = new Set<Flusher>();

/** Registers a flusher; returns the function that removes it again (use as an effect cleanup). */
export function registerDraftFlusher(fn: Flusher): () => void {
  flushers.add(fn);
  return () => {
    flushers.delete(fn);
  };
}

/** Runs every registered flusher; a flusher that throws does not stop the others. */
export async function flushDrafts(): Promise<void> {
  await Promise.all(
    [...flushers].map(async (fn) => {
      try {
        await fn();
      } catch {
        // The reload goes ahead; the editor keeps its own error state.
      }
    }),
  );
}

/** How many flushers are registered (tests). */
export function draftFlusherCount(): number {
  return flushers.size;
}
