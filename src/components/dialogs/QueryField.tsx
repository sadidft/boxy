import { useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { lintQuery, parseQuery, type QueryIssue } from '@/core/query';
import { labelColors } from '@/styles/tokens';
import type { Tab } from '@/data/types';
import { Icon } from '@/components/ui/Icon';

/** The query behind a Smart Tab: one input, live issues underneath and chips for the common operators. */
export function QueryField({
  value,
  onChange,
  tabs,
  count,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  tabs: Tab[];
  /** Cards matching right now, when the caller can count them. */
  count?: number;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const issues = useMemo(
    () => lintQuery(parseQuery(value), { tabs: tabs.filter((x) => x.kind !== 'smart'), scope: 'box' }),
    [value, tabs],
  );
  const errors = issues.filter((i) => i.level === 'error');

  const append = (token: string) => {
    const base = value.trimEnd();
    onChange(base ? `${base} ${token}` : token);
  };
  const suggestions: { token: string; label: string }[] = [
    { token: 'is:pinned', label: t('smart.chipPinned') },
    { token: 'has:vars', label: t('smart.chipVars') },
    { token: 'is:recent', label: t('smart.chipRecent') },
    { token: 'type:table', label: t('smart.chipTables') },
    { token: 'sort:copied', label: t('smart.chipMostCopied') },
    { token: 'updated:7d', label: t('smart.chipUpdatedWeek') },
  ];

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <div
          className="flex h-[var(--control-h)] min-w-0 flex-1 items-center gap-2 rounded-control border border-line-strong bg-surface px-2.5 focus-within:border-accent"
          data-invalid={errors.length ? 'true' : undefined}
        >
          <Icon name="sparkles" size={14} className="shrink-0 text-accent" />
          <input
            id={id}
            className="min-w-0 flex-1 bg-transparent font-ui outline-none placeholder:text-dim"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={t('smart.queryPlaceholder')}
            aria-label={t('smart.query')}
            spellCheck={false}
            autoComplete="off"
            autoFocus={autoFocus}
            aria-invalid={errors.length ? true : undefined}
            aria-describedby={`${id}-issues`}
            maxLength={500}
          />
        </div>
        {count !== undefined ? (
          <span className="shrink-0 rounded-full bg-surface2 px-2 text-[0.85em] text-muted" aria-live="polite">
            {t('common.cards', { count })}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-1">
        {suggestions.map((s) => (
          <button
            key={s.token}
            type="button"
            className="chip"
            style={{ paddingInline: 8, fontSize: '0.8em' }}
            onClick={() => append(s.token)}
            data-on={value.includes(s.token) ? 'true' : undefined}
          >
            {s.label}
          </button>
        ))}
      </div>
      <ul id={`${id}-issues`} className="space-y-0.5 text-[0.85em]" aria-live="polite">
        {issues.length === 0 ? (
          <li className="text-dim">{value.trim() ? t('smart.queryOk') : t('smart.queryEmpty')}</li>
        ) : (
          issues.map((i, n) => (
            <li
              key={n}
              className={i.level === 'error' ? 'text-danger' : i.level === 'warning' ? 'text-accent2' : 'text-muted'}
            >
              <code className="var">{i.token}</code> {queryIssueText((k, o) => t(k, o ?? {}), i)}
            </li>
          ))
        )}
      </ul>
      <details className="text-[0.85em] text-muted">
        <summary className="cursor-pointer select-none text-accent">{t('smart.syntaxTitle')}</summary>
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-ui">
          {(
            [
              ['word "a phrase"', t('smart.synWords')],
              ['#tag  -#tag', t('smart.synTags')],
              ['type:text  type:table', t('smart.synType')],
              ['is:pinned  has:vars  is:recent', t('smart.synFlags')],
              [`label:${labelColors.slice(0, 3).join('|')}...`, t('smart.synLabel')],
              ['in:"Tab name"', t('smart.synTab')],
              ['created:7d  updated:2w  copied:3m', t('smart.synWindow')],
              ['before:2026-01  after:2025-06-15', t('smart.synBound')],
              ['in:trash', t('smart.synTrash')],
              ['sort:title  sort:copied  limit:20', t('smart.synSort')],
            ] as [string, string][]
          ).map(([k, v]) => (
            <div key={k} className="contents">
              <dt>
                <code className="var">{k}</code>
              </dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}

/** Human text for a query issue; shared with the Search page. */
export function queryIssueText(t: (k: string, o?: Record<string, unknown>) => string, i: QueryIssue): string {
  switch (i.code) {
    case 'unknownValue':
      return t('smart.issueUnknownValue', { values: i.detail });
    case 'unknownWindow':
      return t('smart.issueUnknownWindow', { values: i.detail });
    case 'badLimit':
      return t('smart.issueBadLimit', { max: i.detail });
    case 'sortTwice':
      return t('smart.issueSortTwice');
    case 'emptyOperator':
      return t('smart.issueEmptyOperator', { op: i.detail });
    case 'asText':
      return t('smart.issueAsText');
    case 'unknownTab':
      return t('smart.issueUnknownTab', { name: i.detail });
    case 'boxNotHere':
      return t('smart.issueBoxNotHere');
    case 'unknownDate':
      return t('smart.issueUnknownDate', { values: i.detail });
    case 'trashNotHere':
      return t('smart.issueTrashNotHere');
    default:
      return '';
  }
}
