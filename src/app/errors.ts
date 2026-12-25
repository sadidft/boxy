import i18n from '@/i18n';
import { toast } from '@/app/ui-store';
import { BoxyError } from '@/data/types';

/**
 * Unexpected errors are shown instead of swallowed: one toast per distinct message per session, with the
 * message so the user can report it. Nothing is sent anywhere (no telemetry, ADR 0006). Errors that already
 * speak to the user (BoxyError) are left to their callers.
 */

const seen = new Set<string>();
let installed = false;

/** Short, user-facing description of an unknown thrown value. */
export function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`.slice(0, 200);
  if (typeof error === 'string') return error.slice(0, 200);
  try {
    return JSON.stringify(error).slice(0, 200);
  } catch {
    return String(error);
  }
}

/** Decides whether a stray error deserves a toast. Exported for tests. */
export function shouldReport(error: unknown): boolean {
  if (error instanceof BoxyError) return false;
  if (error instanceof DOMException && (error.name === 'AbortError' || error.name === 'NotAllowedError')) return false;
  // Chunk loads after a deploy: the update banner handles these.
  if (
    error instanceof Error &&
    /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError/.test(error.message)
  )
    return false;
  const text = describeError(error);
  if (seen.has(text)) return false;
  seen.add(text);
  return true;
}

export function reportError(error: unknown): void {
  if (!shouldReport(error)) return;
  const detail = describeError(error);
  const message = detail ? `${i18n.t('errors.unexpected')} ${detail}` : i18n.t('errors.unexpected');
  const quota = error instanceof DOMException && error.name === 'QuotaExceededError';
  toast(quota ? i18n.t('errors.quota') : message, { kind: 'error', timeout: 10_000 });
}

export function installErrorReporting(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('unhandledrejection', (e) => reportError(e.reason));
  window.addEventListener('error', (e) => {
    // Resource load errors (images, scripts) arrive here without an Error object.
    if (e.error) reportError(e.error);
  });
}
