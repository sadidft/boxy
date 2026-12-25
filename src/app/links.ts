/** Addresses outside the app. Kept in one place so a move needs one edit, and so a test can read them. */
export const REPO_URL = 'https://github.com/sadidft/boxy';
export const ISSUES_URL = `${REPO_URL}/issues`;
/** The user docs: features, template cheat sheet, formulas, query operators, backups, privacy. */
export const DOCS_URL = 'https://sadidft.github.io/boxy/docs/';
/** The sections of the docs page, in page order. `src/app/links.test.ts` checks the page has every anchor. */
export const DOCS_SECTIONS = [
  'start',
  'cards',
  'templates',
  'tables',
  'search',
  'shortcuts',
  'backups',
  'privacy',
  'trouble',
] as const;
export type DocsSection = (typeof DOCS_SECTIONS)[number];
/** A section of the docs by its anchor, e.g. docsUrl('search'). */
export const docsUrl = (section?: DocsSection) => (section ? `${DOCS_URL}#${section}` : DOCS_URL);
