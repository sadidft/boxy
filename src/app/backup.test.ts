import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { useSettings } from '@/app/settings-store';
import { useUI } from '@/app/ui-store';
import { createBox } from '@/data/repo/boxes';
import { createCard } from '@/data/repo/cards';
import { createTab } from '@/data/repo/tabs';
import { flushProjections } from '@/data/store';
import { emergencyExport, exportAll, maybeRemindBackup } from './backup';

const DAY = 86_400_000;

function stubDownload() {
  const files: string[] = [];
  // jsdom has no object URLs; the download helper only needs them to exist.
  URL.createObjectURL = () => 'blob:test';
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    files.push(this.download);
  });
  return files;
}

async function seed(cards: number) {
  const boxId = await createBox({ name: 'Seed', icon: 'box', color: 'mint' });
  const tabId = await createTab(boxId, { name: 'Inbox' });
  for (let i = 0; i < cards; i++) await createCard(boxId, tabId, { title: `Card ${i}`, body: { md: 'x' } });
  await flushProjections();
}

beforeEach(async () => {
  initI18n('en');
  await useSettings.getState().load();
  useUI.setState({ toasts: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('backup reminder flow', () => {
  it('records the install date first, then reminds after 30 days when the data never left the device', async () => {
    await seed(12);
    const oldBox = await createBox({ name: 'Old', icon: 'box', color: 'mint', createdAt: Date.now() - 10 * DAY });
    expect(oldBox).toBeTruthy();
    await maybeRemindBackup();
    const installedAt = useSettings.getState().settings.installedAt ?? 0;
    // Existing data counts from the oldest Box, so the clock does not restart on the first run of this build.
    expect(Date.now() - installedAt).toBeGreaterThanOrEqual(10 * DAY);
    expect(useUI.getState().toasts).toHaveLength(0);

    await useSettings.getState().update({ installedAt: Date.now() - 40 * DAY });
    await maybeRemindBackup();
    const [toast] = useUI.getState().toasts;
    expect(toast?.message).toMatch(/40 days on this device and no backup file yet/);
    expect(toast?.timeout).toBe(0);

    // Closing the toast snoozes it for a week; the next check stays quiet.
    toast?.onDismiss?.();
    await vi.waitFor(() => expect(useSettings.getState().settings.backupReminderSnoozedAt).toBeTypeOf('number'));
    useUI.setState({ toasts: [] });
    await maybeRemindBackup();
    expect(useUI.getState().toasts).toHaveLength(0);
  });

  it('counts a full export as a backup and resets the clock', async () => {
    const files = stubDownload();
    await seed(12);
    await useSettings.getState().update({ installedAt: Date.now() - 400 * DAY });
    const name = await exportAll();
    expect(files).toEqual([name]);
    expect(useSettings.getState().settings.lastExportAt).toBeTypeOf('number');
    useUI.setState({ toasts: [] });
    await maybeRemindBackup();
    expect(useUI.getState().toasts).toHaveLength(0);
  });

  it('emergency export downloads a full export file with a distinct name', async () => {
    const files = stubDownload();
    await seed(1);
    const name = await emergencyExport();
    expect(name).toMatch(/-emergency\.json$/);
    expect(files).toEqual([name]);
  });
});
