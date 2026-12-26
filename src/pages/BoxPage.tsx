import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from '@tanstack/react-router';
import type { Card } from '@/data/types';
import { createCard } from '@/data/repo/cards';
import { isSmartTab } from '@/data/repo/tabs';
import { applyQuery, fromCard, parseQuery, smartDefaults } from '@/core/query';
import { useBox, useCards, useTabs } from '@/hooks/data';
import { useSettings } from '@/app/settings-store';
import { useUI, type FilterMode, type SortMode } from '@/app/ui-store';
import { createCardFromText } from '@/app/actions';
import { useShell } from '@/app/shell-context';
import { Icon } from '@/components/ui/Icon';
import { Button, EmptyState, IconButton, Menu, Spinner, type MenuItemSpec } from '@/components/ui/primitives';
import { TabStrip } from '@/components/shell/TabStrip';
import { Omnibar } from '@/components/shell/Omnibar';
import { CardGrid } from '@/components/cards/CardGrid';
import { CardEditor } from '@/components/editor/CardEditor';
import { TabDialog } from '@/components/dialogs/TabDialog';
import { BoxDialog } from '@/components/dialogs/BoxDialog';
import { setBoxArchived, trashBox } from '@/app/actions';
import { useMediaQuery } from '@/hooks/media';

