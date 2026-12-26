// Performance check with ten thousand Cards (masterplan item 12). Not part of CI: it drives a real Chromium
// against a running preview and prints wall clock numbers for this machine.
//
//   npx vite build && npx vite preview --port 4173     (in another terminal)
//   node scripts/perf-10k.mjs [--origin http://localhost:4173] [--profile /tmp/boxy-perf-profile] [--cards 8000,2000]
//
// The first run creates the profile: onboarding, export, a "Perf" Box with two Tabs multiplied from the starter
// Card, import. Later runs reuse the profile. Measured: import time (first run), reload until the first Card of
// the big Tab is on screen, long tasks while scrolling (120 px steps, viewport jumps, flings) and while typing in
// a Card of the big Tab with autosave on.
import fs from 'node:fs';
import { chromium } from '@playwright/test';
import { generateNKeysBetween } from 'fractional-indexing';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const ORIGIN = arg('origin', 'http://localhost:4173');
const PROFILE = arg('profile', '/tmp/boxy-perf-profile');
const [N_BULK, N_MORE] = arg('cards', '8000,2000').split(',').map(Number);
const SEED = `${PROFILE}-seed.json`;
const fresh = !fs.existsSync(PROFILE);

const ctx = await chromium.launchPersistentContext(PROFILE, {
  viewport: { width: 1360, height: 860 },
  serviceWorkers: 'block',
  permissions: ['clipboard-read', 'clipboard-write'],
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 160)));
const cards = () => page.locator('[role=list] article');
const results = [];
const report = (what, value) => {
  results.push([what, value]);
  console.log(`${what.padEnd(44)} ${value}`);
};

/** Long tasks (ms) recorded in the page while `run` executes. */
async function longTasks(run) {
  await page.evaluate(() => {
    const g = globalThis;
    g.__lt = [];
    g.__obs = new PerformanceObserver((l) => l.getEntries().forEach((e) => g.__lt.push(Math.round(e.duration))));
    g.__obs.observe({ type: 'longtask' });
  });
  await run();
  await page.waitForTimeout(500);
  const lt = await page.evaluate(() => {
    const g = globalThis;
    g.__obs.disconnect();
    return g.__lt;
  });
  return `${lt.length} long task(s), max ${Math.max(0, ...lt)} ms, sum ${lt.reduce((a, b) => a + b, 0)} ms`;
}

