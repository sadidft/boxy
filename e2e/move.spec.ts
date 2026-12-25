import { expect, test } from '@playwright/test';
import { cards, collectConsoleErrors, onboardWithPacks, railBox, tabLink } from './helpers';

/** Moving Cards across Boxes: from the Card menu, from the bulk bar, and with `>move to` while a Card is open. */
test.describe('move across Boxes', () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = collectConsoleErrors(page);
    await onboardWithPacks(page);
  });
  test.afterEach(() => {
    expect(errors, 'no console errors').toEqual([]);
  });

  test('the Card menu offers another Box; the move reports, undoes, and lands in the chosen Tab', async ({ page }) => {
    await railBox(page, 'Email replies').click();
    await page.waitForURL(/\/t\//);
    const first = cards(page).first();
    await expect(first).toBeVisible();
    const before = await cards(page).count();
    const title = (await first.locator('h3').innerText()).trim();
    await first.hover();
    await first.getByRole('button', { name: /More/ }).click();
    await page.getByRole('menuitem', { name: /^Move to$/ }).hover();
    await page.getByRole('menuitem', { name: 'Another Box' }).click();

    const dialog = page.getByRole('dialog', { name: 'Move Card to' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('searchbox', { name: 'Filter Boxes and Tabs' }).fill('templ');
    await expect(dialog.getByRole('button', { name: /^Meeting follow-up \/ Templates$/ })).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Email replies/ })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Meeting follow-up / Templates' }).click();

    const toast = page.getByRole('status').filter({ hasText: '1 Card moved to Meeting follow-up / Templates' });
    await expect(toast).toBeVisible();
    await expect(cards(page)).toHaveCount(before - 1);
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect(cards(page)).toHaveCount(before);
    await expect(cards(page).locator('h3').filter({ hasText: title })).toHaveCount(1);

    // Move again, follow it to the target Tab and find it there with its text intact.
    await first.hover();
    await first.getByRole('button', { name: /More/ }).click();
    await page.getByRole('menuitem', { name: /^Move to$/ }).hover();
    await page.getByRole('menuitem', { name: 'Another Box' }).click();
    await page
      .getByRole('dialog', { name: 'Move Card to' })
      .getByRole('button', { name: 'Meeting follow-up / Templates' })
      .click();
    await expect(cards(page)).toHaveCount(before - 1);
    await railBox(page, 'Meeting follow-up').click();
    await tabLink(page, /Templates/).click();
    await expect(cards(page).locator('h3').filter({ hasText: title })).toHaveCount(1);
  });

  test('the bulk bar moves a selection to another Box in one step', async ({ page }) => {
    await railBox(page, 'Shell and Git').click();
    await page.waitForURL(/\/t\//);
    await cards(page)
      .nth(0)
      .click({ modifiers: ['Control'] });
    await cards(page)
      .nth(1)
      .click({ modifiers: ['Control'] });
    const bar = page.getByRole('toolbar', { name: /2 selected/ });
    await bar.getByRole('button', { name: /^Move to$/ }).click();
    await page.getByRole('menuitem', { name: 'Another Box' }).click();
    const dialog = page.getByRole('dialog', { name: 'Move 2 Cards to' });
    await expect(dialog.getByText('(this Box)')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Shell and Git / Shell' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Shell and Git / Git' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Email replies / Replies' }).click();
    await expect(page.getByText('2 Cards moved to Email replies / Replies').first()).toBeVisible();
    await expect(page.getByRole('toolbar', { name: /selected/ })).toHaveCount(0);
    await railBox(page, 'Email replies').click();
    await expect(cards(page)).toHaveCount(6);
  });

  test('>move to in the palette moves the open Card and follows it to its new address', async ({ page }) => {
    await railBox(page, 'Email replies').click();
    await page.waitForURL(/\/t\//);
    const first = cards(page).first();
    const title = (await first.locator('h3').innerText()).trim();
    await first.dblclick();
    await expect(page.locator('input[aria-label="Title"]')).toHaveValue(title);
    const from = page.url();

    await page.keyboard.press('Control+k');
    await page.getByRole('combobox').fill('>move to');
    await page.getByRole('option', { name: /Move this Card to/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Move Card to' });
    await dialog.getByRole('button', { name: 'Shell and Git / Git' }).click();

    await expect(page.getByText(`1 Card moved to Shell and Git / Git`).first()).toBeVisible();
    await expect.poll(() => page.url()).not.toBe(from);
    await expect(page).toHaveURL(/\/c\//);
    await expect(page.locator('input[aria-label="Title"]')).toHaveValue(title);
    await page.keyboard.press('Escape');
    await expect(cards(page).locator('h3').filter({ hasText: title })).toHaveCount(1);
    await expect(page.getByRole('status').filter({ hasText: /not found|Error/ })).toHaveCount(0);
  });
});
