import type { Settings } from '@/data/types';

/**
 * When to remind about a backup that leaves the device. Local snapshots do not count: they live in the same
 * browser profile as the data. Pure, so the rule is testable; `maybeRemindBackup` in backup.ts applies it.
 */

export const REMIND_AFTER_MS = 30 * 86_400_000;
export const SNOOZE_MS = 7 * 86_400_000;
/** Below this many Cards a reminder would be nagging about nothing. */
export const MIN_CARDS = 10;

export interface ReminderInput {
  settings: Pick<Settings, 'installedAt' | 'lastExportAt' | 'backupReminderSnoozedAt'>;
  cardCount: number;
  now: number;
}

export type ReminderDecision = { remind: false } | { remind: true; daysSince: number; neverExported: boolean };

export function backupReminder({ settings, cardCount, now }: ReminderInput): ReminderDecision {
  if (cardCount < MIN_CARDS) return { remind: false };
  const since = settings.lastExportAt ?? settings.installedAt;
  if (!since) return { remind: false };
  if (now - since < REMIND_AFTER_MS) return { remind: false };
  if (settings.backupReminderSnoozedAt && now - settings.backupReminderSnoozedAt < SNOOZE_MS) return { remind: false };
  return {
    remind: true,
    daysSince: Math.floor((now - since) / 86_400_000),
    neverExported: settings.lastExportAt === undefined,
  };
}
