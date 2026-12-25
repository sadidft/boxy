import { expect, test } from '@playwright/test';
import { cards, collectConsoleErrors, onboardWithPacks } from './helpers';

/** The Search page: date bounds, the Trash as a search scope with Restore, and the Smart Tab lint for in:trash. */
test.describe('search operators', () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = collectConsoleErrors(page);
    await onboardWithPacks(page);
  });
  test.afterEach(() => {
    expect(errors, 'no console errors').toEqual([]);
  });

  test('before: and after: bound the last edit; in:trash searches the Trash and restores from there', async ({
    page,
  }) => {
    const count = await cards(page).count();
    const first = cards(page).first();
    const title = (await first.getAttribute('aria-label')) ?? '';
    const word = title.split(/\s+/).find((w) => w.length > 3) ?? title;
    await first.focus();
    await page.keyboard.press('Delete');
    await expect(cards(page)).toHaveCount(count - 1);
    await expect(page.getByText(/moved to Trash/).first()).toBeVisible();

    // Every starter Card was created just now: nothing before this year, everything after it.
    const search = page.getByRole('textbox', { name: 'Search' });
    await page.goto('/search?q=before%3A2000');
    await expect(page.getByText(/No Cards match/)).toBeVisible();
    await search.fill('after:2000 sort:title');
    await expect(page.getByRole('list').getByRole('listitem').first()).toBeVisible();
    await expect(page.getByRole('list').getByRole('listitem')).not.toHaveCount(0);
    // A date that does not exist is reported and ignored, instead of silently narrowing to nothing.
    await search.fill('before:2026-13');
    await expect(page.getByText(/is not a date/)).toBeVisible();
    await expect(page.getByRole('list').getByRole('listitem')).not.toHaveCount(0);

    // The live index knows nothing of the deleted Card; the Trash scope does, and restores it in place.
    await search.fill(word);
    await expect(page.getByRole('list').getByRole('listitem').filter({ hasText: title })).toHaveCount(0);
    await search.fill(`in:trash ${word}`);
    const trashList = page.getByRole('list', { name: 'Trash' });
    const hit = trashList.getByRole('listitem').filter({ hasText: title });
    await expect(hit).toHaveCount(1);
    await expect(hit).toContainText(/Deleted/);
    await hit.getByRole('button', { name: 'Restore' }).click();
    await expect(page.getByText(/^Restored/)).toBeVisible();
    await expect(trashList.getByRole('listitem')).toHaveCount(0);
    await search.fill(word);
    await expect(page.getByRole('list').getByRole('listitem').filter({ hasText: title })).toHaveCount(1);
    await page.goBack();
    await expect(cards(page)).toHaveCount(count);
  });

  test('a Smart Tab query with in:trash gets a lint warning and the syntax help lists the new operators', async ({
    page,
  }) => {
    await page.getByRole('searchbox', { name: /Search/ }).fill('in:trash');
    await page.getByRole('button', { name: /Save as Smart Tab/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: /New Smart Tab/ })).toBeVisible();
    await dialog.getByRole('textbox', { name: /^Query$/ }).fill('in:trash before:2026-13');
    await expect(dialog.getByText(/never shows the Trash/)).toBeVisible();
    await expect(dialog.getByText(/is not a date/)).toBeVisible();
    await dialog.getByText('Query syntax').click();
    await expect(dialog.getByText('before:2026-01  after:2025-06-15')).toBeVisible();
    await expect(dialog.getByRole('group').getByText('in:trash', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
  });
});
