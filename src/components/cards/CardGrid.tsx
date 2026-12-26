import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { BoxMeta, Card, LabelColor, Tab, TableBody, TextBody } from '@/data/types';
import { createCard, moveCard, updateCard } from '@/data/repo/cards';
import { labelColors } from '@/styles/tokens';
import { copyCard, needsFill, trashCard } from '@/app/actions';
import { toast, useUI, type FilterMode, type ViewMode } from '@/app/ui-store';
import type { CopyFormat } from '@/core/copy';
import { markdownToPlain } from '@/core/markdown';
import { hasDynamicContent } from '@/core/template';
import { fromCard, matches, parseQuery, sortItems } from '@/core/query';
import { Button, EmptyState, type MenuItemSpec } from '@/components/ui/primitives';
import { rectSortingStrategy, verticalListSortingStrategy } from '@dnd-kit/sortable';
import type { ReorderPlan } from '@/core/reorder';
import { SortableList, useSortableItem } from '@/components/dnd/Sortable';
import { CardItem, useCardLabels, type CardItemProps } from './CardItem';
import { BulkBar } from './BulkBar';
import { MoveDialog } from '@/components/dialogs/MoveDialog';

/** CardItem with the sortable wiring attached; a separate component so hooks run per card. Memoized like CardItem. */
const SortableCard = memo(function SortableCard(props: Omit<CardItemProps, 'sortable'>) {
  const sortable = useSortableItem(props.card.id);
  return <CardItem {...props} sortable={sortable} />;
});

export interface CardGridProps {
  box: BoxMeta;
  tab: Tab;
  tabs: Tab[];
  cards: Card[];
  selectedId: string | null;
  onOpen: (cardId: string) => void;
  onNeedsFill: (card: Card) => void;
  onNewCard: () => void;
  /** Opens the query editor of a Smart Tab (shown in its empty state). */
  onEditTab?: () => void;
}

const GRID_MIN_COL = 280;

export function matchesFilter(card: Card, filter: FilterMode, now = Date.now()): boolean {
  if (filter === 'all') return true;
  if (filter === 'pinned') return card.pinned;
  if (filter === 'hasVars') return card.type === 'text' && hasDynamicContent((card.body as TextBody).md);
  if (filter === 'recent')
    return (card.stats.lastCopiedAt ?? 0) > now - 7 * 86_400_000 || card.updatedAt > now - 7 * 86_400_000;
  if (filter.startsWith('tag:')) {
    const tag = filter.slice(4).toLowerCase();
    return card.tags.some((x) => x.toLowerCase() === tag);
  }
  return true;
}

function useColumns(ref: React.RefObject<HTMLElement | null>, view: ViewMode): number {
  const [cols, setCols] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const compute = () => {
      if (view === 'list') {
        setCols(1);
        return;
      }
      const w = el.clientWidth;
      setCols(Math.max(1, Math.floor((w + 12) / (GRID_MIN_COL + 12))));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, view]);
  return cols;
}

