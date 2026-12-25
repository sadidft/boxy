import { describe, expect, it } from 'vitest';
import { getDB } from '../db';
import { flushProjections } from '../store';
import { createBox } from './boxes';
import { createCard, getCard } from './cards';
import { createTab, listTabs } from './tabs';
import { removeTagEverywhere, renameTag, rewriteTagInQuery, undoTagChange } from './tags';

async function seed() {
  const a = await createBox({ name: 'A', icon: 'box', color: 'mint' });
  const b = await createBox({ name: 'B', icon: 'box', color: 'mint' });
  const ta = await createTab(a, { name: 'Inbox' });
  const tb = await createTab(b, { name: 'Inbox' });
  const smart = await createTab(a, { name: 'Mail', kind: 'smart', smartQuery: '#Email is:pinned -#draft' });
  const c1 = await createCard(a, ta, { title: 'one', body: { md: '' }, tags: ['email', 'work'] });
  const c2 = await createCard(a, ta, { title: 'two', body: { md: '' }, tags: ['Email', 'mail'] });
  const c3 = await createCard(b, tb, { title: 'three', body: { md: '' }, tags: ['email'] });
  const c4 = await createCard(b, tb, { title: 'four', body: { md: '' }, tags: ['other'] });
  await flushProjections();
  return { a, b, smart, c1, c2, c3, c4 };
}

describe('tag maintenance', () => {
  it('renames a tag in every Box, case insensitively, and rewrites Smart Tab queries', async () => {
    const s = await seed();
    const change = await renameTag('email', 'correspondence');
    expect(change).toMatchObject({ cards: 3, boxes: 2, queries: 1 });
    expect((await getCard(s.a, s.c1))?.tags).toEqual(['correspondence', 'work']);
    expect((await getCard(s.a, s.c2))?.tags).toEqual(['correspondence', 'mail']);
    expect((await getCard(s.b, s.c3))?.tags).toEqual(['correspondence']);
    expect((await getCard(s.b, s.c4))?.tags).toEqual(['other']);
    const smart = (await listTabs(s.a)).find((t) => t.id === s.smart);
    expect(smart?.smartQuery).toBe('#correspondence is:pinned -#draft');
    // The index follows, so tag lists and searches see the new name at once.
    const rows = await getDB().cards_index.where('tags').equals('correspondence').toArray();
    expect(rows).toHaveLength(3);
    expect(await getDB().cards_index.where('tags').equals('email').count()).toBe(0);
  });

  it('merges when the new name already exists, without duplicates', async () => {
    const s = await seed();
    const change = await renameTag('mail', 'email');
    expect(change.cards).toBe(1);
    expect((await getCard(s.a, s.c2))?.tags).toEqual(['Email']);
  });

  it('removes a tag from Cards and queries', async () => {
    const s = await seed();
    const change = await removeTagEverywhere('email');
    expect(change).toMatchObject({ cards: 3, boxes: 2, queries: 1 });
    expect((await getCard(s.a, s.c1))?.tags).toEqual(['work']);
    expect((await getCard(s.b, s.c3))?.tags).toEqual([]);
    const smart = (await listTabs(s.a)).find((t) => t.id === s.smart);
    expect(smart?.smartQuery).toBe('is:pinned -#draft');
  });

  it('undo puts the exact previous tags and queries back, even after a merge', async () => {
    const s = await seed();
    const change = await renameTag('mail', 'email');
    expect((await getCard(s.a, s.c2))?.tags).toEqual(['Email']);
    await undoTagChange(change.receipt);
    expect((await getCard(s.a, s.c2))?.tags).toEqual(['Email', 'mail']);

    const removal = await removeTagEverywhere('email');
    await undoTagChange(removal.receipt);
    expect((await getCard(s.a, s.c1))?.tags).toEqual(['email', 'work']);
    expect((await getCard(s.b, s.c3))?.tags).toEqual(['email']);
    const smart = (await listTabs(s.a)).find((t) => t.id === s.smart);
    expect(smart?.smartQuery).toBe('#Email is:pinned -#draft');
    expect(await getDB().cards_index.where('tags').equals('email').count()).toBe(2);
  });

  it('rewrites only whole tag terms of a query', () => {
    expect(rewriteTagInQuery('#email #emails tag:email -tag:Email word', 'email', 'post')).toBe(
      '#post #emails tag:post -tag:post word',
    );
    expect(rewriteTagInQuery('#emails type:text', 'email', 'post')).toBeNull();
    expect(rewriteTagInQuery('a #x b', 'x', null)).toBe('a b');
    expect(rewriteTagInQuery('#c.d', 'c.d', 'e')).toBe('#e');
  });
});