if (fresh) {
  await page.goto(`${ORIGIN}/`);
  await page.waitForURL('**/onboarding');
  await page.getByRole('button', { name: /^Next$/ }).click();
  await page.getByRole('button', { name: /Start with a Starter Pack/ }).click();
  await page.getByRole('button', { name: /^Next$/ }).click();
  await page.getByRole('button', { name: /Start using Boxy/ }).click();
  await page.waitForURL('**/b/**');
  await cards().first().waitFor();

  await page.goto(`${ORIGIN}/settings/import-export`);
  const everything = page.getByRole('group', { name: 'Everything' });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    everything.getByRole('button', { name: /^JSON/ }).click(),
  ]);
  const exported = `${PROFILE}-export.json`;
  await download.saveAs(exported);
  const exp = JSON.parse(fs.readFileSync(exported, 'utf8'));
  const textCard = exp.cards.find((c) => c.type === 'text');
  const tabProto = exp.tabs[0];
  const boxProto = exp.boxes[0];

  const ulid = () => {
    const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    let s = '';
    for (let i = 0; i < 26; i++) s += A[Math.floor(Math.random() * 32)];
    return s;
  };
  const now = Date.now();
  const boxId = ulid();
  const tab = (name, order) => {
    const t = {
      ...tabProto,
      id: ulid(),
      boxId,
      name,
      icon: 'layers',
      pinned: false,
      order,
      kind: 'manual',
      createdAt: now,
      updatedAt: now,
    };
    delete t.smartQuery;
    return t;
  };
  const tabs = [tab('Bulk', 'a0'), tab('More', 'a1')];
  const words = [
    'invoice',
    'refund',
    'shipping',
    'thanks',
    'delay',
    'promo',
    'stock',
    'tracking',
    'address',
    'warranty',
  ];
  const mk = (i, tabId, order) => ({
    ...textCard,
    id: ulid(),
    boxId,
    tabId,
    title: `Perf card ${i} ${words[i % 10]}`,
    body: {
      md:
        `Hello {{name|default:there}}, this is ${words[i % 10]} message number ${i}.\n\nOrder {{order}} ships on {{date+${i % 7}}}. ` +
        'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(1 + (i % 4)),
    },
    tags: [words[i % 10], i % 3 ? 'perf' : 'bulk'],
    pinned: i % 500 === 0,
    order,
    label: i % 7 === 0 ? 'amber' : undefined,
    quickSlot: undefined,
    vars: {},
    stats: { copyCount: i % 11, openCount: 0 },
    rev: 1,
    createdAt: now - i * 60000,
    updatedAt: now - i * 30000,
  });
  const k1 = generateNKeysBetween(null, null, N_BULK);
  const k2 = generateNKeysBetween(null, null, N_MORE);
  const bulk = [...k1.map((k, i) => mk(i, tabs[0].id, k)), ...k2.map((k, i) => mk(N_BULK + i, tabs[1].id, k))];
  const seed = {
    ...exp,
    boxes: [
      ...exp.boxes,
      {
        ...boxProto,
        id: boxId,
        name: 'Perf',
        icon: 'zap',
        color: 'violet',
        order: 'zz',
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
    ],
    tabs: [...exp.tabs, ...tabs],
    cards: [...exp.cards, ...bulk],
    revisions: [],
  };
  delete seed._meta.sha256;
  fs.writeFileSync(SEED, JSON.stringify(seed));
  report('seed', `${(fs.statSync(SEED).size / 1e6).toFixed(1)} MB, ${bulk.length} Cards in Box "Perf"`);

  const t0 = Date.now();
  await page.locator('input[type=file]').setInputFiles(SEED);
  await page.getByRole('button', { name: /^Import$/ }).click();
  await page.getByText('Import finished').first().waitFor({ timeout: 600000 });
  report('import (merge)', `${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

// Open the big Tab once, then let the index heal pass of a first open settle before timing reloads.
await page.goto(`${ORIGIN}/`);
await page.locator('nav[aria-label="Boxes"] a[aria-label="Perf"]').click();
await page.waitForURL(/\/t\//);
await cards().first().waitFor({ timeout: 120000 });
const url = page.url();
await page.waitForTimeout(8000);

for (let i = 0; i < 2; i++) {
  const t0 = Date.now();
  await page.goto(url);
  await cards().first().waitFor({ timeout: 120000 });
  report(`reload ${i + 1}: first Card of ${N_BULK} on screen`, `${Date.now() - t0} ms`);
  await page.waitForTimeout(3000);
}

await page.mouse.move(600, 500);
const wheel = (delta, steps, pause) => async () => {
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, delta);
    await page.waitForTimeout(pause);
  }
};
report('scroll: 30 steps of 120 px', await longTasks(wheel(120, 30, 50)));
report('scroll: 6 viewport jumps (860 px)', await longTasks(wheel(860, 6, 300)));
report('scroll: 4 flings (3000 px)', await longTasks(wheel(3000, 4, 600)));
report('mounted Cards after scrolling', String(await cards().count()));

await page.mouse.wheel(0, -20000);
await page.waitForTimeout(1500);
await cards().first().dblclick();
const body = page.getByTestId('card-editor').locator('.cm-content');
await body.waitFor({ timeout: 30000 });
await body.click();
await page.keyboard.press('End');
await page.waitForTimeout(1500);
report(
  'typing: 35 characters with autosave',
  await longTasks(async () => {
    for (const ch of 'hello there, this is a typing test!') {
      await page.keyboard.type(ch);
      await page.waitForTimeout(120);
    }
    await page.waitForTimeout(1500);
  }),
);
await page.keyboard.press('Escape');
await page.waitForTimeout(1500);

console.log(errors.length ? `page errors: ${errors.join(' | ')}` : 'no page errors');
await ctx.close();
