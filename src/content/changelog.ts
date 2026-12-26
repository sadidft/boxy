import raw from './changelog.json';

/**
 * What changed, for people: short, in both languages, newest first. The same file renders CHANGELOG.md
 * (`node scripts/changelog.mjs`), the "What's new" dialog and the one-time notice after an update. Entries
 * are keyed by a stable slug; the key of the newest entry a device has seen is stored in settings.
 */
export interface ChangelogEntry {
  key: string;
  /** Year and month, `YYYY-MM`; the build id on the About page is the precise stamp. */
  date: string;
  en: { title: string; items: string[] };
  id: { title: string; items: string[] };
}

export const changelog: readonly ChangelogEntry[] = raw as ChangelogEntry[];

export const latestChangelogKey = changelog[0]?.key ?? '';

/** Entries newer than `seenKey`, newest first; everything when the key is unknown. */
export function entriesSince(seenKey: string | undefined): ChangelogEntry[] {
  const idx = seenKey ? changelog.findIndex((e) => e.key === seenKey) : -1;
  return idx < 0 ? [...changelog] : changelog.slice(0, idx);
}

/** "September 2026" in the given locale. */
export function formatChangelogDate(date: string, locale: string): string {
  const [y, m] = date.split('-').map(Number);
  if (!y || !m) return date;
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(new Date(Date.UTC(y, m - 1, 15)));
}

/**
 * Whether to tell the user something changed. A device that has never recorded a key is new (or predates the
 * changelog) and only records the current key, without a notice.
 */
export function whatsNewDecision(
  seenKey: string | undefined,
  latestKey: string = latestChangelogKey,
  existingDevice = false,
): 'record' | 'announce' | 'nothing' {
  if (!latestKey) return 'nothing';
  // No record yet: a fresh device only records the current entry, but a device that already had data came
  // from a build older than the changelog itself, and that update deserves the notice.
  if (!seenKey) return existingDevice ? 'announce' : 'record';
  return seenKey === latestKey ? 'nothing' : 'announce';
}
