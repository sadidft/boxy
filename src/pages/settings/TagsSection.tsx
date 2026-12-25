import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@/app/ui-store';
import { normaliseTags } from '@/data/repo/cards';
import { removeTagEverywhere, renameTag, undoTagChange, type TagChange } from '@/data/repo/tags';
import { useAllTags } from '@/hooks/data';
import { Button, Dialog } from '@/components/ui/primitives';

/** Settings > Tags: every tag in use, with rename (merge when the name exists) and remove, each with Undo. */
export function TagsSection({
  Section,
  Row,
}: {
  Section: (p: { title: ReactNode; children: ReactNode }) => ReactNode;
  Row: (p: { label: ReactNode; hint?: ReactNode; children: ReactNode }) => ReactNode;
}) {
  const { t } = useTranslation();
  const tags = useAllTags();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [removing, setRemoving] = useState<{ tag: string; count: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');

  const byKey = useMemo(() => new Map((tags ?? []).map((x) => [x.tag.toLowerCase(), x])), [tags]);
  const target = normaliseTags([draft])[0] ?? '';
  const mergeInto =
    editing && target && target.toLowerCase() !== editing.toLowerCase() ? byKey.get(target.toLowerCase()) : undefined;
  const sameName = Boolean(editing) && target === editing;
  const shown = (tags ?? []).filter((x) => !filter || x.tag.toLowerCase().includes(filter.toLowerCase()));

  const report = (change: TagChange, message: string) => {
    toast(message, {
      kind: 'success',
      action:
        change.cards || change.queries
          ? { label: t('common.undo'), onClick: () => void undoTagChange(change.receipt) }
          : undefined,
    });
  };

  const rename = async () => {
    if (!editing || !target || sameName || busy) return;
    setBusy(true);
    try {
      const change = await renameTag(editing, target);
      report(
        change,
        mergeInto
          ? t('tags.merged', { from: editing, to: mergeInto.tag, count: change.cards })
          : t('tags.renamed', { from: editing, to: target, count: change.cards }),
      );
      setEditing(null);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!removing || busy) return;
    setBusy(true);
    try {
      const change = await removeTagEverywhere(removing.tag);
      report(change, t('tags.removed', { tag: removing.tag, count: change.cards }));
      setRemoving(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Section title={t('tags.title')}>
        <div className="py-2 text-[0.85em] text-muted">{t('tags.hint')}</div>
        {tags && tags.length > 8 ? (
          <div className="py-2">
            <input
              className="input w-full"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t('tags.filter')}
              aria-label={t('tags.filter')}
            />
          </div>
        ) : null}
        {tags && tags.length === 0 ? <div className="py-3 text-[0.9em] text-dim">{t('tags.empty')}</div> : null}
        {shown.map((x) =>
          editing === x.tag ? (
            <Row
              key={x.tag}
              label={<span className="text-accent">#{x.tag}</span>}
              hint={
                mergeInto ? t('tags.mergeHint', { tag: mergeInto.tag, count: mergeInto.count }) : t('tags.renameHint')
              }
            >
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void rename();
                }}
              >
                <input
                  className="input w-[180px]"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  aria-label={t('tags.newName')}
                  autoFocus
                  maxLength={50}
                />
                <Button type="submit" size="sm" variant="primary" disabled={!target || sameName} aria-busy={busy}>
                  {mergeInto ? t('tags.merge') : t('common.rename')}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
                  {t('common.cancel')}
                </Button>
              </form>
            </Row>
          ) : (
            <Row
              key={x.tag}
              label={<span className="text-accent">#{x.tag}</span>}
              hint={t('common.cards', { count: x.count })}
            >
              <Button
                size="sm"
                icon="pencil"
                aria-label={`${t('common.rename')} #${x.tag}`}
                onClick={() => {
                  setEditing(x.tag);
                  setDraft(x.tag);
                }}
              >
                {t('common.rename')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                icon="x"
                aria-label={`${t('common.remove')} #${x.tag}`}
                onClick={() => setRemoving({ tag: x.tag, count: x.count })}
              >
                {t('common.remove')}
              </Button>
            </Row>
          ),
        )}
      </Section>
      <Dialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={removing ? t('tags.removeTitle', { tag: removing.tag }) : ''}
        description={removing ? t('tags.removeDesc', { count: removing.count }) : undefined}
        width="sm"
        footer={
          <>
            <Button onClick={() => setRemoving(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" icon="x" aria-busy={busy} onClick={() => void remove()}>
              {t('common.remove')}
            </Button>
          </>
        }
      >
        <div className="text-[0.9em] text-muted">{t('tags.removeUndo')}</div>
      </Dialog>
    </>
  );
}
