import i18n from '@/i18n';
import { toast } from '@/app/ui-store';
import { useSettings } from '@/app/settings-store';
import { iosStorageAtRisk } from '@/app/platform';
import { getDB } from '@/data/db';
import { router } from '@/router';

/**
 * One notice per device for iPhone and iPad users who run Boxy in a browser tab: WebKit removes the data of
 * a site not opened for seven days unless it sits on the Home Screen. Settings > Storage repeats the advice
 * for as long as it applies. Devices with nothing to lose yet are left alone.
 */
export async function maybeWarnIosStorage(): Promise<void> {
  if (!iosStorageAtRisk()) return;
  const store = useSettings.getState();
  if (store.settings.iosNoticeAt) return;
  if ((await getDB().cards_index.count()) === 0) return;
  await store.update({ iosNoticeAt: Date.now() });
  toast(i18n.t('storage.iosToast'), {
    kind: 'info',
    timeout: 0,
    action: {
      label: i18n.t('storage.iosAction'),
      onClick: () => void router.navigate({ to: '/settings/$section', params: { section: 'storage' } }),
    },
  });
}
