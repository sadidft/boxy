import { getDB } from '../db';
import { newId } from '../ids';
import { stableStringify } from '../export/json';
import type { BoxId, Card, CardBody, CardId, Revision } from '../types';

/**
 * Persistent version history per card. This is different from session undo (Y.UndoManager):
 * revisions survive reloads and are kept for as long as the card exists.
 *
 * Rules (ISSUES F1-11):
 * - an automatic revision stores the content that is about to be replaced, at most one per minute
 *   per card, and never when identical to the latest stored revision;
 * - "Save version" stores the current content right away (reason `manual`);
 * - restoring writes the chosen content into the card and stores the content it replaced as a
 *   `restore` revision, so history only grows;
 * - at most MAX_REVISIONS per card: the newest KEEP_NEWEST are kept, the rest is thinned evenly.
 */
export const MAX_REVISIONS = 20;
export const KEEP_NEWEST = 10;
export const AUTO_GAP_MS = 60_000;

export const contentKey = (title: string, body: CardBody): string => stableStringify({ title, body });

export function bodyBytes(title: string, body: CardBody): number {
  return contentKey(title, body).length;
}

export async function listRevisions(cardId: CardId): Promise<Revision[]> {
  const rows = await getDB().revisions.where('cardId').equals(cardId).toArray();
  return rows.sort((a, b) => b.rev - a.rev || b.at - a.at);
}

async function latest(cardId: CardId): Promise<Revision | undefined> {
  const rows = await listRevisions(cardId);
  return rows[0];
}

export interface SnapshotOptions {
  reason: Revision['reason'];
  /** Skip the one-per-minute rule (manual saves, restores). */
  force?: boolean;
  now?: number;
}

/**
 * Stores `content` as a revision of the card. Returns the stored revision or null when skipped.
 * `card` provides ids and the current `rev` counter; `title`/`body` are the content to store.
 */
export async function snapshotRevision(
  card: Pick<Card, 'id' | 'boxId'>,
  title: string,
  body: CardBody,
  opts: SnapshotOptions,
): Promise<Revision | null> {
  const db = getDB();
  const now = opts.now ?? Date.now();
  const last = await latest(card.id);
  const key = contentKey(title, body);
  if (last && contentKey(last.title, last.body) === key) return null;
  if (!opts.force && last && now - last.at < AUTO_GAP_MS) return null;
  const revision: Revision = {
    id: newId(now),
    cardId: card.id,
    boxId: card.boxId,
    rev: (last?.rev ?? 0) + 1,
    at: now,
    title,
    body,
    bytes: key.length,
    reason: opts.reason,
  };
  await db.revisions.put(revision);
  await compactRevisions(card.id);
  return revision;
}

/** Keeps the newest KEEP_NEWEST revisions and thins the older ones evenly down to MAX_REVISIONS in total. */
export async function compactRevisions(cardId: CardId): Promise<number> {
  const rows = await listRevisions(cardId);
  if (rows.length <= MAX_REVISIONS) return 0;
  const older = rows.slice(KEEP_NEWEST); // newest first
  const budget = MAX_REVISIONS - KEEP_NEWEST;
  const keep = new Set<string>();
  // Always keep the very first revision (the oldest state ever recorded), then spread the rest.
  const oldest = older[older.length - 1]!;
  keep.add(oldest.id);
  const step = older.length / budget;
  for (let i = 0; keep.size < budget && i < older.length; i += step) keep.add(older[Math.floor(i)]!.id);
  const remove = older.filter((r) => !keep.has(r.id)).map((r) => r.id);
  if (remove.length) await getDB().revisions.bulkDelete(remove);
  return remove.length;
}

export async function deleteRevisionsOfCards(cardIds: CardId[]): Promise<void> {
  if (!cardIds.length) return;
  await getDB().revisions.where('cardId').anyOf(cardIds).delete();
}

export async function deleteRevisionsOfBox(boxId: BoxId): Promise<void> {
  await getDB().revisions.where('boxId').equals(boxId).delete();
}

export async function revisionStats(): Promise<{ count: number; bytes: number }> {
  let bytes = 0;
  let count = 0;
  await getDB().revisions.each((r) => {
    count += 1;
    bytes += r.bytes;
  });
  return { count, bytes };
}
