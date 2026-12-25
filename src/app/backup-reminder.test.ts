import { describe, expect, it } from 'vitest';
import { backupReminder, MIN_CARDS, REMIND_AFTER_MS, SNOOZE_MS } from './backup-reminder';

const DAY = 86_400_000;
const now = Date.parse('2026-09-04T10:00:00Z');

describe('backup reminder', () => {
  it('stays quiet for small data sets and for unknown install dates', () => {
    expect(backupReminder({ settings: { installedAt: now - 90 * DAY }, cardCount: MIN_CARDS - 1, now })).toEqual({
      remind: false,
    });
    expect(backupReminder({ settings: {}, cardCount: 100, now })).toEqual({ remind: false });
  });

  it('counts from the install date until the first export, then from the last export', () => {
    expect(backupReminder({ settings: { installedAt: now - REMIND_AFTER_MS + DAY }, cardCount: 50, now })).toEqual({
      remind: false,
    });
    expect(backupReminder({ settings: { installedAt: now - 45 * DAY }, cardCount: 50, now })).toEqual({
      remind: true,
      daysSince: 45,
      neverExported: true,
    });
    expect(
      backupReminder({ settings: { installedAt: now - 400 * DAY, lastExportAt: now - 3 * DAY }, cardCount: 50, now }),
    ).toEqual({ remind: false });
    expect(
      backupReminder({ settings: { installedAt: now - 400 * DAY, lastExportAt: now - 31 * DAY }, cardCount: 50, now }),
    ).toEqual({ remind: true, daysSince: 31, neverExported: false });
  });

  it('respects a snooze for a week', () => {
    const settings = { installedAt: now - 60 * DAY, backupReminderSnoozedAt: now - SNOOZE_MS + DAY };
    expect(backupReminder({ settings, cardCount: 50, now })).toEqual({ remind: false });
    expect(
      backupReminder({ settings: { ...settings, backupReminderSnoozedAt: now - SNOOZE_MS - 1 }, cardCount: 50, now })
        .remind,
    ).toBe(true);
  });
});
