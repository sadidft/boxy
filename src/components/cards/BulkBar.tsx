import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from '@tanstack/react-router';
import type { BoxMeta, Card, CardId, LabelColor, Tab } from '@/data/types';
import { labelColors } from '@/styles/tokens';
import { useBoxes } from '@/hooks/data';
import { listTabs } from '@/data/repo/tabs';
import { bulkDuplicate, bulkMoveToTab, bulkTrash, bulkUpdate, moveCardsToBox, undoMove } from '@/data/repo/bulk';
import { restore } from '@/data/repo/trash';
import { undo } from '@/data/repo/undo';
import { exportCards } from '@/app/backup';
import { toast, useUI } from '@/app/ui-store';
import { Icon } from '@/components/ui/Icon';
import { Button, Dialog, Field, IconButton, Menu, type MenuItemSpec } from '@/components/ui/primitives';
import { BoxAvatar } from '@/components/shell/Rail';

export interface BulkBarProps {
  box: BoxMeta;
  tabs: Tab[];
  cards: Card[];
  ids: CardId[];
  onSelectAll: () => void;
  onClear: () => void;
}

/** Toolbar shown above the grid while cards are checked. Every action reports and offers Undo. */
export function BulkBar({ box, tabs, cards, ids, onSelectAll, onClear }: BulkBarProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const boxes = useBoxes();
  const [tagDialog, setTagDialog] = useState<'add' | 'remove' | null>(null);
  const [tagValue, setTagValue] = useState('');
  const [boxPick, setBoxPick] = useState<{ box: BoxMeta; tabs: Tab[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const clearSelection = useUI((s) => s.clearSelection);
  const selected = cards.filter((c) => ids.includes(c.id));
  const allPinned = selected.length > 0 && selected.every((c) => c.pinned);
  const n = ids.length;

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof Error ? e.message : t('errors.generic'), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const withUndo = (message: string) =>
    toast(message, { kind: 'success', action: { label: t('common.undo'), onClick: () => void undo(box.id) } });

  const pin = () =>
    run(async () => {
      await bulkUpdate(box.id, ids, { pinned: !allPinned });
      withUndo(t(allPinned ? 'bulk.unpinned' : 'bulk.pinned', { count: n }));
    });
  const label = (value: LabelColor | null) =>
    run(async () => {
      await bulkUpdate(box.id, ids, { label: value });
      withUndo(t('bulk.labelled', { count: n }));
    });
  const tags = () =>
    run(async () => {
      const list = tagValue.split(/[,\s]+/).filter(Boolean);
      if (!list.length) return;
      await bulkUpdate(box.id, ids, tagDialog === 'add' ? { addTags: list } : { removeTags: list });
      setTagDialog(null);
      setTagValue('');
      withUndo(t(tagDialog === 'add' ? 'bulk.tagsAdded' : 'bulk.tagsRemoved', { count: n }));
    });
  const moveTab = (tab: Tab) =>
    run(async () => {
      const moved = await bulkMoveToTab(box.id, ids, tab.id);
      clearSelection();
      withUndo(t('bulk.moved', { count: moved, target: tab.name }));
    });
  const moveBox = (target: BoxMeta, tab: Tab) =>
    run(async () => {
      const receipt = await moveCardsToBox(box.id, ids, target.id, tab.id);
      setBoxPick(null);
      clearSelection();
      toast(t('bulk.moved', { count: receipt.cards.length, target: `${target.name} / ${tab.name}` }), {
        kind: 'success',
        action: {
          label: t('common.undo'),
          onClick: () =>
            void undoMove(receipt).catch((e: unknown) =>
              toast(e instanceof Error ? e.message : t('errors.generic'), { kind: 'error' }),
            ),
        },
      });
    });
  const duplicate = () =>
    run(async () => {
      const created = await bulkDuplicate(box.id, ids, t('cards.duplicateSuffix'));
      clearSelection();
      withUndo(t('bulk.duplicated', { count: created.length }));
    });
  const trash = () =>
    run(async () => {
      const trashIds = await bulkTrash(box.id, ids);
      clearSelection();
      toast(t('bulk.trashed', { count: trashIds.length }), {
        kind: 'success',
        action: {
          label: t('common.undo'),
          onClick: () => {
            void (async () => {
              for (const id of trashIds) await restore(id);
            })();
          },
        },
      });
    });
  const exportSel = () =>
    run(async () => {
      await exportCards(box, selected);
    });

  const labelMenu: MenuItemSpec[] = [
    { id: 'none', label: t('cards.noLabel'), onSelect: () => void label(null) },
    ...labelColors.map((c) => ({
      id: c,
      label: t(`cards.labels.${c}`),
      icon: 'circle',
      onSelect: () => void label(c),
    })),
  ];
  const moveMenu: MenuItemSpec[] = [
    ...tabs.map((x) => ({ id: `tab-${x.id}`, label: x.name, icon: x.icon, onSelect: () => void moveTab(x) })),
    ...(boxes ?? [])
      .filter((b) => b.id !== box.id)
      .map((b) => ({
        id: `box-${b.id}`,
        label: `${t('bulk.toBox')}: ${b.name}`,
        icon: b.icon || 'box',
        separatorBefore: b.id === (boxes ?? []).find((x) => x.id !== box.id)?.id,
        onSelect: () => {
          void listTabs(b.id).then((all) => {
            const bt = all.filter((x) => x.kind !== 'smart');
            if (bt.length === 0) toast(t('bulk.noTabs', { box: b.name }), { kind: 'error' });
            else setBoxPick({ box: b, tabs: bt });
          });
        },
      })),
  ];

  return (
    <div
      role="toolbar"
      aria-label={t('bulk.title', { count: n })}
      aria-busy={busy || undefined}
      className="flex flex-wrap items-center gap-1 border-b border-accent/40 bg-accent-soft/40 px-3 py-1.5 text-[0.9em] fade-in"
    >
      <IconButton icon="x" label={t('bulk.clear')} onClick={onClear} />
      <span className="font-semibold text-text">{t('bulk.title', { count: n })}</span>
      <button type="button" className="ml-2 text-accent hover:underline" onClick={onSelectAll}>
        {t('bulk.selectAll', { count: cards.length })}
      </button>
      <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
      <Button size="sm" icon={allPinned ? 'pin-off' : 'pin'} onClick={() => void pin()}>
        {allPinned ? t('cards.unpin') : t('cards.pin')}
      </Button>
      <Menu
        label={t('cards.label')}
        align="start"
        trigger={
          <button type="button" className="btn btn-sm">
            <Icon name="tag" size={14} /> {t('cards.label')}
          </button>
        }
        items={labelMenu}
      />
      <Menu
        label={t('editor.tags')}
        align="start"
        trigger={
          <button type="button" className="btn btn-sm">
            <Icon name="hash" size={14} /> {t('editor.tags')}
          </button>
        }
        items={[
          { id: 'add', label: t('bulk.addTags'), icon: 'plus', onSelect: () => setTagDialog('add') },
          { id: 'remove', label: t('bulk.removeTags'), icon: 'minus', onSelect: () => setTagDialog('remove') },
        ]}
      />
      <Menu
        label={t('cards.moveTo')}
        align="start"
        trigger={
          <button type="button" className="btn btn-sm">
            <Icon name="folder-input" size={14} /> {t('cards.moveTo')}
          </button>
        }
        items={moveMenu}
      />
      <Button size="sm" icon="copy-plus" onClick={() => void duplicate()}>
        {t('cards.duplicate')}
      </Button>
      <Button size="sm" icon="download" onClick={() => void exportSel()}>
        {t('common.export')}
      </Button>
      <Button size="sm" variant="danger" icon="trash-2" className="ml-auto" onClick={() => void trash()}>
        {t('common.moveToTrash')}
      </Button>

      <Dialog
        open={tagDialog !== null}
        onOpenChange={(o) => !o && setTagDialog(null)}
        title={tagDialog === 'add' ? t('bulk.addTags') : t('bulk.removeTags')}
        width="sm"
        footer={
          <>
            <Button onClick={() => setTagDialog(null)}>{t('common.cancel')}</Button>
            <Button variant="primary" disabled={!tagValue.trim() || busy} onClick={() => void tags()}>
              {t('common.apply')}
            </Button>
          </>
        }
      >
        <Field label={t('editor.tags')} hint={t('bulk.tagsHint')}>
          <input
            className="input"
            value={tagValue}
            onChange={(e) => setTagValue(e.target.value)}
            autoFocus
            onKeyDown={(e) => e.key === 'Enter' && void tags()}
          />
        </Field>
      </Dialog>

      <Dialog
        open={boxPick !== null}
        onOpenChange={(o) => !o && setBoxPick(null)}
        title={boxPick ? `${t('cards.moveTo')}: ${boxPick.box.name}` : ''}
        description={t('bulk.pickTab')}
        width="sm"
      >
        {boxPick ? (
          <ul className="flex flex-col gap-1">
            {boxPick.tabs.map((tab) => (
              <li key={tab.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-control border border-line px-3 py-2 text-left hover:border-accent"
                  disabled={busy}
                  onClick={() => void moveBox(boxPick.box, tab)}
                >
                  <BoxAvatar box={boxPick.box} size={22} />
                  <Icon name={tab.icon} size={14} className="text-muted" />
                  <span className="flex-1 truncate">{tab.name}</span>
                  <Icon name="arrow-right" size={14} className="text-dim" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="mt-3 text-[0.85em] text-dim">
          <button
            type="button"
            className="text-accent hover:underline"
            onClick={() => boxPick && void navigate({ to: '/b/$boxId', params: { boxId: boxPick.box.id } })}
          >
            {t('palette.cmdGoBox')}: {boxPick?.box.name}
          </button>
        </p>
      </Dialog>
    </div>
  );
}
