import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from '@tanstack/react-router';
import { useBoxes } from '@/hooks/data';
import { Button, EmptyState } from '@/components/ui/primitives';
import { BoxDialog } from '@/components/dialogs/BoxDialog';
import { PageHeader } from '@/components/shell/PageHeader';
import { BoxAvatar } from '@/components/shell/Rail';

/** Shown only when every Box is archived or gone after onboarding. */
export function HomePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const boxes = useBoxes(true);
  const [open, setOpen] = useState(false);
  const archived = boxes?.filter((b) => b.archived) ?? [];
  return (
    <div className="flex h-full flex-col">
      <PageHeader icon="box" title={t('shell.boxes')} back={false} />
      <div className="flex flex-1 flex-col items-center justify-center gap-6 p-6">
        <EmptyState icon="box" title={boxes?.length ? t('shell.chooseBox') : t('shell.noBoxes')} body={boxes?.length ? undefined : t('onboarding.localFirst')} action={<Button variant="primary" icon="plus" onClick={() => setOpen(true)}>{t('shell.createFirstBox')}</Button>} />
        {archived.length > 0 ? (
          <section className="w-full max-w-sm" aria-label={t('shell.archivedBoxes')}>
            <h2 className="mb-2 text-[0.8em] font-semibold tracking-wide text-dim uppercase">{t('shell.archivedBoxes')}</h2>
            <ul className="flex flex-col gap-1">
              {archived.map((box) => (
                <li key={box.id}>
                  <Link to="/b/$boxId" params={{ boxId: box.id }} className="flex items-center gap-3 rounded-control px-2 py-1.5 hover:bg-surface2">
                    <BoxAvatar box={box} size={28} />
                    <span className="min-w-0 flex-1 truncate">{box.name}</span>
                    <span className="text-[0.85em] text-dim">{t('common.cards', { count: box.cardCount })}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
      <BoxDialog open={open} onOpenChange={setOpen} onCreated={(id) => void navigate({ to: '/b/$boxId', params: { boxId: id } })} />
    </div>
  );
}
