import { z } from 'zod';

/**
 * The only place that imports zod directly (eslint `no-restricted-imports`). Production forbids eval (CSP `script-src`
 * without `'unsafe-eval'`); zod would otherwise probe `new Function("")` once to pick its compiled object parser, a
 * probe Firefox reports as a CSP error on every start even though zod catches it. `jitless` skips the probe and uses
 * the same interpreted parser the probe would have fallen back to. Read when a schema is built, so this module must be
 * imported before any `z.object(...)`, which is what importing `z` from here guarantees.
 */
z.config({ jitless: true });

export { z };