export function CardGrid({
  box,
  tab,
  tabs,
  cards,
  selectedId,
  onOpen,
  onNeedsFill,
  onNewCard,
  onEditTab,
}: CardGridProps) {
  const { t } = useTranslation();
  const labels = useCardLabels();
  // A Smart Tab hands in cards from several tabs, already in the order its query asked for.
  const smart = tab.kind === 'smart';
  const manualTabs = useMemo(() => tabs.filter((x) => x.kind !== 'smart'), [tabs]);
  const view = useUI((s) => s.view);
  const sort = useUI((s) => s.sort);
  const filter = useUI((s) => s.filter);
  const query = useUI((s) => s.query);
  const select = useUI((s) => s.select);
  const setQuery = useUI((s) => s.setQuery);
  const setFilter = useUI((s) => s.setFilter);
  const selectedIds = useUI((s) => s.selectedIds);
  const anchorId = useUI((s) => s.anchorId);
  const toggleSelected = useUI((s) => s.toggleSelected);
  const setSelected = useUI((s) => s.setSelected);
  const clearSelection = useUI((s) => s.clearSelection);
  const scrollRef = useRef<HTMLDivElement>(null);
  const cols = useColumns(scrollRef, view);

  // The search field speaks the same language as a Smart Tab (operators, negation, sort:, limit:).
  // In a Smart Tab the manual sort keeps the order its query produced.
  const visible = useMemo(() => {
    const q = parseQuery(query);
    const ctx = { now: Date.now(), tabs: manualTabs, scope: 'box' as const };
    const kept = cards.filter((c) => matchesFilter(c, filter) && matches(fromCard(c), q, ctx));
    const key = q.sort ?? (smart && sort === 'manual' ? null : sort);
    const sorted = key ? sortItems(kept, key, fromCard, ctx) : kept;
    return q.limit ? sorted.slice(0, q.limit) : sorted;
  }, [cards, filter, query, sort, smart, manualTabs]);

  // Selection lives per tab; drop ids that left the tab (moved, trashed, filtered out of existence).
  useEffect(() => {
    clearSelection();
  }, [tab.id, clearSelection]);
  useEffect(() => {
    if (!selectedIds.size) return;
    const present = new Set(cards.map((c) => c.id));
    const kept = [...selectedIds].filter((id) => present.has(id));
    if (kept.length !== selectedIds.size) setSelected(kept, kept.length ? undefined : null);
  }, [cards, selectedIds, setSelected]);

  const toggleCheck = useCallback(
    (id: string, e: { shiftKey: boolean }) => {
      if (e.shiftKey && anchorId) {
        const a = visible.findIndex((c) => c.id === anchorId);
        const b = visible.findIndex((c) => c.id === id);
        if (a >= 0 && b >= 0) {
          const [from, to] = a < b ? [a, b] : [b, a];
          const range = visible.slice(from, to + 1).map((c) => c.id);
          setSelected(new Set([...selectedIds, ...range]));
          return;
        }
      }
      toggleSelected(id);
    },
    [anchorId, visible, selectedIds, setSelected, toggleSelected],
  );
  const selectAllVisible = useCallback(
    () =>
      setSelected(
        visible.map((c) => c.id),
        visible[0]?.id ?? null,
      ),
    [visible, setSelected],
  );
  const selecting = selectedIds.size > 0;

  // Escape clears the selection from anywhere on the page (focus often sits on body after a bulk action),
  // unless a dialog, menu or text field owns the key.
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('[role=dialog], [role=menu], input, textarea, [contenteditable=true]')) return;
      clearSelection();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selecting, clearSelection]);

  const rowCount = view === 'masonry' ? 0 : Math.ceil(visible.length / cols);

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => (view === 'list' ? 52 : 300),
    overscan: 4,
    measureElement: (el) => el.getBoundingClientRect().height,
  });

  // Masonry: balanced columns, rendered progressively.
  const [masonryLimit, setMasonryLimit] = useState(60);
  /** Card being moved to another Box through the picker (the Tab submenu covers this Box). */
  const [moveId, setMoveId] = useState<string | null>(null);
  const [settling, setSettling] = useState(false);
  useEffect(() => setMasonryLimit(60), [tab.id, query, filter]);
  const masonryCols = useMemo(() => {
    if (view !== 'masonry') return [];
    const out: Card[][] = Array.from({ length: cols }, () => []);
    const heights = new Array<number>(cols).fill(0);
    for (const card of visible.slice(0, masonryLimit)) {
      const i = heights.indexOf(Math.min(...heights));
      out[i]!.push(card);
      const est =
        card.type === 'table'
          ? 200
          : Math.min(260, 90 + Math.ceil(((card.body as TextBody).md.length || 20) / 40) * 20);
      heights[i] = heights[i]! + est;
    }
    return out;
  }, [visible, cols, view, masonryLimit]);

  const copyNow = useCallback(
    async (card: Card, format?: CopyFormat) => {
      const parsed = needsFill(card);
      if (parsed) {
        onNeedsFill(card);
        return;
      }
      await copyCard(card, format);
    },
    [onNeedsFill],
  );

  const duplicate = async (card: Card) => {
    await createCard(box.id, card.tabId, {
      type: card.type === 'table' ? 'table' : 'text',
      title: `${card.title} (${t('cards.duplicateSuffix')})`,
      body: card.body,
      tags: card.tags,
    });
  };

  const menuFor = useCallback(
    (card: Card): MenuItemSpec[] => {
      const otherTabs = manualTabs.filter((x) => x.id !== card.tabId);
      return [
        { id: 'open', label: t('cards.openCard'), icon: 'pencil', onSelect: () => onOpen(card.id) },
        { id: 'select', label: t('cards.select'), icon: 'square-check', onSelect: () => toggleSelected(card.id, true) },
        {
          id: 'pin',
          label: card.pinned ? t('cards.unpin') : t('cards.pin'),
          icon: card.pinned ? 'pin-off' : 'pin',
          onSelect: () => void updateCard(box.id, card.id, { pinned: !card.pinned }),
        },
        {
          id: 'label',
          label: t('cards.label'),
          icon: 'tag',
          children: [
            {
              id: 'none',
              label: t('cards.noLabel'),
              checked: !card.label,
              onSelect: () => void updateCard(box.id, card.id, { label: null }),
            },
            ...labelColors.map((c) => ({
              id: c,
              label: t(`cards.labels.${c}`),
              checked: card.label === c,
              onSelect: () => void updateCard(box.id, card.id, { label: c as LabelColor }),
            })),
          ],
        },
        {
          id: 'slot',
          label: t('cards.quickSlot'),
          icon: 'zap',
          children: [
            ...Array.from({ length: 9 }, (_, i) => i + 1).map((n) => ({
              id: `s${n}`,
              label: t('shell.quickSlot', { n }),
              checked: card.quickSlot === n,
              onSelect: () => void updateCard(box.id, card.id, { quickSlot: n }),
            })),
            {
              id: 'clear',
              label: t('cards.clearSlot'),
              separatorBefore: true,
              disabled: !card.quickSlot,
              onSelect: () => void updateCard(box.id, card.id, { quickSlot: null }),
            },
          ],
        },
        {
          id: 'move',
          label: t('cards.moveTo'),
          icon: 'folder-input',
          children: [
            ...otherTabs.map((x) => ({
              id: x.id,
              label: x.name,
              icon: x.icon,
              onSelect: () => {
                void moveCard(box.id, card.id, x.id, null, null).then(() => toast(t('cards.movedTo', { tab: x.name })));
              },
            })),
            { id: 'another-box', label: t('move.anotherBox'), icon: 'box', separatorBefore: otherTabs.length > 0, onSelect: () => setMoveId(card.id) },
          ],
        },
        { id: 'dup', label: t('cards.duplicate'), icon: 'copy-plus', onSelect: () => void duplicate(card) },
        {
          id: 'trash',
          label: t('common.moveToTrash'),
          icon: 'trash-2',
          danger: true,
          separatorBefore: true,
          onSelect: () => void trashCard(box.id, card.id),
        },
      ];
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [manualTabs, box.id, onOpen, t, toggleSelected],
  );

  const copyMenuFor = useCallback(
    (card: Card): MenuItemSpec[] => {
      if (card.type === 'table') {
        return [
          { id: 'csv', label: t('cards.copyCsv'), onSelect: () => void copyNow(card, 'csv') },
          { id: 'tsv', label: t('cards.copyTsv'), onSelect: () => void copyNow(card, 'tsv') },
          { id: 'mdtable', label: t('cards.copyMarkdownTable'), onSelect: () => void copyNow(card, 'mdtable') },
          { id: 'html', label: t('cards.copyHtml'), onSelect: () => void copyNow(card, 'html') },
        ];
      }
      return [
        { id: 'plain', label: t('cards.copyPlain'), onSelect: () => void copyNow(card, 'plain') },
        { id: 'markdown', label: t('cards.copyMarkdown'), onSelect: () => void copyNow(card, 'markdown') },
        { id: 'html', label: t('cards.copyHtml'), onSelect: () => void copyNow(card, 'html') },
      ];
    },
    [copyNow, t],
  );

  // While a card is picked up with the keyboard, the arrows belong to the drag, not to the roving focus.
  const draggingRef = useRef(false);

  // Roving keyboard navigation between cards.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (draggingRef.current) return;
    const target = e.target as HTMLElement;
    if (
      (e.ctrlKey || e.metaKey) &&
      e.key.toLowerCase() === 'a' &&
      !target.matches('input, textarea, [contenteditable=true]')
    ) {
      e.preventDefault();
      selectAllVisible();
      return;
    }
    if (e.key === 'Escape' && selecting) {
      e.preventDefault();
      clearSelection();
      return;
    }
    if (!target.matches('[data-card-id]')) return;
    const id = target.getAttribute('data-card-id');
    const idx = visible.findIndex((c) => c.id === id);
    if (idx < 0) return;
    const card = visible[idx]!;
    let next = -1;
    if (e.key === 'ArrowRight' || (e.key === 'ArrowDown' && (view === 'list' || cols === 1))) next = idx + 1;
    else if (e.key === 'ArrowLeft' || (e.key === 'ArrowUp' && (view === 'list' || cols === 1))) next = idx - 1;
    else if (e.key === 'ArrowDown') next = idx + cols;
    else if (e.key === 'ArrowUp') next = idx - cols;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = visible.length - 1;
    else if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      void copyNow(card);
      return;
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      void trashCard(box.id, card.id);
      return;
    } else if ((e.key === 'p' || e.key === 'P') && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      void updateCard(box.id, card.id, { pinned: !card.pinned });
      return;
    } else return;
    e.preventDefault();
    if (next < 0 || next >= visible.length) return;
    const nextCard = visible[next]!;
    select(nextCard.id);
    if (view !== 'masonry') virtualizer.scrollToIndex(Math.floor(next / cols), { align: 'auto' });
    requestAnimationFrame(() => {
      scrollRef.current?.querySelector<HTMLElement>(`[data-card-id="${nextCard.id}"]`)?.focus();
    });
  };

  // Pointer and keyboard reordering: only in the order the store keeps (manual sort) and outside masonry,
  // whose column balancing does not follow the list order. Filters and search keep it available: the
  // neighbours come from the visible list and the new key is written between them.
  const sortable = sort === 'manual' && view !== 'masonry' && !smart;
  const persistReorder = useCallback(
    async (plan: ReorderPlan<Card>) => {
      try {
        await moveCard(box.id, plan.activeId, tab.id, plan.afterId, plan.beforeId);
      } catch (e) {
        toast(e instanceof Error ? e.message : t('errors.generic'), { kind: 'error' });
      }
    },
    [box.id, tab.id, t],
  );

  // Rows follow the list handed in (the optimistic order while a drop is being written).
  const renderRows = (list: Card[]) => (
    <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
      {virtualizer.getVirtualItems().map((vi) => {
        const row = list.slice(vi.index * cols, vi.index * cols + cols);
        return (
          <div
            key={vi.key}
            data-index={vi.index}
            ref={virtualizer.measureElement}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${vi.start}px)`,
              paddingBottom: 'var(--card-gap)',
            }}
          >
            <div
              className={view === 'list' ? 'flex flex-col gap-1.5' : 'grid gap-[var(--card-gap)]'}
              style={view === 'list' ? undefined : { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
            >
              {row.map(renderCard)}
            </div>
          </div>
        );
      })}
    </div>
  );

  // Every Card gets the same handler functions (they take the Card), so `CardItem`'s memo holds while scrolling and
  // only the Cards whose data or selection changed re-render; menus are built when opened.
  const renderCard = (card: Card) => {
    const props: Omit<CardItemProps, 'sortable'> = {
      card,
      selected: card.id === selectedId,
      checked: selectedIds.has(card.id),
      selecting,
      view,
      onOpen,
      onCopy: copyNow,
      onSelect: select,
      onToggleCheck: toggleCheck,
      menuFor,
      copyMenuFor,
      labels,
    };
    return sortable ? <SortableCard key={card.id} {...props} /> : <CardItem key={card.id} {...props} />;
  };

  const bulkBar = selecting ? (
    <BulkBar
      box={box}
      tabs={manualTabs.filter((x) => x.id !== tab.id)}
      cards={visible}
      ids={visible.filter((c) => selectedIds.has(c.id)).map((c) => c.id)}
      onSelectAll={selectAllVisible}
      onClear={clearSelection}
    />
  ) : null;

  if (cards.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        {smart ? (
          <EmptyState
            icon="sparkles"
            title={t('smart.emptyTitle')}
            body={
              <>
                {t('smart.emptyBody')} <code className="var">{tab.smartQuery}</code>
              </>
            }
            action={
              <div className="flex flex-wrap justify-center gap-2">
                {onEditTab ? (
                  <Button icon="pencil" onClick={onEditTab}>
                    {t('smart.editQuery')}
                  </Button>
                ) : null}
                <Button variant="primary" icon="plus" onClick={onNewCard}>
                  {t('palette.cmdNewCard')}
                </Button>
              </div>
            }
          />
        ) : (
          <EmptyState
            icon="layout-grid"
            title={t('shell.emptyTitle')}
            body={t('shell.emptyBody', { shortcut: 'Ctrl+V' })}
            action={
              <Button variant="primary" icon="plus" onClick={onNewCard}>
                {t('palette.cmdNewCard')}
              </Button>
            }
          />
        )}
      </div>
    );
  }

  if (visible.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <EmptyState
          icon="search-x"
          title={query ? t('shell.noResults', { query }) : t('shell.emptyTitle')}
          action={
            <Button
              onClick={() => {
                setQuery('');
                setFilter('all');
              }}
            >
              {t('shell.clearFilters')}
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col" onKeyDown={onKeyDown}>
      {bulkBar}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3"
        role="list"
        aria-multiselectable="true"
        aria-busy={settling || undefined}
        aria-label={`${tab.name}: ${t('common.cards', { count: visible.length })}`}
      >
        {view === 'masonry' ? (
          <div className="flex items-start gap-[var(--card-gap)]">
            {masonryCols.map((col, i) => (
              <div key={i} className="flex min-w-0 flex-1 flex-col gap-[var(--card-gap)]">
                {col.map(renderCard)}
              </div>
            ))}
            {visible.length > masonryLimit ? (
              <div className="w-full pt-2 text-center">
                <Button onClick={() => setMasonryLimit((n) => n + 60)}>{t('palette.showAll')}</Button>
              </div>
            ) : null}
          </div>
        ) : sortable ? (
          <SortableList
            items={visible}
            label={(c) => c.title || t('common.untitled')}
            onReorder={persistReorder}
            onSettlingChange={setSettling}
            strategy={view === 'list' ? verticalListSortingStrategy : rectSortingStrategy}
            onActiveChange={(id) => {
              draggingRef.current = id !== null;
            }}
          >
            {(list) => renderRows(list)}
          </SortableList>
        ) : (
          renderRows(visible)
        )}
      </div>
      <MoveDialog open={moveId !== null} onOpenChange={(o) => !o && setMoveId(null)} fromBoxId={box.id} fromTabId={tab.id} cardIds={moveId ? [moveId] : []} />
    </div>
  );
}

export function cardPlainText(card: Card): string {
  return card.type === 'text'
    ? markdownToPlain((card.body as TextBody).md)
    : (card.body as TableBody).columns.map((c) => c.name).join(', ');
}
