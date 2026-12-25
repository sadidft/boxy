import i18n from '@/i18n';
import { toast, useUI } from '@/app/ui-store';
import { useSettings } from '@/app/settings-store';
import { latestChangelogKey, whatsNewDecision } from '@/content/changelog';

/**
 * After an update, one notice with a way to read what changed; it is shown once per entry and the full list
 * stays under Settings > About. New devices only record the current entry.
 */
export async function maybeAnnounceWhatsNew(): Promise<void> {
  const decision = whatsNewDecision(useSettings.getState().settings.seenChangelog, latestChangelogKey);
  if (decision === 'nothing') return;
  if (decision === 'announce') {
    toast(i18n.t('pwa.updated'), {
      kind: 'info',
      timeout: 12_000,
      action: { label: i18n.t('pwa.seeWhatsNew'), onClick: () => useUI.getState().setWhatsNewOpen(true) },
    });
  }
  await markChangelogSeen();
}

export async function markChangelogSeen(): Promise<void> {
  const store = useSettings.getState();
  if (store.settings.seenChangelog === latestChangelogKey) return;
  await store.update({ seenChangelog: latestChangelogKey });
}
