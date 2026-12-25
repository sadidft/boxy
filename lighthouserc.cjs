// Lighthouse CI: runs against the production build (dist/) on every push.
// Local: `npm run build && npm run lighthouse`. Needs a Chrome; set CHROME_PATH when it is not on PATH.
//
// Scores are gates, not goals. Performance is asserted as a warning because it moves with the machine;
// the resource budgets below are the real guard against a heavier app shell.
// Transfer sizes (the CI server gzips), measured when the gates were added: script 425 KB, stylesheet 11 KB,
// font 30 KB, total 484 KB for the first screen.
const budgetsKb = {
  script: 520,
  stylesheet: 30,
  font: 60,
  total: 620,
};

module.exports = {
  ci: {
    collect: {
      staticDistDir: './dist',
      // The static server rewrites unknown paths to index.html so client-side routes can be audited too.
      isSinglePageApplication: true,
      url: ['http://localhost/', 'http://localhost/settings/about'],
      numberOfRuns: 2,
      settings: {
        preset: 'desktop',
        // The service worker must not answer the second run from its cache; audit the network build.
        disableStorageReset: false,
        skipAudits: ['uses-http2', 'bf-cache'],
      },
    },
    assert: {
      assertions: {
        'categories:performance': ['warn', { minScore: 0.85 }],
        'categories:accessibility': ['error', { minScore: 0.95 }],
        'categories:best-practices': ['error', { minScore: 0.95 }],
        'categories:seo': ['error', { minScore: 0.9 }],
        // Budgets (bytes).
        'resource-summary:script:size': ['error', { maxNumericValue: budgetsKb.script * 1024 }],
        'resource-summary:stylesheet:size': ['error', { maxNumericValue: budgetsKb.stylesheet * 1024 }],
        'resource-summary:font:size': ['error', { maxNumericValue: budgetsKb.font * 1024 }],
        'resource-summary:total:size': ['error', { maxNumericValue: budgetsKb.total * 1024 }],
        'resource-summary:third-party:count': ['error', { maxNumericValue: 0 }],
        // Accessibility checks that a category score would not catch on their own (a single failing audit of
        // low weight still leaves the score above the gate).
        'landmark-one-main': 'error',
        'html-has-lang': 'error',
        'document-title': 'error',
        'meta-viewport': 'error',
        'button-name': 'error',
        'link-name': 'error',
        label: 'error',
        'color-contrast': 'error',
        'aria-allowed-attr': 'error',
        'aria-valid-attr-value': 'error',
        // Things an offline-first app must never regress on.
        'errors-in-console': 'error',
        'is-on-https': 'off', // the CI server is plain http on localhost
        'valid-source-maps': 'off', // no source maps are shipped (vite.config.ts), by design
        'csp-xss': 'off', // CSP is set by Vercel headers, not by the static test server
        'unused-javascript': 'off', // the shell is precached on purpose
        'cache-insight': 'off', // cache headers belong to the host, not the build
      },
    },
    upload: {
      target: 'filesystem',
      outputDir: './reports/lighthouse',
      reportFilenamePattern: '%%PATHNAME%%-%%DATETIME%%.%%EXTENSION%%',
    },
  },
};
