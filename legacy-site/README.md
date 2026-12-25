# legacy-site

Static files published to GitHub Pages at `https://sadidft.github.io/boxy/`, the address of the previous Boxy.

- `index.html`: tells users that Boxy moved, shows the data still in this origin's localStorage, offers
  "Move to the new Boxy" (handoff protocol, ADR 0005) and a backup download.
- `sw.js`: replaces the previous service worker with one that clears caches and unregisters itself, so the cached
  old app cannot come back.
- `404.html`: sends any old deep link to `/boxy/`.
- `docs/index.html`: the user docs at `https://sadidft.github.io/boxy/docs/` (features, template cheat sheet,
  formulas, query operators, shortcuts, backups, privacy). One self-contained page, no build step, no external
  requests. `src/app/links.ts` holds the address and the section anchors; `src/app/links.test.ts` fails when the page
  misses an anchor, an operator, a variable, a filter, a formula or a shortcut that the app has.

Published by `.github/workflows/legacy-pages.yml` when files in this directory change on `main`.
