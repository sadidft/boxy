import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { diffWordsWithSpace } from 'diff';
import type { Card, Revision, TableBody, TextBody } from '@/data/types';
import { listRevisions } from '@/data/repo/revisions';
import { restoreRevision, saveVersion } from '@/data/repo/cards';
import { tableToCsv } from '@/core/copy';
import { toast } from '@/app/ui-store';
import { useFormat } from '@/hooks/format';
import { Icon } from '@/components/ui/Icon';
import { Button } from '@/components/ui/primitives';

/** Text used for diffs: markdown source for text cards, CSV for tables. */
function revisionText(title: string, body: TextBody | TableBody): string {
  const content = 'md' in body ? body.md : tableToCsv(body);
  return title ? `${title}\n\n${content}` : content;
}

export function DiffView({ before, after }: { before: string; after: string }) {
  const parts = useMemo(() => diffWordsWithSpace(before, after), [before, after]);
  const changed = parts.some((p) => p.added || p.removed);
  const { t } = useTranslation();
  if (!changed) return <p className="text-[0.9em] text-dim">{t('editor.historySame')}</p>;
  return (
    <pre className="reading max-h-[320px] overflow-auto rounded-control border border-line bg-bg p-3 font-ui text-[0.9em] leading-relaxed whitespace-pre-wrap">
      {parts.map((p, i) =>
        p.added ? (
          <ins key={i} className="rounded-[3px] bg-accent-soft text-accent no-underline">
            {p.value}
          </ins>
        ) : p.removed ? (
          <del key={i} className="rounded-[3px] bg-danger/15 text-danger">
            {p.value}
          </del>
        ) : (
          <span key={i} className="text-muted">
            {p.value}
          </span>
        ),
      )}
    </pre>
  );
}

export function HistoryPanel({
  card,
  currentTitle,
  currentBody,
  onRestored,
}: {
  card: Card;
  currentTitle: string;
  currentBody: TextBody | TableBody;
  onRestored: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const revisions = useLiveQuery(() => listRevisions(card.id), [card.id]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const current = revisionText(currentTitle, currentBody);

  const save = async () => {
    setBusy(true);
    try {
      const stored = await saveVersion(card.boxId, card.id);
      toast(stored ? t('editor.versionSaved') : t('editor.historySame'), { kind: stored ? 'success' : 'info' });
    } finally {
      setBusy(false);
    }
  };

  const restore = async (rev: Revision) => {
    setBusy(true);
    try {
      await restoreRevision(card.boxId, card.id, rev.id);
      toast(t('editor.versionRestored'), { kind: 'success' });
      setOpenId(null);
      onRestored();
    } finally {
      setBusy(false);
    }
  };

  const reasonLabel = (r: Revision['reason']) => t(`editor.reason.${r}`);

  return (
    <section aria-label={t('editor.history')} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="text-[0.8em] font-semibold tracking-wide text-dim uppercase">{t('editor.history')}</span>
        <span className="text-[0.8em] text-dim">{t('editor.historyHint')}</span>
        <Button
          size="sm"
          variant="ghost"
          icon="bookmark-plus"
          className="ml-auto"
          disabled={busy}
          onClick={() => void save()}
        >
          {t('editor.saveVersion')}
        </Button>
      </div>
      {revisions === undefined ? null : revisions.length === 0 ? (
        <p className="rounded-control border border-dashed border-line px-3 py-4 text-center text-[0.9em] text-dim">
          {t('editor.historyEmpty')}
        </p>
      ) : (
        <ol className="flex flex-col gap-1" aria-label={t('editor.history')}>
          {revisions.map((rev) => {
            const open = rev.id === openId;
            return (
              <li key={rev.id} className="rounded-control border border-line bg-surface">
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-surface2/60"
                  aria-expanded={open}
                  onClick={() => setOpenId(open ? null : rev.id)}
                >
                  <Icon
                    name={rev.reason === 'manual' ? 'bookmark' : rev.reason === 'restore' ? 'rotate-ccw' : 'history'}
                    size={14}
                    className="shrink-0 text-muted"
                  />
                  <span className="min-w-0 flex-1 truncate text-[0.92em]">
                    <span className="text-text">{fmt.dateTime(rev.at)}</span>
                    <span className="text-dim"> · {fmt.relative(rev.at)}</span>
                  </span>
                  <span className="rounded-full bg-surface2 px-1.5 text-[0.72em] tracking-wide text-dim uppercase">
                    {reasonLabel(rev.reason)}
                  </span>
                  <span className="text-[0.8em] text-dim">{fmt.bytes(rev.bytes)}</span>
                  <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} className="text-dim" />
                </button>
                {open ? (
                  <div className="flex flex-col gap-2 border-t border-line px-3 py-2">
                    <div className="flex items-center gap-3 text-[0.8em] text-dim">
                      <span className="inline-flex items-center gap-1">
                        <span className="inline-block h-2.5 w-2.5 rounded-[3px] bg-danger/40" />{' '}
                        {t('editor.diffRemoved')}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="inline-block h-2.5 w-2.5 rounded-[3px] bg-accent-soft" />{' '}
                        {t('editor.diffAdded')}
                      </span>
                    </div>
                    <DiffView before={revisionText(rev.title, rev.body as TextBody | TableBody)} after={current} />
                    <div className="flex justify-end">
                      <Button
                        size="sm"
                        variant="primary"
                        icon="rotate-ccw"
                        disabled={busy}
                        onClick={() => void restore(rev)}
                      >
                        {t('editor.restoreVersion')}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
