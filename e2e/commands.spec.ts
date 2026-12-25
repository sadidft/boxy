import { expect, test } from '@playwright/test';
import { cards, collectConsoleErrors, onboardWithPacks, railBox } from './helpers';

/** Quick capture and the context-aware palette commands. */
test.describe('commands', () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = collectConsoleErrors(page);
    await onboardWithPacks(page);
  });
  test.afterEach(() => {
    expect(errors, 'no console errors').toEqual([]);
  });

  test('quick capture files a Card into the Box and Tab on screen without leaving it', async ({ page }) => {
    // Straight after onboarding the Box list may still be loading; the defaults must follow it (regression A16).
    await page.keyboard.press('Control+Shift+n');
    const first = page.getByRole('dialog', { name: 'Quick capture' });
    await expect(first).toBeVisible();
    const landed = await page.locator('nav[aria-label="Boxes"] a[aria-current="page"]').getAttribute('aria-label');
    await expect(first.getByRole('combobox', { name: 'Box' }).locator('option:checked')).toHaveText(landed ?? '');
    await expect(first.getByRole('combobox', { name: 'Tab' }).locator('option:checked')).toHaveText(/./);
    await page.keyboard.press('Escape');
    await expect(first).toBeHidden();

    await railBox(page, 'Meeting follow-up').click();
    await page.waitForURL(/\/t\//);
    const url = page.url();
    await page.keyboard.press('Control+Shift+n');
    const dialog = page.getByRole('dialog', { name: 'Quick capture' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('combobox', { name: 'Box' }).locator('option:checked')).toHaveText(
      'Meeting follow-up',
    );
    await expect(dialog.getByRole('combobox', { name: 'Tab' }).locator('option:checked')).toHaveText('Templates');

    const text = dialog.getByLabel('Card text');
    await expect(text).toBeFocused();
    await text.fill('Call the venue\nAsk about parking and the projector.');
    await page.keyboard.press('Control+Enter');
    await expect(dialog).toBeHidden();
    const toast = page.getByRole('status').filter({ hasText: 'Saved to Meeting follow-up / Templates' });
    await expect(toast).toBeVisible();
    expect(page.url()).toBe(url);
    await expect(cards(page).filter({ hasText: 'Call the venue' })).toHaveCount(1);

    // "Open" on the toast lands in the new Card.
    await toast.getByRole('button', { name: 'Open' }).click();
    await expect(page).toHaveURL(/\/c\//);
    await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Call the venue');
  });

  test('palette commands switch the theme, jump to a Tab and export the current Box', async ({ page }) => {
    await railBox(page, 'Shell and Git').click();
    const run = async (query: string, name: RegExp) => {
      await page.keyboard.press('Control+k');
      await page.getByRole('combobox').fill(query);
      await page.getByRole('option', { name }).click();
    };

    await run('>theme: dark', /^Theme: Dark/);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await run('>theme', /^Theme: Light/);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    await run('>go to tab', /^Go to Tab: Shell/);
    await expect(page).toHaveURL(/\/t\//);
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox').fill('>go to tab');
    await expect(page.getByRole('option', { name: /^Go to Tab: Shell/ })).toContainText('current');
    await page.keyboard.press('Escape');

    const download = page.waitForEvent('download');
    await run('>export this box', /^Export this Box: Shell and Git/);
    expect((await download).suggestedFilename()).toMatch(/^boxy-box-Shell-and-Git-.*\.json$/);

    await run('>archive this box', /^Archive this Box: Shell and Git/);
    await expect(page.getByText(/"Shell and Git" archived/)).toBeVisible();
    await expect(railBox(page, 'Shell and Git')).toHaveCount(0);
  });
});
