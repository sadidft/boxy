import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { cardCount, cards, collectConsoleErrors, onboardWithPacks, railBox, tabLink } from './helpers';

/** Markdown zip and CSV: export from Settings, read the files back in, no duplicates on a round trip. */
test.describe('export and import', () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = collectConsoleErrors(page);
    await onboardWithPacks(page);
  });
  test.afterEach(() => {
    expect(errors, 'no console errors').toEqual([]);
  });

  test('a Markdown zip holds one file per Card and imports back without duplicates', async ({ page }) => {
    await railBox(page, 'Email replies').click();
    await page.waitForURL(/\/t\//);
    const before = await cardCount(page);

    await page.goto('/settings/import-export');
    const everything = page.getByRole('group', { name: 'Everything' });
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      everything.getByRole('button', { name: 'Markdown zip' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^boxy-backup-.*-markdown\.zip$/);
    const zipPath = test.info().outputPath('everything-markdown.zip');
    await download.saveAs(zipPath);
    const entries = unzipSync(new Uint8Array(fs.readFileSync(zipPath)));
    const paths = Object.keys(entries);
    expect(paths).toContain('README.md');
    expect(paths).toContain('Email replies/Replies/Thanks, received.md');
    const thanks = strFromU8(entries['Email replies/Replies/Thanks, received.md']!);
    expect(thanks).toMatch(
      /^---\ntitle: Thanks, received\nid: [\w-]+\ntype: text\ntags: \[email\]\npinned: true\ncreated: \d{4}-/,
    );
    expect(thanks).toContain('Hi {{name}},');
    const hours = paths.find((p) => p.endsWith('/Hours this week.md'))!;
    expect(strFromU8(entries[hours]!)).toContain('| Date | Start | End | Task |');

    // The same zip comes back in as "already up to date": nothing is created twice.
    await page.locator('input[type=file]').setInputFiles(zipPath);
    await expect(page.getByText('Markdown files', { exact: true })).toBeVisible();
    await expect(page.getByText(/6 Boxes, \d+ Tabs, \d+ Cards/)).toBeVisible();
    await page.getByRole('button', { name: /^Import$/ }).click();
    await expect(page.getByText('Import finished').first()).toBeVisible();
    await expect(page.getByText('0 Cards created')).toBeVisible();
    await expect(page.getByText(/\d+ Cards were already up to date/)).toBeVisible();
    await expect(page.locator('nav[aria-label="Boxes"] a[href^="/b/"]')).toHaveCount(6);
    await railBox(page, 'Email replies').click();
    await expect(cards(page)).toHaveCount(before);
  });

  test('a CSV with foreign headers lands in the chosen Box, and a Markdown note becomes a Card', async ({ page }) => {
    await page.goto('/settings/import-export');
    const csv =
      'Name;Content;Keywords\r\nStandup note;"Yesterday, today, blockers.\r\nKeep it short.";meeting daily\r\n';
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'notes.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
    await expect(page.getByText('CSV table')).toBeVisible();
    await expect(page.getByText('1 Boxes, 1 Tabs, 1 Cards')).toBeVisible();
    await page.getByRole('radio', { name: 'One existing Box', exact: true }).check();
    await page.getByRole('combobox', { name: 'One existing Box' }).selectOption({ label: 'Meeting follow-up' });
    await page.getByRole('button', { name: /^Import$/ }).click();
    await expect(page.getByText('Import finished').first()).toBeVisible();
    await expect(page.getByText('1 Card created')).toBeVisible();

    await railBox(page, 'Meeting follow-up').click();
    await tabLink(page, /General/).click();
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).first()).toContainText('Standup note');
    await expect(cards(page).first()).toContainText('#meeting');

    // A single Markdown file: folder-less, so it goes to the "Imported" Box unless a Box is chosen.
    await page.goto('/settings/import-export');
    const md =
      '---\ntitle: Retro prompts\ntags: [retro]\nlabel: amber\n---\nWhat went well? What did not? What do we change?\n';
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'retro.md', mimeType: 'text/markdown', buffer: Buffer.from(md, 'utf8') });
    await expect(page.getByText('Markdown files', { exact: true })).toBeVisible();
    await expect(page.getByText('Imported', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /^Import$/ }).click();
    await expect(page.getByText('1 Box created')).toBeVisible();
    await railBox(page, 'Imported').click();
    await expect(cards(page).first()).toContainText('Retro prompts');
  });
});
