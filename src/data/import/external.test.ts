import { describe, expect, it } from 'vitest';
import { buildMarkdownBundle } from '../export/markdown';
import { cardsToCsv } from '../export/csv';
import { createBox, listBoxes } from '../repo/boxes';
import { createTab, listTabs } from '../repo/tabs';
import { createCard, getCard, listCards, updateCard } from '../repo/cards';
import type { TableBody, TextBody } from '../types';
import { applyExternalImport, cardFromMarkdown, planFromCsv, planFromMarkdown, stripCommonRoot } from './external';

const names = { box: 'Imported', tab: 'Notes' };

describe('planFromMarkdown', () => {
  it('maps folders to Boxes and Tabs, skips README and hidden files, and reads front matter', () => {
    const plan = planFromMarkdown(
      [
        { path: 'export/README.md', text: '# list' },
        { path: 'export/.obsidian/app.json', text: '{}' },
        {
          path: 'export/Work/Mail/Thanks.md',
          text: '---\ntitle: Thanks\nid: card_000001\ntags: [mail]\nlabel: amber\npinned: true\nupdated: 2026-02-01T00:00:00Z\n---\n\nThank you.\n',
        },
        {
          path: 'export/Work/Mail/Prices.md',
          text: '---\ntype: table\n---\n| Item | Price |\n| --- | --- |\n| Tea | 2 |\n',
        },
        { path: 'export/Loose.md', text: '# From the heading\n\nBody text' },
        { path: 'export/Empty.md', text: '   \n' },
      ],
      names,
    );
    expect(plan.kind).toBe('markdown');
    expect(plan.counts).toEqual({ boxes: 2, tabs: 2, cards: 3 });
    expect(plan.warnings).toEqual(['export/Empty.md']);
    const work = plan.boxes.find((b) => b.name === 'Work')!;
    expect(work.tabs[0]!.name).toBe('Mail');
    const thanks = work.tabs[0]!.cards.find((c) => c.title === 'Thanks')!;
    expect(thanks).toMatchObject({
      id: 'card_000001',
      tags: ['mail'],
      label: 'amber',
      pinned: true,
      updatedAt: Date.UTC(2026, 1, 1),
      md: 'Thank you.',
    });
    const prices = work.tabs[0]!.cards.find((c) => c.title === 'Prices')!;
    expect(prices.type).toBe('table');
    expect(prices.table).toEqual({ header: ['Item', 'Price'], rows: [['Tea', '2']] });
    const loose = plan.boxes.find((b) => b.name === 'Imported')!;
    expect(loose.tabs[0]!.name).toBe('Notes');
    expect(loose.tabs[0]!.cards[0]).toMatchObject({ title: 'From the heading', md: 'Body text' });
  });

  it('strips one wrapper folder but keeps a real Box folder', () => {
    expect(stripCommonRoot(['zip/A/T/x.md', 'zip/A/T/y.md'])).toEqual(['A/T/x.md', 'A/T/y.md']);
    expect(stripCommonRoot(['A/T/x.md', 'A/T/y.md'])).toEqual(['A/T/x.md', 'A/T/y.md']);
    expect(stripCommonRoot(['zip/A/T/x.md', 'zip/y.md'])).toEqual(['A/T/x.md', 'y.md']);
    expect(stripCommonRoot(['zip/A/x.md', 'zip/B/y.md'])).toEqual(['zip/A/x.md', 'zip/B/y.md']);
    expect(stripCommonRoot(['A/x.md', 'B/y.md'])).toEqual(['A/x.md', 'B/y.md']);
    expect(stripCommonRoot(['x.md'])).toEqual(['x.md']);
  });

  it('turns a plain note into a Card titled after its file name', () => {
    expect(cardFromMarkdown('Just text', 'My note')).toMatchObject({
      title: 'My note',
      type: 'text',
      md: 'Just text',
      tags: [],
      pinned: false,
    });
    expect(cardFromMarkdown('', 'x')).toBeNull();
    expect(cardFromMarkdown('---\ntitle: Kept\n---\n', 'x')).toMatchObject({ title: 'Kept', md: '' });
  });
});

describe('planFromCsv', () => {
  it('reads Boxy columns and foreign headers alike', () => {
    const plan = planFromCsv(
      'Name;Content;Keywords;Folder\nHello;"line 1\nline 2";a b;Work\n;;;\nNo folder;text;;\n',
      names,
    );
    expect(plan.counts).toEqual({ boxes: 2, tabs: 2, cards: 2 });
    expect(plan.boxes[0]).toMatchObject({
      name: 'Work',
      tabs: [{ name: 'Notes', cards: [{ title: 'Hello', md: 'line 1\nline 2', tags: ['a', 'b'] }] }],
    });
    expect(plan.boxes[1]!.name).toBe('Imported');
  });

  it('uses the first and last column when there is no header', () => {
    const plan = planFromCsv('Greeting,Hi there\nSign-off,Regards\n', names);
    expect(plan.boxes[0]!.tabs[0]!.cards.map((c) => [c.title, c.md])).toEqual([
      ['Greeting', 'Hi there'],
      ['Sign-off', 'Regards'],
    ]);
  });
});

