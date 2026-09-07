import { describe, expect, it } from 'vitest';
import { getDB } from './db';
import { createBox } from './repo/boxes';
import { createTab } from './repo/tabs';
import { createCard, getCard, removeCard, restoreRevision, saveVersion, updateCard } from './repo/cards';
import {
  AUTO_GAP_MS,
  compactRevisions,
  KEEP_NEWEST,
  listRevisions,
  MAX_REVISIONS,
  revisionStats,
  snapshotRevision,
} from './repo/revisions';
import { emptyTrash, listTrash, purge, restore } from './repo/trash';
import { removeBox } from './repo/boxes';
import { buildExport, isBoxyFormat2 } from './export/json';
import { applyBoxyImport } from './import/json';
import { flushProjections } from './store';
import type { TextBody } from './types';

async function seed() {
  const boxId = await createBox({ name: 'Work', icon: 'briefcase', color: 'cyan' });
  const tabId = await createTab(boxId, { name: 'Email' });
  const cardId = await createCard(boxId, tabId, { title: 'Hello', body: { md: 'v1' } });
  return { boxId, tabId, cardId };
}

describe('version history', () => {
  it('stores the replaced content on the first edit and respects the one-per-minute rule', async () => {
    const { boxId, cardId } = await seed();
    await updateCard(boxId, cardId, { body: { md: 'v2' } });
    let revs = await listRevisions(cardId);
    expect(revs).toHaveLength(1);
    expect((revs[0]!.body as TextBody).md).toBe('v1');
    expect(revs[0]!.reason).toBe('auto');

    // A second edit right away is folded into the same minute: nothing new is stored.
    await updateCard(boxId, cardId, { body: { md: 'v3' } });
    revs = await listRevisions(cardId);
    expect(revs).toHaveLength(1);

    // Pin/tag changes never create revisions.
    await updateCard(boxId, cardId, { pinned: true, tags: ['x'] });
    expect(await listRevisions(cardId)).toHaveLength(1);

    // Title-only changes do.
    await getDB().revisions.update(revs[0]!.id, { at: Date.now() - AUTO_GAP_MS - 1 });
    await updateCard(boxId, cardId, { title: 'Hello again' });
    revs = await listRevisions(cardId);
    expect(revs).toHaveLength(2);
    expect(revs[0]!.title).toBe('Hello');
    expect((revs[0]!.body as TextBody).md).toBe('v3');
  });

  it('never stores a revision identical to the latest one', async () => {
    const { boxId, cardId } = await seed();
    const card = (await getCard(boxId, cardId))!;
    expect(await snapshotRevision(card, card.title, card.body, { reason: 'manual', force: true })).not.toBeNull();
    expect(await snapshotRevision(card, card.title, card.body, { reason: 'manual', force: true })).toBeNull();
    expect(await listRevisions(cardId)).toHaveLength(1);
  });

  it('"Save version" ignores the time gap and restore keeps history growing', async () => {
    const { boxId, cardId } = await seed();
    expect(await saveVersion(boxId, cardId)).toBe(true); // stores v1 (manual)
    await updateCard(boxId, cardId, { body: { md: 'v2' } }); // identical to latest (v1) so skipped
    expect(await listRevisions(cardId)).toHaveLength(1);
    expect(await saveVersion(boxId, cardId)).toBe(true); // stores v2 (manual)
    await updateCard(boxId, cardId, { body: { md: 'v3' } });
    const revs = await listRevisions(cardId);
    expect(revs.map((r) => (r.body as TextBody).md)).toEqual(['v2', 'v1']);

    const v1 = revs.find((r) => (r.body as TextBody).md === 'v1')!;
    await restoreRevision(boxId, cardId, v1.id);
    expect(((await getCard(boxId, cardId))!.body as TextBody).md).toBe('v1');
    const after = await listRevisions(cardId);
    expect(after).toHaveLength(3);
    expect(after[0]!.reason).toBe('restore');
    expect((after[0]!.body as TextBody).md).toBe('v3');
    // Restoring is reversible through history itself.
    await restoreRevision(boxId, cardId, after[0]!.id);
    expect(((await getCard(boxId, cardId))!.body as TextBody).md).toBe('v3');
  });

  it('compacts to the limit while keeping the newest ones and the oldest state', async () => {
    const { boxId, cardId } = await seed();
    const card = (await getCard(boxId, cardId))!;
    const base = Date.now() - 100 * AUTO_GAP_MS;
    for (let i = 1; i <= 30; i += 1)
      await snapshotRevision(
        card,
        card.title,
        { md: `v${i}` },
        { reason: 'auto', force: true, now: base + i * AUTO_GAP_MS },
      );
    const revs = await listRevisions(cardId);
    expect(revs.length).toBeLessThanOrEqual(MAX_REVISIONS);
    const mds = revs.map((r) => (r.body as TextBody).md);
    for (let i = 30; i > 30 - KEEP_NEWEST; i -= 1) expect(mds).toContain(`v${i}`);
    expect(mds).toContain('v1');
    expect(await compactRevisions(cardId)).toBe(0);
    const stats = await revisionStats();
    expect(stats.count).toBe(revs.length);
    expect(stats.bytes).toBeGreaterThan(0);
  });

  it('keeps history through Trash and drops it only when the entry is purged', async () => {
    const { boxId, cardId } = await seed();
    await updateCard(boxId, cardId, { body: { md: 'v2' } });
    await removeCard(boxId, cardId);
    expect(await listRevisions(cardId)).toHaveLength(1);
    const [item] = await listTrash();
    await restore(item!.id);
    expect(await listRevisions(cardId)).toHaveLength(1);

    await removeCard(boxId, cardId);
    const [again] = await listTrash();
    await purge(again!.id);
    expect(await listRevisions(cardId)).toHaveLength(0);
  });

  it('emptying the Trash removes revisions of cards inside removed tabs', async () => {
    const { boxId, tabId, cardId } = await seed();
    await updateCard(boxId, cardId, { body: { md: 'v2' } });
    const { removeTab } = await import('./repo/tabs');
    await removeTab(boxId, tabId);
    expect(await listRevisions(cardId)).toHaveLength(1);
    expect(await emptyTrash()).toBe(1);
    expect(await listRevisions(cardId)).toHaveLength(0);
  });

  it('travels with export format 2 and imports without duplicates', async () => {
    const { boxId, cardId } = await seed();
    await updateCard(boxId, cardId, { body: { md: 'v2' } });
    expect(await saveVersion(boxId, cardId)).toBe(true);
    await flushProjections();
    const exp = await buildExport('full');
    expect(exp.revisions).toHaveLength(2);
    expect(isBoxyFormat2(JSON.parse(JSON.stringify(exp)))).toBe(true);
    // Files without the key (written before history existed) still validate.
    const { revisions: _r, ...older } = exp;
    expect(isBoxyFormat2(JSON.parse(JSON.stringify({ ...older, _meta: { ...older._meta, sha256: undefined } })))).toBe(
      true,
    );

    await removeBox(boxId);
    const [item] = await listTrash();
    await purge(item!.id);
    expect(await listRevisions(cardId)).toHaveLength(0);

    await applyBoxyImport(JSON.parse(JSON.stringify(exp)), 'merge', 'test.json');
    const revs = await listRevisions(cardId);
    expect(revs.map((r) => (r.body as TextBody).md)).toEqual(['v2', 'v1']);
    expect(revs.every((r) => r.boxId === boxId)).toBe(true);
    await applyBoxyImport(JSON.parse(JSON.stringify(exp)), 'merge', 'test.json');
    expect(await listRevisions(cardId)).toHaveLength(2);
  });
});
