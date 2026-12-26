import { describe, expect, it } from 'vitest';
import { z } from './zod';

describe('zod setup', () => {
  it('runs without eval, since the production CSP forbids it', () => {
    expect(z.core.globalConfig.jitless).toBe(true);
    const schema = z.object({ a: z.string(), b: z.number().optional() });
    expect(schema.safeParse({ a: 'x' }).success).toBe(true);
    expect(schema.safeParse({ a: 1 }).success).toBe(false);
  });
});
