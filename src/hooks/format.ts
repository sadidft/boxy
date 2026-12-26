import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '@/app/settings-store';

/**
 * Intl formatters are costly to construct (locale data is loaded each time) and every Card in a grid formats a date,
 * so they are shared per locale instead of being built per component or per call.
 */
const formatterCache = new Map<string, { dateTime: Intl.DateTimeFormat; date: Intl.DateTimeFormat; number: Intl.NumberFormat; relative: Intl.RelativeTimeFormat }>();
export function formattersFor(locale: string) {
  let f = formatterCache.get(locale);
  if (!f) {
    f = {
      dateTime: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }),
      date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }),
      number: new Intl.NumberFormat(locale),
      relative: new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'narrow' }),
    };
    formatterCache.set(locale, f);
  }
  return f;
}

export function formatRelative(ts: number | undefined, locale: string, now = Date.now(), neverLabel = 'never', justNowLabel = 'just now'): string {
  if (!ts) return neverLabel;
  const diff = ts - now;
  const abs = Math.abs(diff);
  const rtf = formattersFor(locale).relative;
  if (abs < 45_000) return justNowLabel;
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), 'minute');
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), 'hour');
  if (abs < 30 * 86_400_000) return rtf.format(Math.round(diff / 86_400_000), 'day');
  if (abs < 365 * 86_400_000) return rtf.format(Math.round(diff / (30 * 86_400_000)), 'month');
  return rtf.format(Math.round(diff / (365 * 86_400_000)), 'year');
}

export function formatBytes(bytes: number, locale: string): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: i === 0 ? 0 : 1 }).format(v)} ${units[i]}`;
}

export function useFormat() {
  const locale = useSettings((s) => s.locale);
  const { t } = useTranslation();
  return useMemo(() => {
    const f = formattersFor(locale);
    return {
      locale,
      dateTime: (ts: number) => f.dateTime.format(ts),
      date: (ts: number) => f.date.format(ts),
      number: (n: number) => f.number.format(n),
      relative: (ts: number | undefined) => formatRelative(ts, locale, Date.now(), t('common.never'), t('common.justNow')),
      bytes: (b: number) => formatBytes(b, locale),
    };
  }, [locale, t]);
}

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform ?? '');
export const modKey = isMac ? 'Cmd' : 'Ctrl';
export const altKey = isMac ? 'Option' : 'Alt';
