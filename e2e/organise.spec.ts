import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  cards,
  collectConsoleErrors,
  editorBody,
  editorText,
  onboardWithPacks,
  railBox,
  settled,
  tabLink,
} from './helpers';

const titles = (page: Page) => cards(page).locator('h3').allInnerTexts();

/** Mouse drag with the 6 px activation distance and a few intermediate moves so dnd-kit sees the motion. */
async function dragTo(page: Page, from: Locator, to: Locator, offset = { x: 0.5, y: 0.5 }) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + 16);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + 20, { steps: 3 });
  await page.mouse.move(b.x + b.width * offset.x, b.y + b.height * offset.y, { steps: 12 });
  await page.waitForTimeout(120);
  await page.mouse.up();
}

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
    await bar.getByRole('button', { name: /^Move to$/ }).click();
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
    const editor = editorBody(page);
    await expect(editor).toBeVisible();
    const original = await editorText(page);
    await editor.fill(`${original}\nFollow-up sent.`);
    await expect(page.getByText(/^Saved$/).first()).toBeVisible();

    await page.getByRole('button', { name: /^History$/ }).click();
    const revisions = page.getByRole('list', { name: /History/ }).getByRole('listitem');
    await expect(revisions).toHaveCount(1);
    await revisions.first().getByRole('button').first().click();
    await expect(page.locator('ins')).toContainText('Follow-up sent.');

    await page.getByRole('button', { name: /^Restore this version$/ }).click();
    await expect(page.getByText(/Version restored/).first()).toBeVisible();
    await expect.poll(() => editorText(page)).toBe(original);

    // The restore itself is recorded, and a manual save adds one more entry.
    await page.getByRole('button', { name: /^History$/ }).click();
    await expect(revisions).toHaveCount(2);
    await page.getByRole('button', { name: /^Save a version now$/ }).click();
    await expect(page.getByText(/Version saved/).first()).toBeVisible();
    await expect(revisions).toHaveCount(3);
  });

  test('cards reorder with the mouse and the keyboard; the order survives a reload and Undo', async ({ page }) => {
    await railBox(page, 'Email replies').click();
    await expect(cards(page)).toHaveCount(4);
    const before = await titles(page);

    // Mouse: second card dropped onto the last one.
    await dragTo(page, cards(page).nth(1), cards(page).nth(3));
    await expect.poll(() => titles(page)).toEqual([before[0], before[2], before[3], before[1]]);
    await expect(page.locator('[role=list] article[data-checked=true]')).toHaveCount(0);
    await settled(page);
    await page.reload();
    await expect.poll(() => titles(page)).toEqual([before[0], before[2], before[3], before[1]]);

    // Keyboard: Space picks up, arrow moves, Space drops; announcements land in the live region.
    await cards(page).nth(1).focus();
    await page.keyboard.press('Space');
    // "is over" is announced once the drop targets are measured; only then can an arrow move the card.
    const live = page.locator('[id^=DndLiveRegion]').filter({ hasText: /./ });
    await expect(live).toContainText(/is over position 2 of 4/);
    // dnd-kit attaches the keyboard listener in a setTimeout after pick-up; Chromium runs input ahead of
    // timers, so a key sent within a few ms could land first. A timer queued now runs after that one.
    await page.evaluate(() => new Promise((r) => setTimeout(r, 0)));
    await page.keyboard.press('ArrowRight');
    await expect(live).toContainText(/is over position 3 of 4/);
    await page.keyboard.press('Space');
    await expect.poll(() => titles(page)).toEqual([before[0], before[3], before[2], before[1]]);
    await expect(live).toContainText(/dropped at position 3 of 4/);

    // A plain Enter still opens the focused card, and Ctrl+Z reverts the keyboard move.
    await page.keyboard.press('Enter');
    await expect(editorBody(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await page.locator('body').click({ position: { x: 700, y: 700 } });
    await page.keyboard.press('Control+z');
    await expect.poll(() => titles(page)).toEqual([before[0], before[2], before[3], before[1]]);
  });

  test('tabs and boxes reorder by dragging; a click after the drop does not navigate', async ({ page }) => {
    await railBox(page, 'Shell and Git').click();
    // The Box route redirects to its first Tab; read the URL only once that second navigation is done.
    await page.waitForURL(/\/t\//);
    const tabs = page.locator('[role=tablist] a[href*="/t/"]');
    await expect(tabs).toHaveText([/Git/, /Shell/]);
    const url = page.url();
    await dragTo(page, tabs.nth(1), tabs.nth(0), { x: 0.2, y: 0.5 });
    await expect(tabs).toHaveText([/Shell/, /Git/]);
    expect(page.url()).toBe(url);
    await tabs.nth(0).click();
    await expect(page).not.toHaveURL(url);

    const rail = page.locator('nav[aria-label="Boxes"] a[href^="/b/"]');
    const names = async () => rail.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
    const order = await names();
    await dragTo(page, rail.nth(1), rail.nth(0), { x: 0.5, y: 0.1 });
    await expect.poll(names).toEqual([order[1], order[0], ...order.slice(2)]);
    // The moved order shows before its write resolved; a reload in that window could lose it.
    await settled(page);
    await page.reload();
    await expect.poll(names).toEqual([order[1], order[0], ...order.slice(2)]);
  });

  test('a search with operators becomes a Smart Tab that follows its query and validates edits', async ({ page }) => {
    await expect(cards(page)).toHaveCount(4);
    const search = page.getByRole('searchbox', { name: /Search/ });
    await search.fill('#email -is:pinned sort:title');
    await expect
      .poll(() => titles(page))
      .toEqual(['Follow up after no reply', 'Polite decline', 'Reschedule a meeting']);

    await page.getByRole('button', { name: /Save as Smart Tab/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: /New Smart Tab/ })).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: /^Query$/ })).toHaveValue('#email -is:pinned sort:title');
    await expect(dialog.getByText(/3 Cards/)).toBeVisible();
    await dialog.getByPlaceholder(/Most copied/).fill('Email drafts');
    await dialog.getByRole('button', { name: /^Create$/ }).click();
    await expect(dialog).toBeHidden();

    // The new tab is active, lists the matches in query order and cannot be reordered by hand.
    const smartTab = tabLink(page, /Email drafts/);
    await expect(smartTab).toHaveAttribute('aria-current', 'page');
    await expect(smartTab).toContainText('3');
    await expect
      .poll(() => titles(page))
      .toEqual(['Follow up after no reply', 'Polite decline', 'Reschedule a meeting']);
    await expect(search).toHaveAttribute('placeholder', /Smart Tab/);
    await expect(cards(page).first()).not.toHaveAttribute('aria-roledescription', /.+/);

    // A card made here starts with the tag of the query, so it shows up in the Smart Tab right away.
    await page.getByRole('button', { name: 'New', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Text$/ }).click();
    await page.waitForURL('**/c/**');
    await expect(page.locator('aside')).toContainText('email');
    await page.keyboard.press('Escape');
    await expect
      .poll(() => titles(page))
      .toEqual(['Untitled', 'Follow up after no reply', 'Polite decline', 'Reschedule a meeting']);
    await expect(tabLink(page, /Replies/)).toContainText('5');

    // Editing the query: errors block saving, a valid query is applied at once and survives a reload.
    await smartTab.dblclick();
    await expect(dialog.getByRole('heading', { name: /Edit Smart Tab/ })).toBeVisible();
    const query = dialog.getByRole('textbox', { name: /^Query$/ });
    await query.fill('type:code');
    await expect(dialog.getByText(/not a known value/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: /^Save$/ })).toBeDisabled();
    await query.fill('is:pinned');
    await expect(dialog.getByText(/Query looks good/)).toBeVisible();
    await dialog.getByRole('button', { name: /^Save$/ }).click();
    // The dialog closes once the write has resolved, which includes the IndexedDB commit; a reload is safe then.
    await expect(dialog).toBeHidden();
    await expect.poll(() => titles(page)).toEqual(['Thanks, received']);
    await page.reload();
    await expect.poll(() => titles(page)).toEqual(['Thanks, received']);

    // Move targets never include a Smart Tab (it owns no cards).
    await cards(page).first().hover();
    await cards(page).first().getByRole('button', { name: /More/ }).click();
    await page.getByRole('menuitem', { name: /^Move to$/ }).hover();
    await expect(page.getByRole('menuitem', { name: /Email drafts/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
  });
});
