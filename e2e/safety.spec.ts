import { expect, test } from '@playwright/test';
import { collectConsoleErrors, onboardWithPacks, railBox } from './helpers';

/** Archive Box, the backup reminder and the error paths that keep data reachable. */
test.describe('safety', () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = collectConsoleErrors(page);
    await onboardWithPacks(page);
  });
  test.afterEach(() => {
    expect(errors, 'no console errors').toEqual([]);
  });

  test('an archived Box leaves the rail and shortcuts, stays searchable, and comes back', async ({ page }) => {
    await railBox(page, 'Meeting follow-up').click();
    await page.getByRole('button', { name: 'Meeting follow-up: Menu' }).click();
    await page.getByRole('menuitem', { name: /Archive Box/ }).click();
    await expect(page.getByText(/"Meeting follow-up" archived/)).toBeVisible();

    // Lands on another Box; the rail hides the archived one behind the archive toggle.
    await expect(page).toHaveURL(/\/b\//);
    await expect(railBox(page, 'Meeting follow-up')).toHaveCount(0);
    const toggle = page.getByRole('button', { name: /Show archived Boxes/ });
    await expect(toggle).toBeVisible();
    await toggle.click();
    const archivedLink = page.locator('nav[aria-label="Boxes"] a[aria-label="Meeting follow-up (Archived)"]');
    await expect(archivedLink).toBeVisible();

    // Still reachable through the palette and search.
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox').fill('@meeting');
    await expect(page.getByRole('option').filter({ hasText: 'Meeting follow-up' })).toContainText('Archived');
    await page.keyboard.press('Escape');

    // Reload: the index route never lands on an archived Box.
    await page.goto('/');
    await page.waitForURL('**/b/**');
    await expect(page.getByRole('status').filter({ hasText: /This Box is archived/ })).toHaveCount(0);

    // Open it from the rail (the toggle is per session) and bring it back from the banner.
    await page.getByRole('button', { name: /Show archived Boxes/ }).click();
    await archivedLink.click();
    await expect(page.getByRole('status').filter({ hasText: /This Box is archived/ })).toBeVisible();
    await page.getByRole('button', { name: /Bring back/ }).click();
    await expect(page.getByText(/is back in the rail/)).toBeVisible();
    await expect(railBox(page, 'Meeting follow-up')).toBeVisible();
    await expect(page.getByRole('button', { name: /Show archived Boxes/ })).toHaveCount(0);
  });

  test('the backup reminder appears for old data and its export resets the clock', async ({ page }) => {
    // Pretend this device has held its data for 45 days.
    await page.evaluate(async () => {
      const req = indexedDB.open('boxy');
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('settings', 'readwrite');
        const store = tx.objectStore('settings');
        const get = store.get('settings');
        get.onsuccess = () => {
          const row = get.result as { key: string; value: Record<string, unknown>; updatedAt: number };
          row.value.installedAt = Date.now() - 45 * 86_400_000;
          store.put(row);
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    });
    await page.reload();
    await page.waitForURL('**/b/**');
    const reminder = page.getByRole('status').filter({ hasText: /45 days on this device and no backup file yet/ });
    await expect(reminder).toBeVisible({ timeout: 10_000 });

    const download = page.waitForEvent('download');
    await reminder.getByRole('button', { name: 'Export now' }).click();
    expect((await download).suggestedFilename()).toMatch(/^boxy-backup-.*\.json$/);
    await expect(reminder).toHaveCount(0);

    // After an export the clock restarts: no reminder on the next start.
    await page.reload();
    await page.waitForURL('**/b/**');
    await page.waitForTimeout(5000);
    await expect(page.getByRole('status').filter({ hasText: /no backup file yet/ })).toHaveCount(0);
    await page.goto('/settings/storage');
    await expect(page.getByText(/Last export file:/)).toBeVisible();
  });

  test('an unknown Box shows a soft error with a way back', async ({ page }) => {
    await page.goto('/b/not-a-box');
    await expect(page.getByText(/does not exist or is in Trash/)).toBeVisible();
    // Not-found is a soft error; the hard error boundary is unit-tested (LastResort.test.tsx).
    await expect(page.getByRole('button', { name: /Go to Boxes/ })).toBeVisible();
  });
});
