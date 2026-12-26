import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { changelog, entriesSince, formatChangelogDate, latestChangelogKey, whatsNewDecision } from './changelog';

describe('changelog content', () => {
  it('has unique keys, both languages and no empty entries', () => {
    const keys = changelog.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeGreaterThan(0);
    for (const e of changelog) {
      expect(e.key).toMatch(/^\d{4}-\d{2}-[a-z0-9-]+$/);
      expect(e.date).toMatch(/^\d{4}-\d{2}$/);
      for (const lang of ['en', 'id'] as const) {
        expect(e[lang].title.trim()).not.toBe('');
        expect(e[lang].items.length).toBeGreaterThan(0);
        for (const item of e[lang].items) expect(item).not.toMatch(/[\u2013\u2014]/);
      }
    }
  });

  it('is in date order, newest first, and CHANGELOG.md is generated from it', async () => {
    const dates = changelog.map((e) => e.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    // @ts-expect-error plain ESM script without a declaration file
    const { renderChangelog } = (await import('../../scripts/changelog.mjs')) as {
      renderChangelog: (l: unknown) => string;
    };
    const md = fs.readFileSync(path.resolve(__dirname, '../../CHANGELOG.md'), 'utf8');
    expect(md).toBe(renderChangelog(changelog));
  });
});

describe('entriesSince and whatsNewDecision', () => {
  it('returns what the device has not seen yet', () => {
    expect(entriesSince(undefined)).toHaveLength(changelog.length);
    expect(entriesSince(latestChangelogKey)).toHaveLength(0);
    expect(entriesSince(changelog[1]!.key)).toEqual([changelog[0]]);
    expect(entriesSince('no-such-key')).toHaveLength(changelog.length);
  });

  it('records silently on a new device and announces after an update', () => {
    expect(whatsNewDecision(undefined, 'b')).toBe('record');
    expect(whatsNewDecision('b', 'b')).toBe('nothing');
    expect(whatsNewDecision('a', 'b')).toBe('announce');
    expect(whatsNewDecision('a', '')).toBe('nothing');
  });

  it('announces on a device that stored settings before the changelog existed', () => {
    expect(whatsNewDecision(undefined, 'b', true)).toBe('announce');
    expect(whatsNewDecision(undefined, 'b', false)).toBe('record');
    expect(whatsNewDecision('b', 'b', true)).toBe('nothing');
  });

  it('formats the month in the interface language', () => {
    expect(formatChangelogDate('2026-09', 'en')).toBe('September 2026');
    expect(formatChangelogDate('2026-09', 'id')).toBe('September 2026');
    expect(formatChangelogDate('2026-01', 'id')).toBe('Januari 2026');
    expect(formatChangelogDate('bad', 'en')).toBe('bad');
  });
});
