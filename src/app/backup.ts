import i18n from '@/i18n';
import { toast } from '@/app/ui-store';
import { useSettings } from '@/app/settings-store';
import { buildExport, exportFileName, isBoxyFormat2, type BoxyExport } from '@/data/export/json';
import { applyBoxyImport, previewBoxyImport, type ImportPreview } from '@/data/import/json';
import { parseLegacy, planLegacyImport, LegacyParseError, type LegacyParsed, type LegacyPlan, type LegacyPlanOptions } from '@/data/import/legacy';
import { applyLegacyPlan } from '@/data/import/apply';
import { applyExternalImport, isMarkdownPath, planFromCsv, planFromMarkdown, type ExternalFile, type ExternalPlan } from '@/data/import/external';
import { buildMarkdownBundle } from '@/data/export/markdown';
import { cardsToCsv } from '@/data/export/csv';
import { flushProjections } from '@/data/store';
import { getDB } from '@/data/db';
import { listBoxes } from '@/data/repo/boxes';
import { listTabs } from '@/data/repo/tabs';
import { listCards } from '@/data/repo/cards';
import type { BoxId, BoxMeta, Card, MigrationLog } from '@/data/types';

export function downloadText(name: string, text: string, type = 'application/json'): void {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function exportAll(): Promise<string> {
  await flushProjections();
  const exp = await buildExport('full');
  const name = exportFileName('full');
  downloadText(name, JSON.stringify(exp, null, 2));
  toast(i18n.t('import.exported', { file: name }), { kind: 'success' });
  await useSettings.getState().update({ lastExportAt: Date.now() });
  return name;
}

/**
 * Last resort when the interface is broken: builds the full export without touching React or the router. The
 * caller decides how to show the result; this never throws for the common failure modes.
 */
export async function emergencyExport(): Promise<string> {
  try {
    await flushProjections();
  } catch {
    // The doc layer may be the broken part; export what Dexie and the docs still give us.
  }
  const exp = await buildExport('full');
  const name = exportFileName('full').replace('.json', '-emergency.json');
  downloadText(name, JSON.stringify(exp, null, 2));
  return name;
}

/** Once a month, if a meaningful amount of data has never left the device, ask for an export (see backup-reminder.ts). */
export async function maybeRemindBackup(): Promise<void> {
  const store = useSettings.getState();
  if (!store.settings.installedAt) {
    // Devices that predate this field start from their oldest Box, so long-standing data counts from day one.
    const boxes = await getDB().boxes.toArray();
    const oldest = boxes.reduce((min, b) => Math.min(min, b.createdAt), Date.now());
    await store.update({ installedAt: oldest });
    return;
  }
  const { backupReminder } = await import('@/app/backup-reminder');
  const cardCount = await getDB().cards_index.count();
  const decision = backupReminder({ settings: store.settings, cardCount, now: Date.now() });
  if (!decision.remind) return;
  toast(
    decision.neverExported
      ? i18n.t('storage.remindNever', { count: decision.daysSince })
      : i18n.t('storage.remindOld', { count: decision.daysSince }),
    {
      kind: 'info',
      timeout: 0,
      action: { label: i18n.t('storage.remindExport'), onClick: () => void exportAll() },
      onDismiss: () => void useSettings.getState().update({ backupReminderSnoozedAt: Date.now() }),
    },
  );
}

export async function exportBox(boxId: string, boxName: string): Promise<string> {
  await flushProjections(boxId);
  const exp = await buildExport('box', boxId);
  const name = exportFileName('box', boxName);
  downloadText(name, JSON.stringify(exp, null, 2));
  toast(i18n.t('import.exported', { file: name }), { kind: 'success' });
  return name;
}

export type ExportFormat = 'json' | 'markdown' | 'csv';

async function collect(boxId?: BoxId): Promise<{ boxes: BoxMeta[]; tabs: Awaited<ReturnType<typeof listTabs>>; cards: Card[] }> {
  await flushProjections(boxId);
  const boxes = (await listBoxes()).filter((b) => (boxId ? b.id === boxId : true));
  const tabs = [];
  const cards: Card[] = [];
  for (const b of boxes) {
    tabs.push(...(await listTabs(b.id)));
    cards.push(...(await listCards(b.id)));
  }
  return { boxes, tabs, cards };
}

/**
 * Markdown export: a zip with one `.md` per Card under `Box/Tab/`, for reading and editing outside Boxy. The
 * zip is built on demand, so the compression code only loads when someone asks for it.
 */
export async function exportMarkdownZip(boxId?: BoxId, boxName?: string): Promise<string> {
  const { boxes, tabs, cards } = await collect(boxId);
  const bundle = buildMarkdownBundle(boxes, tabs, cards);
  const { zipSync, strToU8 } = await import('fflate');
  const entries: Record<string, Uint8Array> = {};
  for (const f of bundle.files) entries[f.path] = strToU8(f.text);
  const zipped = zipSync(entries, { level: 6, mtime: new Date() });
  const name = exportFileName(boxId ? 'box' : 'full', boxName).replace(/\.json$/, '-markdown.zip');
  downloadBytes(name, zipped, 'application/zip');
  toast(i18n.t('import.exported', { file: name }), { kind: 'success' });
  return name;
}

/** CSV export: one row per Card, tables as Markdown tables inside the text column. */
export async function exportCsv(boxId?: BoxId, boxName?: string): Promise<string> {
  const { boxes, tabs, cards } = await collect(boxId);
  const name = exportFileName(boxId ? 'box' : 'full', boxName).replace(/\.json$/, '.csv');
  downloadText(name, cardsToCsv(boxes, tabs, cards), 'text/csv;charset=utf-8');
  toast(i18n.t('import.exported', { file: name }), { kind: 'success' });
  return name;
}

export function downloadBytes(name: string, bytes: Uint8Array, type: string): void {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Exports a hand-picked set of cards of one Box (bulk action) as a regular Box file that can be imported anywhere. */
export async function exportCards(box: BoxMeta, cards: Card[]): Promise<string> {
  await flushProjections(box.id);
  const exp = await buildExport('box', box.id);
  const keep = new Set(cards.map((c) => c.id));
  exp.cards = exp.cards.filter((c) => keep.has(c.id));
  const usedTabs = new Set(exp.cards.map((c) => c.tabId));
  exp.tabs = exp.tabs.filter((t) => usedTabs.has(t.id));
  const { canonical, sha256 } = await import('@/data/export/json');
  exp._meta.sha256 = await sha256(canonical(exp));
  const name = exportFileName('box', `${box.name}-selection`);
  downloadText(name, JSON.stringify(exp, null, 2));
  toast(i18n.t('import.exported', { file: name }), { kind: 'success' });
  return name;
}

/** Safety net before destructive imports: a download of everything that exists right now. */
export async function backupBeforeReplace(): Promise<string | undefined> {
  const count = await getDB().cards_index.count();
  if (count === 0) return undefined;
  return exportAll();
}

/** Daily snapshot kept in Dexie settings as text (small data sets) so a broken browser profile can still be recovered from the Settings page. */
export async function snapshotNow(): Promise<void> {
  await flushProjections();
  const exp = await buildExport('full');
  const json = JSON.stringify(exp);
  const db = getDB();
  const key = `snapshot.${new Date().toISOString().slice(0, 10)}`;
  await db.settings.put({ key, value: json, updatedAt: Date.now() });
  const all = (await db.settings.where('key').startsWith('snapshot.').primaryKeys()).sort();
  for (const old of all.slice(0, Math.max(0, all.length - 7))) await db.settings.delete(old);
  await useSettings.getState().update({ autoBackup: { ...useSettings.getState().settings.autoBackup, lastAt: Date.now(), lastFile: key } });
}

export async function maybeDailySnapshot(): Promise<void> {
  const { settings } = useSettings.getState();
  if (!settings.autoBackup.enabled) return;
  const last = settings.autoBackup.lastAt ?? 0;
  if (Date.now() - last < 20 * 3_600_000) return;
  const count = await getDB().cards_index.count();
  if (count === 0) return;
  try {
    await snapshotNow();
  } catch {
    // best effort
  }
}

export async function listSnapshots(): Promise<{ key: string; bytes: number }[]> {
  const db = getDB();
  const rows = await db.settings.where('key').startsWith('snapshot.').toArray();
  return rows.map((r) => ({ key: r.key, bytes: typeof r.value === 'string' ? r.value.length : 0 })).sort((a, b) => b.key.localeCompare(a.key));
}

export async function downloadSnapshot(key: string): Promise<void> {
  const row = await getDB().settings.get(key);
  if (!row || typeof row.value !== 'string') return;
  downloadText(`boxy-${key.replace('snapshot.', 'snapshot-')}.json`, row.value);
}

export type Detected =
  | { kind: 'boxy'; data: BoxyExport; preview: ImportPreview }
  | { kind: 'legacy'; parsed: LegacyParsed }
  | { kind: 'external'; plan: ExternalPlan }
  | { kind: 'invalid'; reason: string };

const externalNames = () => ({ box: i18n.t('import.defaultBox'), tab: i18n.t('import.defaultTab') });

/**
 * Reads whatever the user dropped: Boxy or legacy JSON, a zip or folder of Markdown files, a single Markdown
 * file, or CSV. Several files at once are read as one import when they are all Markdown or CSV.
 */
export async function detectImportFiles(files: readonly File[]): Promise<Detected> {
  if (files.length === 0) return { kind: 'invalid', reason: 'unknown' };
  const first = files[0]!;
  const name = first.name.toLowerCase();
  if (files.length === 1 && (name.endsWith('.zip') || (await isZip(first)))) {
    const { unzipSync, strFromU8 } = await import('fflate');
    let entries: Record<string, Uint8Array>;
    try {
      entries = unzipSync(new Uint8Array(await first.arrayBuffer()), { filter: (f) => isMarkdownPath(f.name) && f.originalSize < 5_000_000 });
    } catch {
      return { kind: 'invalid', reason: 'zip' };
    }
    const mdFiles: ExternalFile[] = Object.entries(entries).map(([path, bytes]) => ({ path, text: strFromU8(bytes) }));
    if (mdFiles.length === 0) return { kind: 'invalid', reason: 'zip-empty' };
    return { kind: 'external', plan: planFromMarkdown(mdFiles, externalNames()) };
  }
  if (files.length === 1 && (/\.(csv|tsv)$/.test(name) || first.type === 'text/csv' || first.type === 'text/tab-separated-values')) {
    return { kind: 'external', plan: planFromCsv(await readFileText(first), externalNames()) };
  }
  if (files.every((f) => isMarkdownPath(f.name) || /\.(md|markdown)$/i.test(f.name))) {
    const mdFiles: ExternalFile[] = [];
    for (const f of files) mdFiles.push({ path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, text: await readFileText(f) });
    const plan = planFromMarkdown(mdFiles, externalNames());
    if (plan.counts.cards === 0) return { kind: 'invalid', reason: 'empty' };
    return { kind: 'external', plan };
  }
  return detectImport(await readFileText(first));
}

/** Zip files start with "PK\u0003\u0004"; downloads and shares do not always keep the extension. */
async function isZip(file: File): Promise<boolean> {
  if (file.size < 4) return false;
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
}

export async function runExternalImport(plan: ExternalPlan, source: string, boxId?: BoxId): Promise<MigrationLog> {
  return applyExternalImport(plan, { source, ...(boxId ? { boxId } : {}) });
}

export async function detectImport(text: string): Promise<Detected> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { kind: 'invalid', reason: 'json' };
  }
  if (isBoxyFormat2(data)) {
    const preview = await previewBoxyImport(data);
    if (preview) return { kind: 'boxy', data: data as BoxyExport, preview };
  }
  try {
    const parsed = parseLegacy(data);
    return { kind: 'legacy', parsed };
  } catch (e) {
    return { kind: 'invalid', reason: e instanceof LegacyParseError ? e.message : 'unknown' };
  }
}

export async function runLegacyImport(parsed: LegacyParsed, opts: LegacyPlanOptions, kind: MigrationLog['kind'], source: string): Promise<{ plan: LegacyPlan; log: MigrationLog }> {
  const plan = await planLegacyImport(parsed, opts);
  const { log } = await applyLegacyPlan(plan, { kind, source });
  const settings = useSettings.getState();
  if (!settings.settings.lastBoxId && plan.boxes[0]) await settings.update({ lastBoxId: plan.boxes[0].id });
  return { plan, log };
}

export async function runBoxyImport(data: BoxyExport, mode: 'merge' | 'replace', source: string): Promise<MigrationLog> {
  let backupFile: string | undefined;
  if (mode === 'replace') backupFile = await backupBeforeReplace();
  const log = await applyBoxyImport(data, mode, source);
  if (backupFile) log.backupFile = backupFile;
  return log;
}

export function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.readAsText(file);
  });
}
