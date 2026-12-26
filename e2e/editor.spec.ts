import { expect, test } from '@playwright/test';
import {
  acceptCompletion,
  cards,
  collectConsoleErrors,
  editorBody,
  editorText,
  onboardWithPacks,
  railBox,
} from './helpers';

/** The Card text editor: variable colours, completion, lint hints with fixes, toolbar and the simple-editor switch. */
test.describe('editor', () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = collectConsoleErrors(page);
    await onboardWithPacks(page, 'default');
    await railBox(page, 'Email replies').click();
    await page.getByRole('button', { name: 'New', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Text$/ }).click();
    await page.waitForURL('**/c/**');
    await expect(editorBody(page)).toBeVisible();
  });
  test.afterEach(() => {
    expect(errors, 'no console errors').toEqual([]);
  });

  test('completion lists variables from other Cards, closes the braces and steps over them', async ({ page }) => {
    const editor = editorBody(page);
    await editor.click();
    await page.keyboard.type('Hi {{');
    await expect(editor).toHaveText('Hi {{}}');
    const popup = page.locator('.cm-tooltip-autocomplete');
    await expect(popup).toBeVisible();
    // "name" is the most used variable in the Email replies Box; built-ins follow.
    await expect(popup.locator('li').first()).toContainText('name');
    await expect(popup.locator('li', { hasText: /^date/ }).first()).toContainText('built-in');
    await page.keyboard.type('na');
    await expect(popup.locator('li')).toHaveCount(1);
    await acceptCompletion(page);
    await expect(editor).toHaveText('Hi {{name}}');
    // The cursor is after the closing braces, so typing continues outside the variable.
    await page.keyboard.type(', {{d');
    await page.keyboard.press('Escape');
    await page.keyboard.type('ate}}');
    await expect(editor).toHaveText('Hi {{name}}, {{date}}');
    await expect(page.locator('.cm-boxy-var')).toHaveCount(2);
    await expect(page.getByText(/Variables in this Card/)).toBeVisible();
  });

  test('a misspelt variable gets a hint with a one-click fix; the fix is saved', async ({ page }) => {
    const editor = editorBody(page);
    await editor.fill('Hi {{name}}, bye {{nmae}}. {{date|uppper}}');
    const warning = page.locator('.cm-lintRange-warning');
    await expect(warning).toHaveText('nmae');
    await expect(page.locator('.cm-lintRange-error')).toHaveText('uppper');
    await expect(page.getByRole('button', { name: /2 hints/ })).toBeVisible();

    await warning.hover();
    const tooltip = page.locator('.cm-tooltip-lint');
    await expect(tooltip).toContainText('Did you mean "name"?');
    await tooltip.getByRole('button', { name: 'Change to "name"' }).click();
    await expect(editor).toHaveText('Hi {{name}}, bye {{name}}. {{date|uppper}}');
    await expect(page.getByRole('button', { name: /1 hint$/ })).toBeVisible();
    await expect(page.getByText(/^Saved$/).first()).toBeVisible();

    // The saved text shows up on the Card in the grid.
    await expect(cards(page).filter({ hasText: 'bye {{name}}' })).toHaveCount(1);
  });

  test('toolbar wraps the selection, Ctrl+Enter copies and Escape in the fill dialog keeps the editor open', async ({
    page,
  }) => {
    const editor = editorBody(page);
    await editor.click();
    await page.keyboard.type('Dear {{name}}, hello');
    await page.keyboard.down('Shift');
    for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowLeft');
    await page.keyboard.up('Shift');
    await page.getByRole('toolbar').getByRole('button', { name: /^Bold/ }).click();
    await expect(editor).toHaveText('Dear {{name}}, **hello**');
    await page.keyboard.press('Control+b');
    await expect(editor).toHaveText('Dear {{name}}, hello');
    await page.getByRole('toolbar').getByRole('button', { name: /^List/ }).click();
    await expect(editor).toHaveText('- Dear {{name}}, hello');

    await page.keyboard.press('Control+Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(editor).toBeVisible();
    expect(page.url()).toMatch(/\/c\//);
  });

  test('filters chain on copy, multiline asks in a text area, and a bad pad value is underlined', async ({ page }) => {
    const editor = editorBody(page);
    await editor.click();
    // Typed without completion: `{{` auto-closes, so the text is entered piecewise.
    await page.keyboard.type('Ref {{code|upper|pad:6}} for {{note|multiline}}');
    await page.keyboard.press('Control+Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.locator('input').first().fill('ab12');
    const area = dialog.locator('textarea').first();
    await expect(area).toBeVisible();
    await area.fill('first line\nsecond line');
    await dialog.getByRole('button', { name: /^Copy$/ }).click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe('Ref 00AB12 for first line\nsecond line');

    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' {{n|pad:zero}}');
    const bad = page.locator('.cm-lintRange-error');
    await expect(bad.first()).toBeVisible();
    await bad.first().hover();
    await expect(page.locator('.cm-tooltip-lint')).toContainText('whole number from 1 to 1000');
  });

  test('Tab indents, Shift+Tab leaves the editor, and the simple editor is a plain textarea', async ({ page }) => {
    const editor = editorBody(page);
    await editor.click();
    await page.keyboard.type('a');
    await page.keyboard.press('Tab');
    await page.keyboard.type('b');
    await expect.poll(() => editorText(page)).toBe('a  b');
    await page.keyboard.press('Shift+Tab');
    expect(await editor.evaluate((el) => el === document.activeElement)).toBe(false);

    await expect(page.getByText(/^Saved$/).first()).toBeVisible();
    const cardUrl = page.url();
    await page.getByRole('link', { name: 'Settings' }).click();
    const simple = page.getByRole('switch', { name: /Simple editor/ });
    await simple.click();
    // The switch reflects the stored value, so "checked" means the setting is on disk before the reload.
    await expect(simple).toBeChecked();
    await page.goto(cardUrl);
    await expect(page.locator('textarea')).toHaveValue('a  b');
    await expect(editorBody(page)).toHaveCount(0);
  });
});