export function BoxPage({ boxId, tabId, cardId }: { boxId: string; tabId?: string; cardId?: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const box = useBox(boxId);
  const tabs = useTabs(boxId);
  const settings = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  const shell = useShell();
  const isMobile = useMediaQuery('(max-width: 639px)');
  const [tabDialog, setTabDialog] = useState<{ open: boolean; initialQuery?: string; edit?: boolean }>({ open: false });
  const [boxDialog, setBoxDialog] = useState(false);
  const sort = useUI((s) => s.sort);
  const setSort = useUI((s) => s.setSort);
  const filter = useUI((s) => s.filter);
  const setFilter = useUI((s) => s.setFilter);
  const selectedId = useUI((s) => s.selectedCardId);
  const setQuery = useUI((s) => s.setQuery);

  // Resolve the active tab: URL, then last used, then first.
  const activeTab = useMemo(() => {
    if (!tabs) return undefined;
    if (tabId) return tabs.find((x) => x.id === tabId) ?? null;
    const last = settings.lastTabByBox[boxId];
    return tabs.find((x) => x.id === last) ?? tabs[0] ?? null;
  }, [tabs, tabId, settings.lastTabByBox, boxId]);

  const smart = isSmartTab(activeTab);
  // A Smart Tab reads every card of the box and keeps the ones its query selects, in its own order.
  const allCards = useCards(boxId, activeTab ? (smart ? '*' : activeTab.id) : undefined);
  const cards = useMemo(() => {
    if (!allCards || !activeTab || !smart) return allCards;
    const manualTabs = (tabs ?? []).filter((x) => !isSmartTab(x));
    return applyQuery(allCards, parseQuery(activeTab.smartQuery ?? ''), { now: Date.now(), tabs: manualTabs, scope: 'box' }, fromCard);
  }, [allCards, activeTab, smart, tabs]);
  // The manual tab that receives new cards while a Smart Tab is open: the one its query names, else the first.
  const homeTab = useMemo(() => {
    if (!tabs) return null;
    const manual = tabs.filter((x) => !isSmartTab(x));
    if (!activeTab) return manual[0] ?? null;
    if (!smart) return activeTab;
    const wanted = smartDefaults(parseQuery(activeTab.smartQuery ?? '')).tab;
    return (wanted ? manual.find((x) => x.id === wanted || x.name.toLowerCase() === wanted) : undefined) ?? manual[0] ?? null;
  }, [tabs, activeTab, smart]);

  // Remember position.
  useEffect(() => {
    if (!box || !activeTab) return;
    if (settings.lastBoxId === boxId && settings.lastTabByBox[boxId] === activeTab.id) return;
    void update({ lastBoxId: boxId, lastTabByBox: { ...settings.lastTabByBox, [boxId]: activeTab.id } });
  }, [box, activeTab, boxId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setQuery('');
  }, [activeTab?.id, setQuery]);

  const openCard = useCallback(
    (id: string) => {
      if (!activeTab) return;
      void navigate({ to: '/b/$boxId/t/$tabId/c/$cardId', params: { boxId, tabId: activeTab.id, cardId: id } });
    },
    [navigate, boxId, activeTab],
  );
  const closeCard = useCallback(() => {
    if (!activeTab) return;
    void navigate({ to: '/b/$boxId/t/$tabId', params: { boxId, tabId: activeTab.id } });
  }, [navigate, boxId, activeTab]);

  const newCard = useCallback(
    async (type: 'text' | 'table' = 'text') => {
      if (!homeTab) {
        setTabDialog({ open: true });
        return;
      }
      // Inside a Smart Tab the new card starts with what the query asks for, so it appears where it was made.
      const defaults = smart && activeTab ? smartDefaults(parseQuery(activeTab.smartQuery ?? '')) : null;
      const kind = defaults?.type ?? type;
      const id = await createCard(boxId, homeTab.id, {
        type: kind,
        title: '',
        body: kind === 'text' ? { md: '' } : { columns: [], rows: [], footer: {} },
        tags: defaults?.tags ?? [],
        pinned: defaults?.pinned ?? false,
        label: defaults?.label,
      });
      openCard(id);
    },
    [homeTab, smart, activeTab, boxId, openCard],
  );

  // Registered only once the Tabs are known: before that `newCard` would open the Tab dialog instead of a Card.
  useEffect(() => {
    if (!tabs) return;
    shell.setNewCard(() => void newCard('text'));
    return () => shell.setNewCard(null);
  }, [newCard, shell, tabs]);

  // Paste anywhere in the grid (or the palette command) creates a card; the palette can also ask for a new tab.
  useEffect(() => {
    const fromText = (text: string) => {
      if (!homeTab || !text.trim()) return;
      void createCardFromText(boxId, homeTab.id, text).then((id) => {
        useUI.getState().toast({ message: t('shell.pasteCreated'), kind: 'success', action: { label: t('common.open'), onClick: () => openCard(id) } });
      });
    };
    const onPaste = (e: ClipboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (cardId) return;
      const text = e.clipboardData?.getData('text/plain');
      if (!text?.trim()) return;
      e.preventDefault();
      fromText(text);
    };
    const onCommandPaste = (e: Event) => fromText(String((e as CustomEvent<string>).detail ?? ''));
    const onNewTab = () => setTabDialog({ open: true });
    const onSmartTab = (e: Event) => setTabDialog({ open: true, initialQuery: String((e as CustomEvent<string>).detail ?? '') });
    window.addEventListener('paste', onPaste);
    document.addEventListener('boxy:paste', onCommandPaste);
    document.addEventListener('boxy:new-tab', onNewTab);
    document.addEventListener('boxy:new-smart-tab', onSmartTab);
    return () => {
      window.removeEventListener('paste', onPaste);
      document.removeEventListener('boxy:paste', onCommandPaste);
      document.removeEventListener('boxy:new-tab', onNewTab);
      document.removeEventListener('boxy:new-smart-tab', onSmartTab);
    };
  }, [homeTab, boxId, cardId, openCard, t]);

  const openCardData = cards?.find((c) => c.id === cardId) ?? null;

  if (box === undefined || tabs === undefined) {
    return (
      <div className="flex h-full items-center justify-center text-muted">
        <Spinner />
      </div>
    );
  }
  if (box === null) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <EmptyState icon="box" title={t('errors.boxNotFound')} action={<Button onClick={() => void navigate({ to: '/' })}>{t('errors.goHome')}</Button>} />
      </div>
    );
  }
  if (!tabId && activeTab) return <Navigate to="/b/$boxId/t/$tabId" params={{ boxId, tabId: activeTab.id }} replace />;

  const filterItems: MenuItemSpec[] = [
    ...(
      [
        ['all', t('shell.filterAll')],
        ['pinned', t('shell.filterPinned')],
        ['hasVars', t('shell.filterHasVars')],
        ['recent', t('shell.filterRecent')],
      ] as [FilterMode, string][]
    ).map(([v, label]) => ({ id: v, label, checked: filter === v, onSelect: () => setFilter(v) })),
  ];
  const sortItems: MenuItemSpec[] = (
    [
      ['manual', smart ? t('smart.sortQuery') : t('shell.sortManual')],
      ['title', t('shell.sortTitle')],
      ['newest', t('shell.sortNewest')],
      ['updated', t('shell.sortUpdated')],
      ['mostCopied', t('shell.sortMostCopied')],
      ['lastCopied', t('shell.sortLastCopied')],
    ] as [SortMode, string][]
  ).map(([v, label]) => ({ id: v, label, checked: sort === v, onSelect: () => setSort(v) }));
  const toggleArchive = async () => {
    const next = await setBoxArchived(box.id, box.name, !box.archived);
    if (next === box.id) return;
    if (next) await navigate({ to: '/b/$boxId', params: { boxId: next } });
    else await navigate({ to: '/' });
  };
  const boxMenu: MenuItemSpec[] = [
    { id: 'edit', label: t('shell.editBox'), icon: 'pencil', onSelect: () => setBoxDialog(true) },
    { id: 'newtab', label: t('shell.newTab'), icon: 'plus', onSelect: () => setTabDialog({ open: true }) },
    { id: 'newsmart', label: t('smart.newSmartTab'), icon: 'sparkles', onSelect: () => setTabDialog({ open: true, initialQuery: '' }) },
    { id: 'export', label: t('import.exportBox'), icon: 'download', onSelect: () => void import('@/app/backup').then((m) => m.exportBox(box.id, box.name)) },
    { id: 'archive', label: box.archived ? t('shell.unarchiveBox') : t('shell.archiveBox'), icon: box.archived ? 'archive-restore' : 'archive', separatorBefore: true, onSelect: () => void toggleArchive() },
    { id: 'trash', label: t('common.moveToTrash'), icon: 'trash-2', danger: true, onSelect: () => void trashBox(box.id, box.name).then(() => navigate({ to: '/' })) },
  ];

  const editor = openCardData ? <CardEditor key={openCardData.id} card={openCardData} onClose={closeCard} onNeedsFill={(c) => shell.openFill(c)} fullscreen={isMobile} /> : null;

  if (isMobile && editor) return <div className="h-full">{editor}</div>;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <TabStrip box={box} tabs={tabs} activeTabId={activeTab?.id} smartCount={smart ? cards?.length : undefined} />
      {box.archived ? (
        <div className="flex items-center gap-2 border-b border-line bg-surface2/60 px-3 py-1 text-[0.85em] text-muted" role="status">
          <Icon name="archive" size={14} />
          <span className="min-w-0 flex-1">{t('shell.archivedBanner')}</span>
          <Button size="sm" variant="ghost" icon="archive-restore" onClick={() => void toggleArchive()}>
            {t('shell.unarchiveBox')}
          </Button>
        </div>
      ) : null}
      <Omnibar box={box} tab={activeTab} onNewCard={() => void newCard('text')} onSaveSmartTab={(q) => setTabDialog({ open: true, initialQuery: q })} />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-1 border-b border-line px-3 py-1 text-[0.85em]">
            <Menu label={t('shell.filter')} align="start" trigger={<button type="button" className="chip" data-on={filter !== 'all' ? 'true' : undefined}><Icon name="filter" size={13} /> {filter === 'all' ? t('shell.filter') : filterItems.find((f) => f.id === filter)?.label}</button>} items={filterItems} />
            <Menu label={t('shell.sort')} align="start" trigger={<button type="button" className="chip" data-on={sort !== 'manual' ? 'true' : undefined}><Icon name="arrow-up-down" size={13} /> {sortItems.find((s) => s.id === sort)?.label}</button>} items={sortItems} />
            <span className="ml-auto text-dim">{cards ? t('common.cards', { count: cards.length }) : ''}</span>
            <Menu label={`${box.name}: ${t('common.menu')}`} trigger={<IconButton icon="ellipsis" label={`${box.name}: ${t('common.menu')}`} tooltip={false} />} items={boxMenu} />
            <Menu label={t('common.new')} trigger={<IconButton icon="plus" label={t('common.new')} tooltip={false} />} items={[{ id: 'text', label: t('cards.typeText'), icon: 'file-text', onSelect: () => void newCard('text') }, { id: 'table', label: t('cards.typeTable'), icon: 'table', onSelect: () => void newCard('table') }]} />
          </div>
          <div className="min-h-0 flex-1">
            {activeTab && cards ? (
              <CardGrid box={box} tab={activeTab} tabs={tabs} cards={cards} selectedId={selectedId} onOpen={openCard} onNeedsFill={(c: Card) => shell.openFill(c)} onNewCard={() => void newCard('text')} onEditTab={smart ? () => setTabDialog({ open: true, edit: true }) : undefined} />
            ) : tabs.length === 0 ? (
              <div className="flex h-full items-center justify-center p-6">
                <EmptyState icon="folder-plus" title={t('shell.emptyBox')} body={t('shell.emptyBoxBody')} action={<Button variant="primary" icon="plus" onClick={() => setTabDialog({ open: true })}>{t('shell.newTab')}</Button>} />
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-muted">
                <Spinner />
              </div>
            )}
          </div>
        </div>
        {editor ? <aside className="w-[min(560px,48%)] shrink-0 slide-up">{editor}</aside> : null}
      </div>
      <TabDialog
        open={tabDialog.open}
        onOpenChange={(o) => setTabDialog((d) => ({ ...d, open: o }))}
        boxId={box.id}
        tabs={tabs}
        tab={tabDialog.edit ? activeTab : null}
        initialQuery={tabDialog.initialQuery}
        onCreated={(id) => void navigate({ to: '/b/$boxId/t/$tabId', params: { boxId: box.id, tabId: id } })}
      />
      <BoxDialog open={boxDialog} onOpenChange={setBoxDialog} box={box} />
    </div>
  );
}
