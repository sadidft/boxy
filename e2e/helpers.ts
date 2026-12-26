import { expect, type Page } from '@playwright/test';

/** Completes onboarding with every Starter Pack selected and lands on the first Box. */
/**
 * WebKit lets automation write to the clipboard but not read it back (`readText` throws NotAllowedError), so under
 * WebKit the page gets a wrapper that forwards every write to the real clipboard (native paste keeps working) and
 * remembers the last plain text for `readText`. Chromium has permissions and Firefox's test build allows both, so
 * they keep the real one.
 */
export async function stubClipboardIfNeeded(page: Page): Promise<void> {
  if (page.context().browser()?.browserType().name() !== 'webkit') return;
  await page.addInitScript(() => {
    const real = navigator.clipboard;
    let store = '';
    const clipboard = {
      writeText: async (text: string) => {
        store = String(text);
        await real.writeText(text).catch(() => undefined);
      },
      readText: async () => store,
      write: async (items: ClipboardItem[]) => {
        for (const item of items) {
          if (item.types.includes('text/plain')) store = await (await item.getType('text/plain')).text();
        }
        await real.write(items).catch(() => real.writeText(store));
      },
    };
    Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
  });
}

/** Paste `text` as the user would: it goes to the clipboard, then Ctrl+V raises the native `paste` event. */
export async function pasteText(page: Page, text: string): Promise<void> {
  await page.evaluate((t) => navigator.clipboard.writeText(t), text);
  await page.keyboard.press('Control+v');
}

/** Number of Cards in the grid once it has rendered; a bare `count()` right after a navigation can read 0. */
export async function cardCount(page: Page): Promise<number> {
  await expect(cards(page).first()).toBeVisible();
  return cards(page).count();
}

export async function onboardWithPacks(page: Page, packs: 'all' | 'default' = 'all'): Promise<void> {
  await stubClipboardIfNeeded(page);
  await page.goto('/');
  await page.waitForURL('**/onboarding');
  await page.getByRole('button', { name: /^Next$/ }).click();
  await page.getByRole('button', { name: /Start with a Starter Pack/ }).click();
  if (packs === 'all') {
    const boxes = page.locator('input[type=checkbox]');
    const n = await boxes.count();
    for (let i = 0; i < n; i++) if (!(await boxes.nth(i).isChecked())) await boxes.nth(i).check();
  }
  await page.getByRole('button', { name: /^Next$/ }).click();
  await page.getByRole('button', { name: /Start using Boxy/ }).click();
  await page.waitForURL('**/b/**');
  await expect(page.locator('[role=list] article').first()).toBeVisible();
}

/**
 * Waits until no list is still writing a reorder: a dropped item shows its new place at once, the list stays
 * `aria-busy` until the write (IndexedDB included) resolved, and only then is a reload safe.
 */
export const settled = (page: Page) => expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

export const railBox = (page: Page, name: string) =>
  page.locator('nav[aria-label="Boxes"]').locator(`a[aria-label="${name}"]`);
export const tabLink = (page: Page, name: string | RegExp) =>
  page.locator('a[href*="/t/"]').filter({ hasText: name }).first();
export const cards = (page: Page) => page.locator('[role=list] article');

/** The Card text editor (CodeMirror). Use `fill` and `pressSequentially` on it; read it with `editorText`. */
export const editorBody = (page: Page) => page.getByTestId('card-editor').locator('.cm-content');

/** Exact document text of the editor (innerText doubles blank lines, textContent drops them). */
export const editorText = (page: Page) =>
  editorBody(page).evaluate((el) =>
    Array.from(el.querySelectorAll('.cm-line'))
      .map((line) => line.textContent ?? '')
      .join('\n'),
  );

export function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

/** Clicks somewhere neutral so global shortcuts (not an input) receive the next key press. */
export async function blurInputs(page: Page): Promise<void> {
  await page.locator('body').click({ position: { x: 700, y: 600 } });
}

/**
 * Accepts the highlighted CodeMirror completion. The editor ignores Enter for 75 ms after the list opens or
 * changes (`interactionDelay`, a guard against accidental acceptance); scripted keys can land inside that window
 * on a slow runner, which a person never does.
 */
export async function acceptCompletion(page: Page): Promise<void> {
  await page.waitForTimeout(150);
  await page.keyboard.press('Enter');
}
