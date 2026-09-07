import { expect, test } from '@playwright/test';
import { cards, collectConsoleErrors, onboardWithPacks } from './helpers';

test('mobile shell: grid, bottom navigation and editor', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await onboardWithPacks(page, 'default');
  await expect(cards(page).first()).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Boxes' })).toBeHidden();
  const first = cards(page).first();
  await first.locator('button[aria-label="Edit"]').click();
  await expect(page.locator('input[aria-label="Title"], input[placeholder]').first()).toBeVisible();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('mobile: a long press drags a card to a new position (B9)', async ({ page, context }) => {
  const errors = collectConsoleErrors(page);
  await onboardWithPacks(page, 'default');
  const list = cards(page);
  const before = await list.locator('h3').allInnerTexts();
  const a = (await list.nth(1).boundingBox())!;
  const b = (await list.nth(2).boundingBox())!;
  const client = await context.newCDPSession(page);
  const x0 = a.x + a.width / 2;
  const y0 = a.y + 20;
  const x1 = b.x + b.width / 2;
  const y1 = b.y + 40;
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
  await page.waitForTimeout(400); // longer than the 250 ms hold
  for (let i = 1; i <= 12; i++) {
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x0 + ((x1 - x0) * i) / 12, y: y0 + ((y1 - y0) * i) / 12 }],
    });
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(150);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect
    .poll(() => list.locator('h3').allInnerTexts())
    .toEqual([before[0], before[2], before[1], ...before.slice(3)]);
  expect(errors).toEqual([]);
});
