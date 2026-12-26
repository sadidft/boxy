# Changelog

What changed in Boxy, newest first. Generated from `src/content/changelog.json` by `node scripts/changelog.mjs`;
the same entries appear under Settings > About > What's new. Builds are identified by the calendar build id on
the About page, not by a version number.

## Faster with thousands of Cards

September 2026 (`2026-09-large-boxes`)

- Scrolling a Box with thousands of Cards no longer redraws every visible Card on each step; the grid now only draws the Cards that come into view.
- Typing in a Card of a large Box saves without stalling: a save refreshes only the Card that changed.
- Reopening a large Box is about twice as fast. The Card index is rebuilt only when it no longer matches the Box, not at every start.

## Checked in Firefox and WebKit

September 2026 (`2026-09-firefox-webkit`)

- The whole test suite now also runs in Firefox and WebKit (the engine behind Safari). Three things it found are fixed:
- Text typed a moment before pressing Reload on the update notice is saved first, on every browser.
- The New Card shortcut of the installed app waits for the Box to be ready instead of giving up on a slow device.
- Firefox no longer logs a security policy error at every start.

## A warning for iPhone and iPad

September 2026 (`2026-09-ios-storage`)

- Browsers on iOS remove the data of a site that was not opened for 7 days unless it is on the Home Screen. Boxy now says so once, and Settings > Storage keeps the advice while it applies.

## Six more template filters

September 2026 (`2026-09-template-filters`)

- pad:N, truncate:N, slug, urlencode and base64 transform a value after the name, and chain in the order written: {{title|truncate:60|slug}}.
- multiline asks for a variable in a text area instead of a one-line field.
- The editor completes the new filters and points out a pad or truncate without a whole number.

## Docs

September 2026 (`2026-09-docs`)

- A docs page at sadidft.github.io/boxy/docs explains templates and variables, table formulas, the search language, shortcuts, backups and privacy.
- Open it from Settings > About, from the shortcut list (?) or with >docs in the palette.

## Move Cards to any Box

September 2026 (`2026-09-move-anywhere`)

- The Card menu and the bulk bar offer "Another Box": one picker lists every Tab of every Box, with a filter, and the move can be undone.
- With a Card open, >move to in the palette moves it and follows it to its new place.

## Markdown and CSV, in and out

September 2026 (`2026-09-markdown-csv`)

- Export everything or one Box as a zip of Markdown files (one per Card, with front matter) or as CSV, next to the JSON backup.
- Import a zip of Markdown files, single Markdown files, or CSV and TSV. Boxes and Tabs are matched by name and Cards by id, so nothing is duplicated.
- Pick where an import lands: the Boxes and Tabs named in the file, or one existing Box.

## Search by date, and inside the Trash

September 2026 (`2026-09-search-operators`)

- before: and after: narrow a search to Cards last edited before or after a year, month or day.
- in:trash searches the Cards in the Trash and restores them from the results.
- The Search page now says when a query has a mistake instead of quietly showing fewer results.

## Tags you can manage, and capture from anywhere

September 2026 (`2026-09-tags-capture`)

- Settings > Tags lists every tag with its count. Rename, merge or remove a tag across all Boxes; Smart Tab queries follow, and every change can be undone.
- Type # in the palette to jump to a tag.
- Quick capture (Ctrl or Cmd + Shift + N) saves a Card into any Box and Tab without leaving the screen you are on.
- The palette gained commands with a > prefix: snapshot, export this Box, archive this Box, switch theme or language, jump to a Tab.
- Search is noticeably faster on large collections.

## A safety net around your data

September 2026 (`2026-09-safety`)

- If the interface ever breaks, a last-resort screen still lets you download everything.
- A reminder appears after 30 days without an export, once you have more than a few Cards. Snooze it for a week.
- Archive a Box to take it out of the rail and the shortcuts while it stays searchable and intact.
- The Card editor highlights {{variables}}, completes their names and filters, and points out mistakes before you copy.

## Organise: select many, drag, history, Smart Tabs

September 2026 (`2026-09-organise`)

- Select several Cards (click with Ctrl or Cmd, Shift for a range) and move, tag, pin, export or delete them together.
- Drag Cards, Tabs and Boxes into the order you want, with the mouse, a finger or the keyboard.
- Every Card keeps a version history with a word-level diff and one-click restore.
- Smart Tabs are saved searches that live next to your Tabs, with the same query language as search.

## Boxy, rebuilt as an offline-first app

September 2026 (`2026-09-rebuilt`)

- Everything lives on your device and works without a connection. Install it as an app from the About page.
- Move your data from the previous Boxy in one step, or import its backup file.
- Templates with {{variables}}, filters, dates, counters and global values; Table Cards with formulas.
- English and Indonesian, light, dark and high-contrast themes, keyboard shortcuts for everything.
