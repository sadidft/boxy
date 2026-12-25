import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@/app/ui-store';
import { useBoxes } from '@/hooks/data';
import { listTabs } from '@/data/repo/tabs';
import { moveCardsToBox, undoMove, type MoveReceipt } from '@/data/repo/bulk';
import type { BoxMeta, CardId, Tab } from '@/data/types';
import { BoxAvatar } from '@/components/shell/Rail';
import { Icon } from '@/components/ui/Icon';
import { Dialog, Spinner } from '@/components/ui/primitives';

export interface MoveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fromBoxId: string;
  /** Tab the Cards are in now; shown as current and not offered. */
  fromTabId?: string;
  cardIds: CardId[];
  onMoved?: (receipt: MoveReceipt) => void;
}

interface Target {
  box: BoxMeta;
  tab: Tab;
}

/**
 * One picker for every "move" entry point (Card menu, bulk bar, palette): every manual Tab of every open Box,
 * this Box first, with a filter. The move reports and offers Undo like the other bulk actions.
 */
export function MoveDialog({ open, onOpenChange, fromBoxId, fromTabId, cardIds, onMoved }: MoveDialogProps) {
  const { t } = useTranslation();
  const boxes = useBoxes();
  const [tabsByBox, setTabsByBox] = useState<Record<string, Tab[]> | null>(null);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !boxes) return;
    let cancelled = false;
    setFilter('');
    void Promise.all(
      boxes.map(async (b) => [b.id, (await listTabs(b.id)).filter((x) => x.kind !== 'smart')] as const),
    ).then((pairs) => {
      if (!cancelled) setTabsByBox(Object.fromEntries(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [open, boxes]);

  const targets = useMemo<Target[]>(() => {
    if (!boxes || !tabsByBox) return [];
    const ordered = [...boxes].sort((a, b) => (a.id === fromBoxId ? -1 : b.id === fromBoxId ? 1 : 0));
    const q = filter.trim().toLocaleLowerCase();
    const out: Target[] = [];
    for (const box of ordered) {
      for (const tab of tabsByBox[box.id] ?? []) {
        if (tab.id === fromTabId) continue;
        if (q && !`${box.name} ${tab.name}`.toLocaleLowerCase().includes(q)) continue;
        out.push({ box, tab });
      }
    }
    return out;
  }, [boxes, tabsByBox, filter, fromBoxId, fromTabId]);

  const move = async (target: Target) => {
    if (busy || cardIds.length === 0) return;
    setBusy(true);
    try {
      const receipt = await moveCardsToBox(fromBoxId, cardIds, target.box.id, target.tab.id);
      onOpenChange(false);
      const label = target.box.id === fromBoxId ? target.tab.name : `${target.box.name} / ${target.tab.name}`;
      toast(t('bulk.moved', { count: receipt.cards.length, target: label }), {
        kind: 'success',
        action: {
          label: t('common.undo'),
          onClick: () =>
            void undoMove(receipt).catch((e: unknown) =>
              toast(e instanceof Error ? e.message : t('errors.generic'), { kind: 'error' }),
            ),
        },
      });
      onMoved?.(receipt);
    } catch (e) {
      toast(e instanceof Error ? e.message : t('errors.generic'), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  let lastBoxId = '';
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('move.title', { count: cardIds.length })}
      description={t('move.desc')}
      width="sm"
    >
      <input
        className="input mb-3 w-full"
        type="search"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder={t('move.filter')}
        aria-label={t('move.filter')}
        autoFocus
      />
      {!tabsByBox ? (
        <div className="flex items-center gap-2 text-muted">
          <Spinner /> {t('common.loading')}
        </div>
      ) : targets.length === 0 ? (
        <p className="text-[0.95em] text-muted">{filter ? t('move.noMatch') : t('move.noTargets')}</p>
      ) : (
        <ul className="flex flex-col gap-1" aria-label={t('move.targets')}>
          {targets.map((target) => {
            const heading = target.box.id !== lastBoxId;
            lastBoxId = target.box.id;
            return (
              <li key={target.tab.id}>
                {heading ? (
                  <div className="mt-2 mb-1 flex items-center gap-2 text-[0.8em] font-semibold tracking-wider text-dim uppercase first:mt-0">
                    <BoxAvatar box={target.box} size={18} />
                    <span className="truncate">{target.box.name}</span>
                    {target.box.id === fromBoxId ? (
                      <span className="font-normal normal-case tracking-normal">({t('move.thisBox')})</span>
                    ) : null}
                  </div>
                ) : null}
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-control border border-line px-3 py-2 text-left hover:border-accent focus-visible:border-accent"
                  disabled={busy}
                  aria-label={`${target.box.name} / ${target.tab.name}`}
                  onClick={() => void move(target)}
                >
                  <Icon name={target.tab.icon} size={14} className="text-muted" />
                  <span className="flex-1 truncate">{target.tab.name}</span>
                  <Icon name="arrow-right" size={14} className="text-dim" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
