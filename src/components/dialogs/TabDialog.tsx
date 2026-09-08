import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createTab, updateTab } from '@/data/repo/tabs';
import { applyQuery, fromCard, parseQuery } from '@/core/query';
import { useCardIndex, useCards } from '@/hooks/data';
import { toast } from '@/app/ui-store';
import type { BoxId, Tab } from '@/data/types';
import { Icon } from '@/components/ui/Icon';
import { Button, Dialog, Field, Switch } from '@/components/ui/primitives';
import { IconPicker, rememberIcon } from '@/components/ui/IconPicker';
import { QueryField } from './QueryField';

type Kind = 'manual' | 'smart';

export interface TabDialogProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  boxId: BoxId;
  /** Tabs of the box, for the in: operator and the live count of a Smart Tab. */
  tabs?: Tab[];
  tab?: Tab | null;
  /** Start as a Smart Tab with this query (from "Save as Smart Tab"); a blank string still selects Smart. */
  initialQuery?: string;
  onCreated?: (id: string) => void;
}

export function TabDialog({ open, onOpenChange, boxId, tabs = [], tab, initialQuery, onCreated }: TabDialogProps) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('folder');
  const [pinned, setPinned] = useState(false);
  const [kind, setKind] = useState<Kind>('manual');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const owned = useCardIndex(open && tab && tab.kind === 'manual' ? boxId : undefined, tab?.id);
  const ownedCount = owned?.length ?? 0;
  const all = useCards(open && kind === 'smart' ? boxId : undefined, '*');
  const count = useMemo(() => {
    if (!all || kind !== 'smart') return undefined;
    return applyQuery(all, parseQuery(query), { now: Date.now(), tabs, scope: 'box' }, fromCard).length;
  }, [all, kind, query, tabs]);

  useEffect(() => {
    if (open) {
      const smart = tab ? tab.kind === 'smart' : initialQuery !== undefined;
      setName(tab?.name ?? '');
      setIcon(tab?.icon ?? (smart ? 'sparkles' : 'folder'));
      setPinned(tab?.pinned ?? false);
      setKind(smart ? 'smart' : 'manual');
      setQuery((tab?.smartQuery ?? initialQuery ?? '').trim());
    }
  }, [open, tab, initialQuery]);

  const errors = useMemo(
    () => (kind === 'smart' ? parseQuery(query).issues.some((i) => i.level === 'error') : false),
    [kind, query],
  );
  const canSubmit = Boolean(name.trim()) && !busy && !errors && (kind === 'manual' || query.trim().length > 0);
  // A manual tab that already holds cards keeps its cards: the switch is disabled with the reason shown.
  const lockedManual = Boolean(tab && tab.kind === 'manual' && ownedCount > 0);

  const submit = async () => {
    const trimmed = name.trim();
    if (!canSubmit) return;
    setBusy(true);
    try {
      rememberIcon(icon);
      const patch =
        kind === 'smart'
          ? { name: trimmed, icon, pinned, kind, smartQuery: query.trim() }
          : { name: trimmed, icon, pinned, kind };
      if (tab) await updateTab(boxId, tab.id, patch);
      else {
        const id = await createTab(boxId, patch);
        onCreated?.(id);
      }
      onOpenChange(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : t('errors.generic'), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        tab
          ? tab.kind === 'smart'
            ? t('smart.editSmartTab')
            : t('shell.editTab')
          : kind === 'smart'
            ? t('smart.newSmartTab')
            : t('shell.newTab')
      }
      description={kind === 'smart' ? t('smart.dialogHint') : undefined}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={submit} disabled={!canSubmit}>
            {tab ? t('common.save') : t('common.create')}
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="seg w-full" role="radiogroup" aria-label={t('smart.kind')}>
          <button
            type="button"
            role="radio"
            aria-checked={kind === 'manual'}
            aria-pressed={kind === 'manual'}
            className="flex-1 justify-center"
            onClick={() => setKind('manual')}
            disabled={Boolean(tab && tab.kind === 'smart')}
          >
            <Icon name="folder" size={14} />
            {t('smart.kindManual')}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={kind === 'smart'}
            aria-pressed={kind === 'smart'}
            className="flex-1 justify-center"
            onClick={() => setKind('smart')}
            disabled={lockedManual}
          >
            <Icon name="sparkles" size={14} />
            {t('smart.kindSmart')}
          </button>
        </div>
        {lockedManual ? (
          <p className="text-[0.85em] text-dim">{t('smart.lockedManual', { count: ownedCount })}</p>
        ) : null}
        <Field label={t('common.name')}>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={kind === 'smart' ? t('smart.namePlaceholder') : t('shell.tabNamePlaceholder')}
            autoFocus={!initialQuery?.trim()}
            maxLength={80}
          />
        </Field>
        {kind === 'smart' ? (
          // Not a Field: the query block holds chips and a disclosure, which must not sit inside a label.
          <div>
            <span className="mb-1 block text-[0.85em] font-semibold tracking-wide text-muted uppercase">
              {t('smart.query')}
            </span>
            <QueryField
              value={query}
              onChange={setQuery}
              tabs={tabs}
              count={count}
              autoFocus={Boolean(initialQuery?.trim())}
            />
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-3">
          <span className="text-[0.95em]">{t('shell.pinTab')}</span>
          <Switch checked={pinned} onCheckedChange={setPinned} label={t('shell.pinTab')} />
        </div>
        <Field label={t('common.icon')}>
          <IconPicker value={icon} onChange={setIcon} />
        </Field>
      </form>
    </Dialog>
  );
}
