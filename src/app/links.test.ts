// The docs page lives in legacy-site/docs (served by GitHub Pages). These tests keep it in step with the app:
// every anchor the app links to exists, and every operator, variable, filter, formula and shortcut is documented.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DOCS_SECTIONS, DOCS_URL, ISSUES_URL, REPO_URL, docsUrl } from './links';
import { OPERATORS, SORT_VALUES } from '@/core/query';
import { BUILTINS, FILTER_NAMES } from '@/core/template';
import { FORMULA_REGEX } from '@/core/formula';
import { SHORTCUTS } from '@/components/shell/ShortcutList';

const html = readFileSync(resolve(__dirname, '../../legacy-site/docs/index.html'), 'utf8');
const text = html.replace(/<[^>]+>/g, '');

describe('docs links', () => {
  it('builds section urls from the one docs address', () => {
    expect(docsUrl()).toBe(DOCS_URL);
    expect(docsUrl('search')).toBe(`${DOCS_URL}#search`);
    expect(ISSUES_URL.startsWith(REPO_URL)).toBe(true);
  });

  it('has every section the app links to, in order', () => {
    const ids = [...html.matchAll(/<section id="([a-z]+)">/g)].map((m) => m[1]);
    expect(ids).toEqual([...DOCS_SECTIONS]);
    for (const id of DOCS_SECTIONS) expect(html).toContain(`href="#${id}"`);
  });

  it('points at the app and the repository and loads nothing from the network', () => {
    expect(html).toContain('href="https://boxy.sadid.my.id/"');
    expect(html).toContain(`href="${REPO_URL}"`);
    expect(html).toContain(`href="${ISSUES_URL}"`);
    expect(html).not.toMatch(/<(script|link[^>]+stylesheet)/);
    expect(html).not.toMatch(/(src|href)="https?:\/\/[^"]+\.(js|css|woff2?|png|jpg|svg)"/);
    expect(html).toContain('<meta name="viewport"');
  });
});

describe('docs content', () => {
  it('documents every query operator and sort value', () => {
    for (const op of OPERATORS) expect(html, op).toMatch(new RegExp(`<code>${op}:[^<]*</code>`));
    for (const sort of SORT_VALUES) expect(text, sort).toContain(sort);
    expect(html).toContain('<code>in:trash</code>');
    expect(html).toContain('<code>-token</code>');
  });

  it('documents every template variable and filter', () => {
    for (const name of BUILTINS) expect(html, name).toContain(`<code>${name}</code>`);
    for (const f of FILTER_NAMES) expect(html, f).toMatch(new RegExp(`<code>${f}[:<]`));
    expect(html).toContain('<code>global:name</code>');
    expect(html).toContain('<code>counter:name</code>');
  });

  it('documents every table formula', () => {
    const names = FORMULA_REGEX.source.match(/^\^\(([a-z|]+)\)/)?.[1]?.split('|') ?? [];
    expect(names.length).toBeGreaterThan(10);
    for (const name of names) expect(html, name).toContain(`<code>${name}</code>`);
    expect(html).toContain('<code>name//range</code>');
  });

  it('documents every keyboard shortcut', () => {
    const rows = [...html.matchAll(/<tr><td>(.*?)<\/td>/g)].map((m) => (m[1] ?? '').replace(/<[^>]+>/g, ''));
    for (const s of SHORTCUTS) {
      const keys = s.keys.replace(/^Cmd/, 'Ctrl');
      expect(
        rows.some((r) => r.includes(keys)),
        keys,
      ).toBe(true);
    }
  });
});
