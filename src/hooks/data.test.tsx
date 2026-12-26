import { describe, expect, it } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { createBox } from '@/data/repo/boxes';
import { createTab, listTabs } from '@/data/repo/tabs';
import { createCard, updateCard } from '@/data/repo/cards';
import { useAllTags, useTabCounts } from './data';

describe('index backed hooks', () => {
  it('useAllTags counts from the tags index and follows edits', async () => {
    const boxId = await createBox({ name: 'Tags', icon: 'box', color: 'mint' });
    const tabId = await createTab(boxId, { name: 'Inbox' });
    const a = await createCard(boxId, tabId, { title: 'A', body: { md: '' }, tags: ['mail', 'work'] });
    await createCard(boxId, tabId, { title: 'B', body: { md: '' }, tags: ['mail'] });
    await createCard(boxId, tabId, { title: 'C', body: { md: '' }, tags: [] });

    const { result } = renderHook(() => useAllTags());
    await waitFor(() =>
      expect(result.current).toEqual([
        { tag: 'mail', count: 2 },
        { tag: 'work', count: 1 },
      ]),
    );

    await updateCard(boxId, a, { tags: ['work', 'home'] });
    await waitFor(() =>
      expect(result.current).toEqual([
        { tag: 'home', count: 1 },
        { tag: 'mail', count: 1 },
        { tag: 'work', count: 1 },
      ]),
    );

    const off = renderHook(() => useAllTags(false));
    await waitFor(() => expect(off.result.current).toEqual([]));
  });

  it('useTabCounts counts manual Tabs through the index and leaves Smart Tabs out', async () => {
    const boxId = await createBox({ name: 'Counts', icon: 'box', color: 'mint' });
    const inbox = await createTab(boxId, { name: 'Inbox' });
    const later = await createTab(boxId, { name: 'Later' });
    const smart = await createTab(boxId, { name: 'Pinned', kind: 'smart', smartQuery: 'is:pinned' });
    await createCard(boxId, inbox, { title: 'A', body: { md: '' } });
    await createCard(boxId, inbox, { title: 'B', body: { md: '' } });
    const tabs = await listTabs(boxId);

    const { result } = renderHook(() => useTabCounts(boxId, tabs));
    await waitFor(() => expect(result.current?.get(inbox)).toBe(2));
    expect(result.current?.get(later)).toBe(0);
    expect(result.current?.has(smart)).toBe(false);

    await createCard(boxId, later, { title: 'C', body: { md: '' } });
    await waitFor(() => expect(result.current?.get(later)).toBe(1));
  });
});
