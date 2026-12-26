import { memo, useMemo, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import type { Card, TableBody, TextBody } from '@/data/types';
import { renderMarkdown } from '@/core/markdown';
import { tableToRows } from '@/core/copy';
import { hasDynamicContent } from '@/core/template';
import { Icon } from '@/components/ui/Icon';
import { Menu, type MenuItemSpec } from '@/components/ui/primitives';
import { useFormat } from '@/hooks/format';

export interface CardItemProps {
  card: Card;
  selected: boolean;
  /** Part of the multi-selection (bulk actions). */
  checked: boolean;
  /** Any card is checked: show every checkbox, not only on hover. */
  selecting: boolean;
  view: 'grid' | 'list' | 'masonry';
  /** Handlers receive the Card (or its id) so the grid can pass the same function to every Card and `memo` holds. */
  onOpen: (id: string) => void;
  onCopy: (card: Card) => void;
  onSelect: (id: string) => void;
  onToggleCheck: (id: string, e: { shiftKey: boolean }) => void;
  /** Built when the menu opens, not on render. */
  menuFor: (card: Card) => MenuItemSpec[];
  copyMenuFor: (card: Card) => MenuItemSpec[];
  /** Labels and formatters shared by every Card of a grid (see `useCardLabels`), so a Card mounts without its own i18n and settings subscriptions. */
  labels: CardLabels;
  /** Sortable wiring from useSortableItem; absent when the list cannot be reordered (sorted, masonry). */
  sortable?: {
    setNodeRef: (node: HTMLElement | null) => void;
    style: CSSProperties;
    listeners: Record<string, (e: React.SyntheticEvent) => void>;
    activatorProps: Record<string, string | undefined>;
    isDragging: boolean;
  };
}

export interface CardLabels {
  untitled: string;
  select: string;
  emptyText: string;
  fillAndCopy: string;
  copy: string;
  copyAs: string;
  edit: string;
  more: string;
  copies: (count: number) => string;
  edited: (when: string) => string;
  label: (color: NonNullable<Card['label']>) => string;
  relative: (ts: number | undefined) => string;
  dateTime: (ts: number) => string;
}

/** One labels object per language and locale, shared by all Cards of a grid. */
export function useCardLabels(): CardLabels {
  const { t } = useTranslation();
  const fmt = useFormat();
  return useMemo<CardLabels>(
    () => ({
      untitled: t('common.untitled'),
      select: t('cards.select'),
      emptyText: t('cards.emptyText'),
      fillAndCopy: t('cards.fillAndCopy'),
      copy: t('cards.copy'),
      copyAs: t('cards.copyAs'),
      edit: t('common.edit'),
      more: t('common.more'),
      copies: (count) => t('cards.copies', { count }),
      edited: (when) => t('cards.edited', { when }),
      label: (color) => t(`cards.labels.${color}`),
      relative: fmt.relative,
      dateTime: fmt.dateTime,
    }),
    [t, fmt],
  );
}

function TypeBadge({ type }: { type: Card['type'] }) {
  const cls = type === 'table' ? 'bg-label-amber' : 'bg-label-mint';
  return (
    <span className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] text-[var(--bg)] ${cls}`} aria-hidden="true">
      <Icon name={type === 'table' ? 'table' : 'file-text'} size={13} strokeWidth={2.4} />
    </span>
  );
}

export function TablePreview({ body, maxRows = 5 }: { body: TableBody; maxRows?: number }) {
  const { t } = useTranslation();
  const { header, rows, footer } = useMemo(() => tableToRows(body), [body]);
  if (!header.length) return <p className="text-dim">{t('cards.noColumns')}</p>;
  return (
    <table className="w-full border-collapse text-[0.92em]">
      <thead>
        <tr>
          {header.map((h, i) => (
            <th key={i} className="border-b border-line px-1.5 py-1 text-left text-[0.85em] font-semibold tracking-wide text-dim uppercase">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.slice(0, maxRows).map((r, ri) => (
          <tr key={ri}>
            {r.map((c, ci) => (
              <td key={ci} className="border-b border-line px-1.5 py-1 text-muted">
                {c}
              </td>
            ))}
          </tr>
        ))}
        {rows.length > maxRows ? (
          <tr>
            <td colSpan={header.length} className="px-1.5 py-1 text-[0.85em] text-dim">
              +{rows.length - maxRows}
            </td>
          </tr>
        ) : null}
        {footer ? (
          <tr>
            {footer.map((f, i) => (
              <td key={i} className="px-1.5 py-1 font-semibold text-accent">
                {f}
                {body.footer[body.columns[i]?.id ?? ''] ? <small className="block font-ui text-[0.8em] font-normal text-dim">{body.footer[body.columns[i]!.id]}</small> : null}
              </td>
            ))}
          </tr>
        ) : null}
      </tbody>
    </table>
  );
}

export const CardItem = memo(function CardItem({ card, selected, checked, selecting, view, onOpen, onCopy, onSelect, onToggleCheck, menuFor, copyMenuFor, labels: L, sortable }: CardItemProps) {
  const isText = card.type === 'text';
  const md = isText ? (card.body as TextBody).md : '';
  const html = useMemo(() => (isText ? renderMarkdown(md) : ''), [isText, md]);
  const dynamic = isText && hasDynamicContent(md);
  const list = view === 'list';

  const drag = sortable?.listeners ?? {};
  const compose =
    <E extends React.SyntheticEvent>(mine: (e: E) => void, name: string) =>
    (e: E) => {
      mine(e);
      if (!e.defaultPrevented) drag[name]?.(e);
    };

  return (
    <article
      ref={sortable?.setNodeRef}
      style={sortable?.style}
      className={`card group/card ${list ? 'flex-row items-stretch' : ''}`}
      data-pinned={card.pinned ? 'true' : undefined}
      data-selected={selected ? 'true' : undefined}
      data-checked={checked ? 'true' : undefined}
      data-dragging={sortable?.isDragging ? 'true' : undefined}
      data-card-id={card.id}
      tabIndex={0}
      aria-label={card.title || L.untitled}
      aria-selected={checked}
      {...(sortable?.activatorProps ?? {})}
      onFocus={() => onSelect(card.id)}
      onDoubleClick={() => onOpen(card.id)}
      onTouchStart={drag.onTouchStart}
      onMouseDown={compose((e: React.MouseEvent<HTMLElement>) => {
        // Modifier clicks anywhere on the card toggle the selection (Shift extends the range).
        // Handled on mousedown: Chromium skips the click event when a modifier press also moves focus.
        if (e.button !== 0 || !(e.ctrlKey || e.metaKey || e.shiftKey)) return;
        if ((e.target as HTMLElement).closest('button, a, input, [role=menu]')) return;
        e.preventDefault();
        e.currentTarget.focus();
        onToggleCheck(card.id, { shiftKey: e.shiftKey });
      }, 'onMouseDown')}
      onKeyDown={compose((e: React.KeyboardEvent<HTMLElement>) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          onOpen(card.id);
        } else if (e.key === ' ' && (e.ctrlKey || e.metaKey || e.shiftKey || !sortable)) {
          // Space toggles the selection; with a sortable list plain Space is the keyboard drag handle.
          e.preventDefault();
          onToggleCheck(card.id, { shiftKey: e.shiftKey });
        }
      }, 'onKeyDown')}
    >
      <div className={`flex min-w-0 flex-1 flex-col ${list ? 'flex-row items-center gap-3 px-3 py-2' : ''}`}>
        <header className={`flex items-center gap-2 ${list ? 'w-[260px] shrink-0' : 'px-[var(--card-pad)] pt-2.5 pb-1.5'}`}>
          <span className="relative h-[22px] w-[22px] shrink-0">
            <span className={`absolute inset-0 transition-opacity ${selecting || checked ? 'opacity-0' : 'group-focus-within/card:opacity-0 group-hover/card:opacity-0'}`}>
              <TypeBadge type={card.type} />
            </span>
            <span className={`absolute inset-0 flex items-center justify-center transition-opacity ${selecting || checked ? 'opacity-100' : 'opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100'}`} onDoubleClick={(e) => e.stopPropagation()}>
              <span aria-hidden="true" className={`flex h-[18px] w-[18px] items-center justify-center rounded-[5px] border ${checked ? 'border-accent bg-accent text-on-accent-fill' : 'border-line-strong bg-surface text-transparent'}`}>
                <Icon name="check" size={12} strokeWidth={3} />
              </span>
              <input
                type="checkbox"
                className="absolute inset-0 m-0 h-full w-full cursor-pointer appearance-none rounded-[5px] opacity-0 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-accent"
                checked={checked}
                aria-label={`${L.select}: ${card.title || L.untitled}`}
                onChange={() => undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleCheck(card.id, { shiftKey: e.shiftKey });
                }}
              />
            </span>
          </span>
          <h3 className="min-w-0 flex-1 truncate font-semibold">{card.title || <span className="text-dim">{L.untitled}</span>}</h3>
          {card.label ? <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: `var(--label-${card.label})` }} aria-label={L.label(card.label)} /> : null}
          {card.quickSlot ? <span className="rounded-[4px] border border-line-strong px-1 text-[10px] leading-4 text-accent">{card.quickSlot}</span> : null}
        </header>
        {list ? (
          <p className="min-w-0 flex-1 truncate text-[0.95em] text-muted">{isText ? md.replace(/\s+/g, ' ').slice(0, 200) : `${(card.body as TableBody).columns.map((c) => c.name).join(' | ')}`}</p>
        ) : (
          <div className={`reading min-h-0 px-[var(--card-pad)] pb-2 text-[0.95em] leading-relaxed text-muted ${view === 'grid' ? 'max-h-[220px] overflow-hidden' : ''}`} onClick={() => onSelect(card.id)}>
            {isText ? (
              md.trim() ? (
                <div className={`md ${view === 'grid' ? 'clamp' : ''}`} style={{ ['--clamp' as string]: 8 }} dangerouslySetInnerHTML={{ __html: html }} />
              ) : (
                <p className="text-dim">{L.emptyText}</p>
              )
            ) : (
              <TablePreview body={card.body as TableBody} />
            )}
          </div>
        )}
        {!list && card.tags.length ? (
          <div className="flex flex-wrap gap-1 px-[var(--card-pad)] pb-2">
            {card.tags.map((tag) => (
              <span key={tag} className="chip" style={{ paddingInline: 7, fontSize: '0.8em' }}>
                #{tag}
              </span>
            ))}
          </div>
        ) : null}
        <footer className={`flex items-center gap-1 ${list ? 'shrink-0' : 'mt-auto border-t border-line px-2.5 py-2'}`}>
          <div className="inline-flex h-[26px] shrink-0 overflow-hidden rounded-[7px] border border-accent/40">
            <button type="button" className="flex items-center gap-1.5 px-2.5 text-[0.9em] font-semibold whitespace-nowrap text-accent hover:bg-accent-soft" onClick={() => onCopy(card)} aria-label={`${dynamic ? L.fillAndCopy : L.copy}: ${card.title}`}>
              <Icon name={dynamic ? 'braces' : 'copy'} size={13} />
              {dynamic ? L.fillAndCopy : L.copy}
            </button>
            <Menu
              label={L.copyAs}
              trigger={
                <button type="button" className="flex w-6 items-center justify-center border-l border-accent/40 text-accent hover:bg-accent-soft" aria-label={L.copyAs}>
                  <Icon name="chevron-down" size={12} />
                </button>
              }
              items={() => copyMenuFor(card)}
            />
          </div>
          <button type="button" className="icon-btn shrink-0" style={{ width: 26, height: 26 }} aria-label={L.edit} onClick={() => onOpen(card.id)}>
            <Icon name="pencil" size={13} />
          </button>
          <Menu
            label={L.more}
            trigger={
              <button type="button" className="icon-btn shrink-0" style={{ width: 26, height: 26 }} aria-label={L.more}>
                <Icon name="ellipsis" size={14} />
              </button>
            }
            items={() => menuFor(card)}
          />
          <span className="ml-auto min-w-0 truncate text-[0.8em] text-dim" title={card.stats.lastCopiedAt ? L.dateTime(card.stats.lastCopiedAt) : undefined}>
            {card.stats.copyCount ? `${L.copies(card.stats.copyCount)} ` : ''}
            {card.stats.lastCopiedAt ? L.relative(card.stats.lastCopiedAt) : L.edited(L.relative(card.updatedAt))}
          </span>
        </footer>
      </div>
    </article>
  );
});
