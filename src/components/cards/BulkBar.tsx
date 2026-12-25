import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BoxMeta, Card, CardId, LabelColor, Tab } from '@/data/types';
import { labelColors } from '@/styles/tokens';
import { bulkDuplicate, bulkMoveToTab, bulkTrash, bulkUpdate } from '@/data/repo/bulk';
import { MoveDialog } from '@/components/dialogs/MoveDialog';
import { restore } from '@/data/repo/trash';
import { undo } from '@/data/repo/undo';
import { exportCards } from '@/app/backup';
import { toast, useUI } from '@/app/ui-store';
import { Icon } from '@/components/ui/Icon';
import { Button, Dialog, Field, IconButton, Menu, type MenuItemSpec } from '@/components/ui/primitives';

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
  const [tagDialog, setTagDialog] = useState<'add' | 'remove' | null>(null);
  const [tagValue, setTagValue] = useState('');
  const [movePick, setMovePick] = useState(false);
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
    { id: 'another-box', label: t('move.anotherBox'), icon: 'box', separatorBefore: tabs.length > 0, onSelect: () => setMovePick(true) },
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

      <MoveDialog open={movePick} onOpenChange={setMovePick} fromBoxId={box.id} fromTabId={cards[0]?.tabId} cardIds={ids} onMoved={clearSelection} />
    </div>
  );
}
