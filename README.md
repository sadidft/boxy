# Boxy

<p align="center">
  <img src="public/logo.svg" alt="Boxy logo" width="120" height="120">
</p>

<p align="center"><strong>Your snippets, offline first.</strong></p>

<p align="center">
  <a href="https://boxy.sadid.my.id">boxy.sadid.my.id</a> &middot; <a href="https://sadidft.github.io/boxy/docs/">Docs</a>
</p>

Boxy keeps the text you paste more than once: replies, commands, templates with variables, small tables with formulas.
Everything is stored on your device (IndexedDB) and works without a network. Cloud storage and team features are
opt-in and planned in later phases (see `docs/`).

## What you get

- **Boxes, Tabs and Cards.** A Box holds Tabs, a Tab holds Cards. The rail on the left switches Boxes, the strip on top switches Tabs.
- **Two Card types today: text (Markdown) and table.** Tables have typed columns (text, number, date, time) and footer formulas such as `sum//all`, `avg//3`, `dur//all`, `cnt//all`, `first//1`, `last//1`.
- **Variables.** Write `{{name}}` in a Card. Boxy asks for the value when you copy and remembers the last value per Card. Built-ins: `{{date}}`, `{{date+3|fmt:dddd, D MMMM}}`, `{{time}}`, `{{datetime}}`, `{{weekday}}`, `{{month}}`, `{{year}}`, `{{uuid}}`, `{{random}}`, `{{timestamp}}`, `{{clipboard}}`, `{{global:key}}`, `{{counter:name}}`, defaults (`{{x|default:y}}`), choices (`{{tone|choice:formal,casual}}`) and text filters (`upper`, `lower`, `title`, `trim`, `pad:N`, `truncate:N`, `slug`, `urlencode`, `base64`, `multiline`). Dates use your local time zone.
- **An editor that knows your variables.** Card text is edited in CodeMirror: variables are coloured, `{{` completes from the variables of the Box and the built-ins, and a typo such as `{{nmae}}`, an unknown filter or an unclosed brace gets an underline with a one-click fix. Bold, italic, code, list and link buttons work with the keyboard too (`Ctrl+B`, `Ctrl+I`, `Ctrl+Shift+V` for a variable). A simple textarea is available in Settings.
- **Copy as** plain text, Markdown, HTML, CSV, TSV or a Markdown table.
- **Quick Bar.** Put up to nine Cards in slots and copy them with `Alt+1..9` from anywhere in Boxy.
- **Palette** (`Ctrl+K`): search across all Boxes, run commands with `>`, jump to tags with `#`, to Boxes with `@`.
- **Search operators and Smart Tabs.** Filter with `#tag`, `type:table`, `is:pinned`, `has:vars`, `label:amber`, `in:Drafts`, `updated:7d`, `copied:1m`, `sort:copied`, `limit:20`, `-` to exclude and quotes for phrases. Save any query as a Smart Tab: it stays up to date as Cards change, and a Card you create there starts with the query's tag, type and label.
- **Keyboard first.** Arrow keys move between Cards, `Enter` opens, `C` copies, `Delete` moves to Trash, `Ctrl+V` on the grid creates a Card from the clipboard, `Ctrl+Z` undoes, `?` lists every shortcut.
- **Grid, list and masonry** views, pin, eight colour labels, tags, sort and filter.
- **Trash** keeps deleted Boxes, Tabs and Cards for 30 days. **Undo** covers edits, moves and reorders.
- **Backups.** Export everything or one Box as JSON, as a zip of Markdown files (one per Card, front matter included) or as CSV. A snapshot is stored locally once a day (last seven are kept). JSON import merges or replaces, and downloads a backup before replacing; Markdown and CSV import match existing Boxes, Tabs and Cards instead of duplicating them.
- **Moving from the previous Boxy.** Open the old site and choose "Move to the new Boxy", or import its export file. Tables that lived inside text Cards become Table Cards.
- **PWA.** Installable, offline, update banner instead of a blocking dialog. No telemetry, no account.
- **English and Indonesian**, following the browser (changeable in Settings).

## Run it locally

Requirements: Node 20 or newer, npm.

```bash
npm ci
npm run dev        # http://localhost:5173
```

Other scripts:

| Script | What it does |
|---|---|
| `npm run build` | Regenerates brand assets, typechecks, builds to `dist/` with the service worker |
| `npm run preview` | Serves `dist/` on port 4173 |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint (with the Boxy guardrail plugin), the copy linter, and a check that `CHANGELOG.md` matches `src/content/changelog.json` |
| `npm test` | Vitest unit and integration tests (engines, repositories, legacy import, regressions) |
| `npm run e2e` | Builds with a second local origin allowed for handoff, then runs Playwright (desktop, mobile, two-origin handoff) |
| `npm run check` | typecheck, lint, test, build |
| `npm run brand` | Tokens from `brand/tokens.json`, logo recolour with geometry verification, PWA icons |
| `node scripts/changelog.mjs` | Renders `CHANGELOG.md` from `src/content/changelog.json`, the same entries the app shows under About > What's new |
| `node scripts/perf-10k.mjs` | Against a running `vite preview`: seeds a Box with 10,000 Cards once, then prints reload, scroll and typing timings for this machine (not part of CI) |

The first Playwright run needs `npx playwright install chromium`. Firefox and WebKit are available on demand:
`npx playwright install firefox webkit`, then `CROSS_BROWSER=1 npx playwright test --project=firefox --project=webkit`
(the same specs; WebKit gets an in-page clipboard wrapper because it lets automation write but not read).

## Project layout

```
brand/            tokens.json (single source of colour), logo sources, fonts
docs/             glossary, ADRs, regression table, legacy fixtures used by tests
e2e/              Playwright specs and the stand-in for the previous Boxy (handoff)
legacy-site/      the handoff page and the user docs, published to GitHub Pages
scripts/          brand pipeline, copy linter, legacy fixture generator, 10k Card performance check
src/app/          settings, UI state, actions, backup, PWA glue
src/components/   shell, cards, editor, palette, import, dialogs, primitives
src/content/      Starter Packs (EN and ID)
src/core/         template, formula, markdown, copy, search engines (pure, tested)
src/data/         Dexie schema, Yjs documents, repositories, import and export
src/i18n/         en.json, id.json
src/pages/        routed pages
tools/            ESLint plugin with the guardrails
```

## Data model in short

Each Box is a Yjs document persisted in IndexedDB; Dexie tables `boxes` and `cards_index` are projections used for
lists and search. Exports are JSON with `_meta.format = 2` and a SHA-256 checksum. See `docs/adr/` for the reasoning.

## Deploy

The site is served by Vercel from this repository (`vercel.json` holds headers, CSP and rewrites). GitHub Actions
runs typecheck, lint, tests and the build on every push and pull request; it does not deploy.

## Contributing

Before opening a pull request run `npm run check`. Copy rules (no em dashes, no emoji, glossary terms, no version
labels in the product) are enforced by `npm run lint`; the reasons are in `docs/glossary.md` and `docs/adr/`.

## License

MIT. See `LICENSE`.
