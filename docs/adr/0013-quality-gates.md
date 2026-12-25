# 0013: Quality gates in CI that measure the shipped build

Status: Accepted (2026-09)

## Context

Up to this point CI ran typecheck, lint, unit tests, the production build and Playwright. Three things were
still invisible to it: how much of the logic the unit tests actually exercise, whether a dependency has a
published vulnerability, and what the build weighs and scores for the person loading it. Each had already
produced a quiet regression candidate: `react-dom` sat in the app chunk instead of the vendor chunk (so every
app update re-downloaded React), the welcome screens had no `main` landmark while the accessibility score still
read 98, and `npm audit` listed four critical advisories, three of them in shipped code paths (`dompurify`,
`markdown-it`, `zod`).

## Decision

- Coverage gates in `vitest.config.ts` (provider v8, `npm run test:coverage`, run by the `check` job). The
  logic layers have real thresholds, measured when the gate was added and set with a margin:
  `src/core/**` 85 / 70 / 85 / 88 and `src/data/**` 78 / 60 / 72 / 84 (statements / branches / functions /
  lines; measured 90 / 82 / 93 / 92 and 86 / 68 / 84 / 91). The project-wide floor (40 / 30 / 22 / 40) only
  catches a suite that silently stopped running. Screens and dialogs are covered by Playwright and their
  numbers are deliberately not gated: a threshold that fails whenever a screen is added is a nuisance, not a
  gate.
- Dependency policy, enforced by `npm run audit` in a separate `audit` job: shipped dependencies
  (`--omit=dev`) must be clean at moderate and above; tooling must be clean at high and above. Moderate
  advisories in build-time tooling are reported but do not fail the build. Accepted at the time of writing:
  `glob` and `minimatch` under `workbox-build` (the fix is not published upstream; they run only inside
  `vite build`).
- Lighthouse CI (`lighthouserc.cjs`, `npm run lighthouse`, the `lighthouse` job) audits the built `dist/`
  on `/` and `/settings/about`, desktop preset, two runs each. Hard errors: accessibility, best practices
  and SEO scores, ten named accessibility audits (`landmark-one-main`, `color-contrast`, `button-name`,
  `link-name`, `label`, ...), zero third-party requests, no console errors, and transfer budgets for the
  first screen (script 520 KB, stylesheet 30 KB, font 60 KB, total 620 KB; measured 425 / 12 / 30 / 485).
  The performance score is a warning only because it moves with the runner; the budgets are the stable
  guard against a heavier shell.
- Vendor chunks are matched by package directory in `vite.config.ts` (function form of `manualChunks`), so
  `react`, `data` (Yjs, Dexie, lib0) and `markdown` only change when a dependency does.

## Consequences

- A dependency upgrade that breaks a type (as `i18next` 27 did for `TFunction`) is fixed at the call site,
  never by loosening the gate.
- The budgets will need a conscious edit when a feature legitimately adds weight to the first screen; the
  edit should say what the weight buys.
- Lighthouse runs on the artifact of the `check` job, so the numbers describe exactly what would be deployed.
- `reports/lighthouse` and `coverage/` are uploaded as CI artifacts for seven days; nothing is sent to a
  third-party dashboard (ADR 0006).
