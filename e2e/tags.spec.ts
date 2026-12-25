import { expect, test } from '@playwright/test';
import { cards, collectConsoleErrors, onboardWithPacks, railBox, tabLink } from './helpers';

/** Settings > Tags: rename, merge and remove across Boxes, with Smart Tab queries following and exact Undo. */
test.describe('tags', () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = collectConsoleErrors(page);
    await onboardWithPacks(page);
  });
  test.afterEach(() => {
    expect(errors, 'no console errors').toEqual([]);
  });

  test('rename follows into Smart Tab queries, merge dedupes, remove can be undone exactly', async ({ page }) => {
    // A Smart Tab in Email replies that depends on #email.
    await railBox(page, 'Email replies').click();
    await page.getByRole('searchbox', { name: /Search/ }).fill('#email -is:pinned sort:title');
    await page.getByRole('button', { name: /Save as Smart Tab/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByPlaceholder(/Most copied/).fill('Email drafts');
    await dialog.getByRole('button', { name: /^Create$/ }).click();
    await expect(dialog).toBeHidden();
    await expect(tabLink(page, /Email drafts/)).toContainText('3');

    await page.goto('/settings/tags');
    const row = (tag: string) =>
      page.locator('.settings-row').filter({ has: page.getByText(`#${tag}`, { exact: true }) });
    await expect(row('email')).toContainText(/\d+ Cards/);

    // Rename #email -> #mail everywhere (Email replies and Meeting follow-up both use it).
    await row('email').getByRole('button', { name: 'Rename #email' }).click();
    await page.getByRole('textbox', { name: 'New tag name' }).fill('mail');
    await page.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page.getByText(/#email is now #mail on \d+ Cards/)).toBeVisible();
    await expect(row('email')).toHaveCount(0);
    await expect(row('mail')).toBeVisible();

    // Merge #followup into #mail: the hint announces it and the Card keeps a single tag.
    await row('followup').getByRole('button', { name: 'Rename #followup' }).click();
    await page.getByRole('textbox', { name: 'New tag name' }).fill('MAIL');
    await expect(page.getByText(/Merges into #mail/)).toBeVisible();
    await page.getByRole('button', { name: 'Merge' }).click();
    await expect(page.getByText(/#followup merged into #mail on 1 Card/)).toBeVisible();
    await expect(row('followup')).toHaveCount(0);

    // Remove #meeting, then undo: the count comes back.
    const meetingCount = (await row('meeting').locator('.text-dim').innerText()).trim();
    await row('meeting').getByRole('button', { name: 'Remove #meeting' }).click();
    await page
      .getByRole('dialog', { name: /Remove #meeting\?/ })
      .getByRole('button', { name: 'Remove' })
      .click();
    const removed = page.getByRole('status').filter({ hasText: /#meeting removed from \d+ Cards/ });
    await expect(removed).toBeVisible();
    await expect(row('meeting')).toHaveCount(0);
    await removed.getByRole('button', { name: 'Undo' }).click();
    await expect(row('meeting')).toBeVisible();
    await expect(row('meeting').locator('.text-dim')).toHaveText(meetingCount);

    // The Smart Tab query was rewritten and still lists its three Cards.
    await railBox(page, 'Email replies').click();
    await tabLink(page, /Email drafts/).click();
    await expect(cards(page)).toHaveCount(3);
    await tabLink(page, /Email drafts/).dblclick();
    await expect(page.getByRole('dialog').getByRole('textbox', { name: /^Query$/ })).toHaveValue(
      '#mail -is:pinned sort:title',
    );
  });
});
