import { describe, expect, it } from 'vitest';
import { describeError, shouldReport } from './errors';
import { BoxyError } from '@/data/types';

describe('stray error reporting', () => {
  it('describes any thrown value briefly', () => {
    expect(describeError(new TypeError('x is not a function'))).toBe('TypeError: x is not a function');
    expect(describeError('plain')).toBe('plain');
    expect(describeError({ code: 7 })).toBe('{"code":7}');
    expect(describeError(new Error('a'.repeat(500))).length).toBe(200);
  });

  it('reports each distinct unexpected error once and skips expected ones', () => {
    expect(shouldReport(new Error('boom once'))).toBe(true);
    expect(shouldReport(new Error('boom once'))).toBe(false);
    expect(shouldReport(new Error('boom twice'))).toBe(true);
    expect(shouldReport(new BoxyError('Validation', 'handled elsewhere'))).toBe(false);
    expect(shouldReport(new DOMException('cancelled', 'AbortError'))).toBe(false);
    expect(shouldReport(new DOMException('clipboard', 'NotAllowedError'))).toBe(false);
    expect(shouldReport(new TypeError('Failed to fetch dynamically imported module: /assets/x.js'))).toBe(false);
  });
});
