import { describe, expect, it } from 'vitest';
import { draftFlusherCount, flushDrafts, registerDraftFlusher } from './drafts';

describe('draft flushers', () => {
  it('runs every registered flusher once and forgets it after cleanup', async () => {
    const calls: string[] = [];
    const off1 = registerDraftFlusher(() => {
      calls.push('a');
    });
    const off2 = registerDraftFlusher(async () => {
      await Promise.resolve();
      calls.push('b');
    });
    expect(draftFlusherCount()).toBe(2);
    await flushDrafts();
    expect(calls.sort()).toEqual(['a', 'b']);
    off1();
    off2();
    expect(draftFlusherCount()).toBe(0);
    await flushDrafts();
    expect(calls).toHaveLength(2);
  });

  it('keeps going when one flusher throws', async () => {
    let saved = false;
    const offBad = registerDraftFlusher(() => {
      throw new Error('boom');
    });
    const offGood = registerDraftFlusher(() => {
      saved = true;
    });
    await expect(flushDrafts()).resolves.toBeUndefined();
    expect(saved).toBe(true);
    offBad();
    offGood();
  });
});
