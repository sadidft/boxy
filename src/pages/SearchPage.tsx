import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from '@tanstack/react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDB } from '@/data/db';
import { restore } from '@/data/repo/trash';
import { useBoxes } from '@/hooks/data';
import { useFormat } from '@/hooks/format';
import { useShell } from '@/app/shell-context';
import { toast } from '@/app/ui-store';
import { copyCardById } from '@/app/actions';
import { parseQuery } from '@/core/query';
import { searchIndex } from '@/core/search';
import { syncIndex } from '@/core/search/cache';
import { searchTrash } from '@/core/search/trash';
import { Icon } from '@/components/ui/Icon';
import { Button, EmptyState } from '@/components/ui/primitives';
import { PageHeader } from '@/components/shell/PageHeader';
import { queryIssueText } from '@/components/dialogs/QueryField';

export function SearchPage({ initialQuery }: { initialQuery: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const fmt = useFormat();
  const shell = useShell();
  const [q, setQ] = useState(initialQuery);
  useEffect(() => setQ(initialQuery), [initialQuery]);
  const rows = useLiveQuery(() => getDB().cards_index.toArray(), []);
  const boxes = useBoxes(true);
  const boxNames = useMemo(() => new Map((boxes ?? []).map((b) => [b.id, b.name])), [boxes]);
  const index = useMemo(() => (rows && rows.length ? syncIndex(rows) : null), [rows]);
  const hits = useMemo(() => (rows ? searchIndex(index, rows, boxNames, q, 200) : []), [rows, index, boxNames, q]);
  // in:trash switches the page to the Card snapshots in the Trash; the live index is not consulted.
  const parsed = useMemo(() => parseQuery(q), [q]);
  const inTrash = parsed.trash;
  const issues = parsed.issues.filter((i) => i.level !== 'hint');
  const trashRows = useLiveQuery(() => (inTrash ? getDB().trash.where('entity').equals('card').toArray() : []), [inTrash]);
  const trashHits = useMemo(() => (inTrash && trashRows ? searchTrash(trashRows, boxNames, q) : []), [inTrash, trashRows, boxNames, q]);
  const restoreHit = async (trashId: string, label: string) => {
    try {
      await restore(trashId);
      toast(t('trash.restored', { name: label }), { kind: 'success' });
    } catch (e) {
      toast(e instanceof Error && e.name === 'BoxyError' ? t('trash.parentMissing') : t('errors.generic'), { kind: 'error' });
    }
  };
  const empty = inTrash ? trashRows !== undefined && trashHits.length === 0 : rows !== undefined && hits.length === 0;

  return (
    <div className="flex h-full flex-col">
      <PageHeader icon="search" title={t('shell.navSearch')} subtitle={t('palette.resultsFrom')} />
      <div className="border-b border-line p-3">
        <div className="mx-auto flex h-10 max-w-3xl items-center gap-2 rounded-[10px] border border-line-strong bg-surface px-3 focus-within:border-accent">
          <Icon name="search" size={16} className="text-muted" />
          <input
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-dim"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              void navigate({ to: '/search', search: { q: e.target.value }, replace: true });
            }}
            placeholder={t('shell.searchPlaceholder')}
            aria-label={t('common.search')}
            autoFocus
          />
          {q ? (
            <button type="button" className="text-dim hover:text-text" onClick={() => setQ('')} aria-label={t('common.clear')}>
              <Icon name="x" size={14} />
            </button>
          ) : null}
        </div>
        {issues.length ? (
          <ul className="mx-auto mt-1.5 max-w-3xl space-y-0.5 text-[0.85em]" aria-live="polite">
            {issues.map((i, n) => (
              <li key={n} className={i.level === 'error' ? 'text-danger' : 'text-accent2'}>
                <code className="var">{i.token}</code> {queryIssueText((k, o) => t(k, o ?? {}), i)}
              </li>
            ))}
          </ul>
        ) : null}
        <p className="mx-auto mt-1.5 max-w-3xl text-[0.8em] text-dim">
          {t('smart.searchHint')} <code className="var">#tag</code> <code className="var">@box</code> <code className="var">type:table</code> <code className="var">is:pinned</code> <code className="var">has:vars</code> <code className="var">label:amber</code> <code className="var">updated:7d</code> <code className="var">before:2026-01</code> <code className="var">in:trash</code> <code className="var">sort:copied</code> <code className="var">-word</code>
        </p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <div className="mx-auto max-w-3xl">
          {empty ? (
            <div className="py-10">
              <EmptyState icon={inTrash ? 'trash-2' : 'search-x'} title={q ? t('shell.noResults', { query: q }) : t('palette.noResults')} />
            </div>
          ) : inTrash ? (
            <ul className="flex flex-col gap-1.5" aria-label={t('trash.title')}>
              {trashHits.map(({ item, card }) => (
                <li key={item.id} className="flex items-center gap-3 rounded-card border border-line bg-surface px-3 py-2 hover:border-line-strong">
                  <Icon name="trash-2" size={16} className="text-muted" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{card.title || t('common.untitled')}</div>
                    <div className="truncate text-[0.85em] text-dim">
                      {boxNames.get(item.boxId) ?? t('trash.kindBox')} · {t('trash.deletedAt', { when: fmt.relative(item.deletedAt) })}
                    </div>
                  </div>
                  <Button size="sm" variant="accent" icon="undo-2" onClick={() => void restoreHit(item.id, item.label)}>
                    {t('trash.restore')}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {hits.map(({ row }) => (
                <li key={row.id} className="flex items-center gap-3 rounded-card border border-line bg-surface px-3 py-2 hover:border-line-strong">
                  <Icon name={row.type === 'table' ? 'table' : 'file-text'} size={16} className={row.type === 'table' ? 'text-label-amber' : 'text-label-mint'} />
                  <Link to="/b/$boxId/t/$tabId/c/$cardId" params={{ boxId: row.boxId, tabId: row.tabId, cardId: row.id }} className="min-w-0 flex-1 outline-none focus-visible:underline">
                    <div className="truncate font-semibold">{row.title || t('common.untitled')}</div>
                    <div className="truncate text-[0.85em] text-dim">
                      {boxNames.get(row.boxId)} · {row.preview.replace(/\s+/g, ' ').slice(0, 120)}
                    </div>
                  </Link>
                  <span className="hidden text-[0.8em] text-dim sm:block">{row.copyCount ? `${row.copyCount}x · ${fmt.relative(row.lastCopiedAt)}` : ''}</span>
                  <Button
                    size="sm"
                    variant="accent"
                    icon={row.hasVars ? 'braces' : 'copy'}
                    onClick={() => {
                      void copyCardById(row.boxId, row.id).then((card) => {
                        if (card) shell.openFillById(card.boxId, card.id);
                      });
                    }}
                  >
                    {t('cards.copy')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
