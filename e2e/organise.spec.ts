import { expect, test } from '@playwright/test';
import { cards, collectConsoleErrors, onboardWithPacks, railBox, tabLink } from './helpers';

/** Multi-select with bulk actions, and per-card version history. */
test.describe('organise', () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = collectConsoleErrors(page);
    await onboardWithPacks(page);
  });
  test.afterEach(() => {
    expect(errors, 'no console errors').toEqual([]);
  });

  test('Ctrl-click and Shift-click select cards; the bulk bar pins, moves, trashes and undoes', async ({ page }) => {
    await railBox(page, 'Shell and Git').click();
    await expect(cards(page)).toHaveCount(3);
    const checked = page.locator('[role=list] article[data-checked=true]');

    await cards(page)
      .nth(0)
      .click({ modifiers: ['Control'] });
    await cards(page)
      .nth(2)
      .click({ modifiers: ['Shift'] });
    await expect(checked).toHaveCount(3);
    const bar = page.getByRole('toolbar', { name: /selected/ });
    await expect(bar).toContainText('3 selected');

    // Pin all three (one is pinned by the pack already), then undo from the toast.
    const pinned = page.locator('[role=list] article[data-pinned=true]');
    await expect(pinned).toHaveCount(1);
    await bar.getByRole('button', { name: /^Pin$/ }).click();
    await expect(page.getByText('3 Cards pinned').first()).toBeVisible();
    await expect(pinned).toHaveCount(3);
    await page
      .getByRole('button', { name: /^Undo$/ })
      .first()
      .click();
    await expect(pinned).toHaveCount(1);

    // Move two cards to the other tab of the same box; the selection shrinks to what stays.
    await page.keyboard.press('Escape');
    await expect(checked).toHaveCount(0);
    await cards(page)
      .nth(0)
      .click({ modifiers: ['Control'] });
    await cards(page)
      .nth(1)
      .click({ modifiers: ['Control'] });
    await bar.getByRole('button', { name: /^Move to Tab$/ }).click();
    await page.getByRole('menuitem', { name: /^Shell$/ }).click();
    await expect(page.getByText('2 Cards moved to Shell').first()).toBeVisible();
    await expect(cards(page)).toHaveCount(1);
    await tabLink(page, /Shell/).click();
    await expect(cards(page)).toHaveCount(5);
    await tabLink(page, /Git/).click();
    await expect(cards(page)).toHaveCount(1);

    // Trash the remaining card through the bar and bring it back with Undo.
    await cards(page).first().focus();
    await page.keyboard.press('Control+a');
    await expect(checked).toHaveCount(1);
    await bar.getByRole('button', { name: /^Move to Trash$/ }).click();
    await expect(page.getByText('1 Card moved to Trash').first()).toBeVisible();
    await expect(cards(page)).toHaveCount(0);
    await page
      .getByRole('button', { name: /^Undo$/ })
      .first()
      .click();
    await expect(cards(page)).toHaveCount(1);
  });

  test('bulk tags apply in one step and the checkbox toggles a single card', async ({ page }) => {
    await railBox(page, 'Shell and Git').click();
    const first = cards(page).first();
    await first.hover();
    await first.getByRole('checkbox').click();
    await expect(page.locator('[role=list] article[data-checked=true]')).toHaveCount(1);
    const bar = page.getByRole('toolbar', { name: /selected/ });
    await bar.getByRole('button', { name: /^Tags$/ }).click();
    await page.getByRole('menuitem', { name: /Add tags/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('input').fill('reviewed, q3');
    await dialog.getByRole('button', { name: /^Apply$/ }).click();
    await expect(page.getByText('Tags added to 1 Card').first()).toBeVisible();
    await expect(first).toContainText('#reviewed');
    await expect(first).toContainText('#q3');
    // Attribute edits keep the selection so several actions can be chained; the checkbox toggles it off.
    await expect(page.locator('[role=list] article[data-checked=true]')).toHaveCount(1);
    await first.getByRole('checkbox').click();
    await expect(page.locator('[role=list] article[data-checked=true]')).toHaveCount(0);
    await expect(bar).toBeHidden();
  });

  test('history keeps the replaced text, shows a diff and restores it', async ({ page }) => {
    await railBox(page, 'Email replies').click();
    const card = cards(page).first();
    await card.hover();
    await card.getByRole('button', { name: /^Edit$/ }).click();
    const editor = page.locator('textarea').first();
    await expect(editor).toBeVisible();
    const original = await editor.inputValue();
    await editor.fill(`${original}\nFollow-up sent.`);
    await expect(page.getByText(/^Saved$/).first()).toBeVisible();

    await page.getByRole('button', { name: /^History$/ }).click();
    const revisions = page.getByRole('list', { name: /History/ }).getByRole('listitem');
    await expect(revisions).toHaveCount(1);
    await revisions.first().getByRole('button').first().click();
    await expect(page.locator('ins')).toContainText('Follow-up sent.');

    await page.getByRole('button', { name: /^Restore this version$/ }).click();
    await expect(page.getByText(/Version restored/).first()).toBeVisible();
    await expect(editor).toHaveValue(original);

    // The restore itself is recorded, and a manual save adds one more entry.
    await page.getByRole('button', { name: /^History$/ }).click();
    await expect(revisions).toHaveCount(2);
    await page.getByRole('button', { name: /^Save a version now$/ }).click();
    await expect(page.getByText(/Version saved/).first()).toBeVisible();
    await expect(revisions).toHaveCount(3);
  });
});
