import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { markChangelogSeen } from '@/app/whats-new';
import { useUI } from '@/app/ui-store';
import { changelog, formatChangelogDate } from '@/content/changelog';
import { Dialog } from '@/components/ui/primitives';

/** The changelog, newest first, in the interface language. Opening it records the newest entry as seen. */
export function WhatsNewDialog() {
  const { t, i18n } = useTranslation();
  const open = useUI((s) => s.whatsNewOpen);
  const setOpen = useUI((s) => s.setWhatsNewOpen);
  const lang = i18n.language.startsWith('id') ? 'id' : 'en';
  useEffect(() => {
    if (open) void markChangelogSeen();
  }, [open]);
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title={t('changelog.title')}
      description={t('changelog.desc')}
      width="md"
    >
      <ol className="space-y-5" aria-label={t('changelog.title')}>
        {changelog.map((entry) => (
          <li key={entry.key}>
            <div className="text-[0.8em] font-semibold tracking-wider text-dim uppercase">
              {formatChangelogDate(entry.date, i18n.language)}
            </div>
            <h3 className="mt-0.5 font-semibold">{entry[lang].title}</h3>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[0.95em] text-muted">
              {entry[lang].items.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </Dialog>
  );
}
