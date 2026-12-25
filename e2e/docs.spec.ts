import { expect, test } from '@playwright/test';
import { collectConsoleErrors, onboardWithPacks } from './helpers';

/** The docs live outside the app (GitHub Pages); the app has three ways in, all pointing at the one address. */
const DOCS = 'https://sadidft.github.io/boxy/docs/';

test.describe('docs entry points', () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = collectConsoleErrors(page);
    await onboardWithPacks(page);
  });
  test.afterEach(() => expect(errors).toEqual([]));

  test('About, the shortcut list and >docs all open the docs in a new tab', async ({ page, context }) => {
    await page.goto('/settings/about');
    const row = page.locator('.settings-row', { hasText: 'Docs' });
    const link = row.getByRole('link', { name: 'Open' });
    await expect(link).toHaveAttribute('href', DOCS);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);

    await page.keyboard.press('Escape');
    await page.keyboard.press('?');
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'Full docs' })).toHaveAttribute('href', `${DOCS}#shortcuts`);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // The palette command opens a new tab at the same address; the sandbox has no network, so only the URL is checked.
    await context.route('https://sadidft.github.io/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<title>stub</title>' }),
    );
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox').fill('>docs');
    const popup = context.waitForEvent('page');
    await page.getByRole('option', { name: 'Open the docs' }).click();
    const docsPage = await popup;
    await docsPage.waitForLoadState();
    expect(docsPage.url()).toBe(DOCS);
    await docsPage.close();
  });
});
