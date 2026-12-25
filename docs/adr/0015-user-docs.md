# 0015: User docs as one static page on GitHub Pages

Status: Accepted (2026-09)

## Context

The app explains itself where it can: the query syntax table under a Smart Tab definition, the formula guide
in the table editor, the shortcut list behind `?`, hints on the Settings pages. What was missing is one place
that can be read before installing, linked from a bug report, found by a search engine, and sent to someone
who asks "what does `{{date+2|fmt:dddd}}` do". A page inside the app is none of those things: it is behind the
onboarding, it is not indexable, and it grows the bundle that every user downloads for a text they read once.

Two addresses were available: `boxy.sadid.my.id/docs` (the Vercel deployment of the app) and
`sadidft.github.io/boxy/docs/` (GitHub Pages, where the previous Boxy lived and where the handoff page is
published from `legacy-site/`). The app route is an SPA; a static file under `public/docs/` would be served,
but the service worker, the CSP and the Lighthouse budgets of the app would all have to know about it, and the
page would share the app's deploy pipeline for no gain.

## Decision

- The docs are **one self-contained HTML file**, `legacy-site/docs/index.html`, published by the existing
  `legacy-pages.yml` workflow to `https://sadidft.github.io/boxy/docs/`. No build step, no external requests
  (the page is readable with the network blocked, which is also what a test asserts), inline CSS in the same
  palette as the handoff page, light and dark through `prefers-color-scheme`, responsive down to 360 px.
- Sections, in order: getting started, Boxes/Tabs/Cards, templates and variables, tables and formulas, search
  and Smart Tabs, shortcuts, backups and import, privacy and sync, troubleshooting. Each section is an anchor
  the app can link to.
- The app knows one address. `src/app/links.ts` exports `DOCS_URL`, `DOCS_SECTIONS` and `docsUrl(section)`;
  entry points are Settings > About ("Docs"), the footer of the shortcut dialog (`#shortcuts`) and the palette
  command `>docs`. No other file spells the address out.
- **The page is tested against the code it describes.** `src/app/links.test.ts` reads the HTML and fails when a
  section anchor from `DOCS_SECTIONS` is missing, when a query operator (`OPERATORS`), sort value
  (`SORT_VALUES`), template built-in (`BUILTINS`), filter (`FILTER_NAMES`), formula (from `FORMULA_REGEX`) or
  keyboard shortcut (`SHORTCUTS`) is not mentioned, when the page links anything from the network, or when it
  stops pointing at the app and the repository. Adding an operator without documenting it breaks `npm test`.
- English only for now, the same as the ADRs and the README. The in-app help stays bilingual; the docs page
  gets an Indonesian version when the in-app copy is no longer enough for Indonesian users.
- The copy follows the same guardrails as the app (`scripts/lint-copy.mjs` scans `legacy-site/`): no dashes
  as punctuation, no emoji, no version labels.

## Consequences

- Writing a feature now includes a sentence on the docs page when it adds an operator, a variable, a filter, a
  formula or a shortcut; the unit test is the reminder.
- The docs are versioned with the code but deployed only when `legacy-site/**` changes on `main`, so a docs
  edit shipped with a feature appears when that feature is merged, not before.
- The page has no search and no navigation beyond the section list. It is a cheat sheet, not a manual; if it
  outgrows one page, split it by section under the same directory and keep the anchors as redirects.
