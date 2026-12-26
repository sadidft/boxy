import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(resolve(__dirname, '../../', file), 'utf8');

/**
 * Production serves `script-src 'self'` plus a hash for the one inline script (the theme bootstrap in index.html).
 * Any edit to that script, even whitespace, changes the hash and would silently bring back the theme flash and a
 * console error on every page load (regression A20), so the two files are checked against each other here.
 */
describe('content security policy', () => {
  const csp = (
    JSON.parse(read('vercel.json')) as { headers: { source: string; headers: { key: string; value: string }[] }[] }
  ).headers
    .find((h) => h.source === '/(.*)')!
    .headers.find((h) => h.key === 'Content-Security-Policy')!.value;
  const scriptSrc = /script-src ([^;]+)/.exec(csp)![1]!;

  it('allows every inline script of index.html by hash', () => {
    const inline = [...read('index.html').matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
      (m) => m[1]!,
    );
    expect(inline.length).toBeGreaterThan(0);
    for (const body of inline) {
      const hash = `'sha256-${createHash('sha256').update(body).digest('base64')}'`;
      expect(scriptSrc.split(/\s+/)).toContain(hash);
    }
  });

  it('stays strict otherwise', () => {
    expect(scriptSrc).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(csp).toMatch(/object-src 'none'/);
    expect(csp).toMatch(/frame-ancestors 'none'/);
  });
});