describe('applyExternalImport', () => {
  it('creates Boxes, Tabs and Cards, then round-trips Boxy Markdown without duplicates', async () => {
    const plan = planFromMarkdown(
      [
        { path: 'Travel/Packing/List.md', text: '---\ntitle: List\ntags: [trip]\n---\nSocks' },
        {
          path: 'Travel/Packing/Prices.md',
          text: '---\ntype: table\n---\n| Item | Price |\n| --- | --- |\n| Tea | 2 |',
        },
      ],
      names,
    );
    const log = await applyExternalImport(plan, { source: 'travel.zip' });
    expect(log.kind).toBe('markdown');
    expect(log.counts).toMatchObject({ boxes: 1, tabs: 1, cards: 2, created: 2, updated: 0, unchanged: 0 });
    const box = (await listBoxes()).find((b) => b.name === 'Travel')!;
    const tabs = await listTabs(box.id);
    const packing = tabs.find((t) => t.name === 'Packing')!;
    const cards = await listCards(box.id, packing.id);
    expect(cards.map((c) => c.title).sort()).toEqual(['List', 'Prices']);
    const prices = cards.find((c) => c.title === 'Prices')!;
    expect(prices.type).toBe('table');
    expect((prices.body as TableBody).columns.map((c) => c.name)).toEqual(['Item', 'Price']);

    // Export what we have and import it again: nothing changes, nothing duplicates.
    const bundle = buildMarkdownBundle([box], tabs, await listCards(box.id));
    const again = await applyExternalImport(planFromMarkdown(bundle.files, names), { source: 'again.zip' });
    expect(again.counts).toMatchObject({ boxes: 0, tabs: 0, cards: 2, created: 0, updated: 0, unchanged: 2 });
    expect(await listCards(box.id)).toHaveLength(2);

    // A file newer than the Card updates it; an older one is left alone.
    const list = cards.find((c) => c.title === 'List')!;
    const newer = bundle.files
      .find((f) => f.path.endsWith('List.md'))!
      .text.replace(/updated: .*/, 'updated: 2999-01-01T00:00:00.000Z')
      .replace('Socks', 'Socks and hats');
    const older = newer.replace('2999-01-01', '2000-01-01');
    await applyExternalImport(planFromMarkdown([{ path: 'Travel/Packing/List.md', text: older }], names), {
      source: 'old',
    });
    expect(((await getCard(box.id, list.id))!.body as TextBody).md).toBe('Socks');
    const upd = await applyExternalImport(planFromMarkdown([{ path: 'Travel/Packing/List.md', text: newer }], names), {
      source: 'new',
    });
    expect(upd.counts).toMatchObject({ updated: 1 });
    expect(((await getCard(box.id, list.id))!.body as TextBody).md).toBe('Socks and hats');
    expect(await listCards(box.id)).toHaveLength(2);
  });

  it('imports CSV into a chosen Box, matching Tabs by name and never reusing a foreign id', async () => {
    const boxId = await createBox({ name: 'Inbox' });
    const tabId = await createTab(boxId, { name: 'Mail' });
    const otherBox = await createBox({ name: 'Other' });
    const otherTab = await createTab(otherBox, { name: 'T' });
    const taken = await createCard(otherBox, otherTab, { title: 'Taken', body: { md: 'x' } });
    await updateCard(otherBox, taken, { title: 'Taken' });
    const csv = cardsToCsv(
      [
        {
          id: 'zz',
          name: 'Ignored name',
          icon: 'box',
          color: 'mint',
          order: 'a0',
          archived: false,
          sync: 'local',
          cardCount: 0,
          tabCount: 0,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      [
        {
          id: 'tt',
          boxId: 'zz',
          name: 'mail',
          icon: 'folder',
          pinned: false,
          order: 'a0',
          kind: 'manual',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      [
        {
          id: taken,
          boxId: 'zz',
          tabId: 'tt',
          type: 'text',
          title: 'Copy',
          body: { md: 'copied' },
          tags: [],
          pinned: false,
          order: 'a0',
          vars: {},
          stats: { copyCount: 0, openCount: 0 },
          rev: 1,
          createdAt: 5,
          updatedAt: 6,
        },
        {
          id: 'fresh_000001',
          boxId: 'zz',
          tabId: 'tt',
          type: 'text',
          title: 'Fresh',
          body: { md: 'new' },
          tags: ['x'],
          label: 'pink',
          pinned: true,
          order: 'a1',
          vars: {},
          stats: { copyCount: 0, openCount: 0 },
          rev: 1,
          createdAt: 5,
          updatedAt: 6,
        },
      ],
    );
    const log = await applyExternalImport(planFromCsv(csv, names), { source: 'cards.csv', boxId });
    expect(log.kind).toBe('csv');
    expect(log.counts).toMatchObject({ boxes: 0, tabs: 0, created: 2 });
    expect((await listTabs(boxId)).map((t) => t.name)).toEqual(['Mail']);
    const cards = await listCards(boxId, tabId);
    expect(cards.map((c) => c.title).sort()).toEqual(['Copy', 'Fresh']);
    expect(cards.find((c) => c.title === 'Copy')!.id).not.toBe(taken);
    expect(cards.find((c) => c.title === 'Fresh')).toMatchObject({
      id: 'fresh_000001',
      tags: ['x'],
      label: 'pink',
      pinned: true,
    });
    expect((await getCard(otherBox, taken))!.title).toBe('Taken');
  });
});
