import { expect, test } from '@playwright/test';
import { collectConsoleErrors, onboardWithPacks } from './helpers';

/**
 * iPhone and iPad in a browser tab: WebKit drops the storage of a site unused for seven days unless it is on
 * the Home Screen. Chromium with an iPhone user agent is enough to exercise the notice; the rule itself is
 * WebKit's and cannot run here.
 */
test.use({
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
});

test('iOS in a browser tab gets one notice with a way to the Storage page, which keeps the advice', async ({
  page,
}) => {
  const errors = collectConsoleErrors(page);
  await onboardWithPacks(page, 'default');
  const notice = page.getByRole('status').filter({ hasText: 'Home Screen' });
  await expect(notice).toBeVisible({ timeout: 10_000 });
  await notice.getByRole('button', { name: 'How to keep it' }).click();
  await expect(page).toHaveURL(/\/settings\/storage$/);
  const note = page.getByRole('note').filter({ hasText: 'Add to Home Screen' });
  await expect(note).toBeVisible();

  // Once per device: a reload shows the page note again, not the toast.
  await page.goto('/settings/storage');
  await expect(note).toBeVisible();
  await page.waitForTimeout(5000);
  await expect(page.getByRole('status').filter({ hasText: 'Home Screen' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
