import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { cards, collectConsoleErrors } from './helpers';

/**
 * B10: a new build is announced by the in-app banner, never by `window.confirm()`, and what the user typed
 * survives the reload. The app is served by a small static server owned by this file, so that `sw.js` can change
 * between two "builds" without touching the shared preview server used by the other specs.
 *
 * Chrome looks for a new worker by itself about a second after every page load (the registration call on boot
 * schedules it), so the second build is found by loading a page, which is also how users meet it.
 */
const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

/** The second build differs from the first only by this tail, which lets the page ask the worker which build it is. */
const BUILD_2_TAIL = `
self.addEventListener('message', (event) => {
  if (event.data === 'boxy-e2e-build' && event.ports[0]) event.ports[0].postMessage(2);
});
`;

let server: http.Server;
let origin = '';
let build = 1;

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    let file = path.join(DIST, decodeURIComponent(url.pathname));
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
      file = path.join(DIST, 'index.html');
    let body: Buffer | string = fs.readFileSync(file);
    if (url.pathname === '/sw.js' && build === 2) body = body.toString('utf8') + BUILD_2_TAIL;
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test.beforeEach(() => {
  build = 1;
});

/** Which build the controlling worker is; `1` when it is the original worker (it does not answer). */
async function controllerBuild(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const controller = navigator.serviceWorker.controller;
        if (!controller) return resolve(0);
        const channel = new MessageChannel();
        const timer = setTimeout(() => resolve(1), 1500);
        channel.port1.onmessage = (event) => {
          clearTimeout(timer);
          resolve(Number(event.data));
        };
        controller.postMessage('boxy-e2e-build', [channel.port2]);
      }),
  );
}

const banner = (page: Page) => page.getByRole('status').filter({ hasText: 'A new build of Boxy is ready.' });

/** Onboards on build 1 and returns once the page is controlled by the first worker. */
async function startOnBuild1(page: Page): Promise<{ errors: string[]; confirmCalls: () => number }> {
  const errors = collectConsoleErrors(page);
  let confirms = 0;
  page.on('dialog', (dialog) => {
    confirms++;
    void dialog.dismiss();
  });
  await page.goto(`${origin}/`);
  await page.waitForURL('**/onboarding');
  await page.getByRole('button', { name: /^Next$/ }).click();
  await page.getByRole('button', { name: /Start with a Starter Pack/ }).click();
  await page.getByRole('button', { name: /^Next$/ }).click();
  await page.getByRole('button', { name: /Start using Boxy/ }).click();
  await page.waitForURL('**/b/**');
  await expect(cards(page).first()).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  // The worker does not claim the page it was installed from (clientsClaim is off); the next load is controlled.
  await page.goto(`${origin}/`);
  await page.waitForURL('**/b/**');
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 15_000 })
    .toBe(true);
  expect(await controllerBuild(page)).toBe(1);
  return { errors, confirmCalls: () => confirms };
}

test('a new build is announced by the banner, not by confirm(); Later hides it and About keeps the offer', async ({
  page,
}) => {
  const { errors, confirmCalls } = await startOnBuild1(page);

  // Still on build 1: checking by hand says so and shows no banner.
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('link', { name: 'About' }).click();
  await page.waitForURL('**/settings/about');
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await expect(page.getByText('You are on the latest build.')).toBeVisible();
  await expect(banner(page)).toHaveCount(0);

  // Build 2 is deployed; the next load finds it.
  build = 2;
  await page.goto(`${origin}/settings/about`);
  await expect(banner(page)).toBeVisible({ timeout: 20_000 });
  await expect(banner(page).getByRole('button', { name: 'Reload' })).toBeVisible();
  expect(confirmCalls()).toBe(0);

  // "Later" hides the banner for this visit; the About section still offers the reload.
  await banner(page).getByRole('button', { name: 'Later' }).click();
  await expect(banner(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check for updates' })).toHaveCount(0);
  expect(await controllerBuild(page)).toBe(1);
  expect(errors).toEqual([]);
});

test('Reload keeps what was being typed and hands the page to the new worker', async ({ page }) => {
  const { errors, confirmCalls } = await startOnBuild1(page);

  build = 2;
  await page.goto(`${origin}/`);
  await page.waitForURL('**/b/**');
  await expect(banner(page)).toBeVisible({ timeout: 20_000 });

  // Type a title and reload straight away: the write must be flushed before the page goes.
  await cards(page)
    .first()
    .getByRole('button', { name: /^Edit$/ })
    .click();
  const title = page.getByLabel('Title');
  await expect(title).toBeVisible();
  await title.fill('Kept through the update');
  await page.evaluate(() => {
    (window as Window & { __beforeReload?: boolean }).__beforeReload = true;
  });
  await banner(page).getByRole('button', { name: 'Reload' }).click();
  await page.waitForFunction(() => !(window as Window & { __beforeReload?: boolean }).__beforeReload, undefined, {
    timeout: 20_000,
  });

  await expect(page.getByLabel('Title')).toHaveValue('Kept through the update', { timeout: 15_000 });
  await expect.poll(() => controllerBuild(page), { timeout: 15_000 }).toBe(2);
  await expect(banner(page)).toHaveCount(0);
  expect(confirmCalls()).toBe(0);
  expect(errors).toEqual([]);
});
