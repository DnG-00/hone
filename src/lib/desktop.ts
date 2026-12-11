// Desktop (Tauri) integration: the Rust side finds, reads and watches the
// stats folder; parsing and storage stay in the shared TypeScript code.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { db, getMeta, setMeta } from './db';
import { parseKillLog, parseStatsCsv } from './parser';
import type { Run } from './types';
import { importByName, type BatchReader, type ImportResult } from './importer';

export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const DIR_KEY = 'desktopStatsDir';

interface StatsFile {
  name: string;
  text: string | null;
  error: string | null;
}

const readFrom =
  (dir: string): BatchReader =>
  async (names) =>
    (await invoke<StatsFile[]>('read_stats_files', { dir, names })).map((f) =>
      f.text !== null ? { name: f.name, text: f.text } : { name: f.name, error: f.error ?? 'unreadable' },
    );

/** The saved folder, or the one found through Steam (which is then saved). */
export async function resolveStatsDir(): Promise<string | null> {
  const saved = await getMeta<string>(DIR_KEY);
  if (saved) return saved;
  const found = await invoke<string | null>('detect_stats_dir');
  if (found) await setMeta(DIR_KEY, found);
  return found;
}

/**
 * Let the user pick the folder manually. Returns null if cancelled; throws (with
 * the reason) if it isn't KovaaK's stats folder, which is then not kept.
 */
export async function chooseStatsDir(): Promise<string | null> {
  const dir = await open({ directory: true, title: "Select the KovaaK's stats folder" });
  if (typeof dir !== 'string') return null;
  await invoke('check_stats_dir', { dir });
  await setMeta(DIR_KEY, dir);
  return dir;
}

/**
 * Read the kill log of runs imported before it was kept: only those linked to
 * an aim recording, where it decides which clicks hit.
 */
export async function backfillKillLogs(): Promise<number> {
  const dir = await resolveStatsDir();
  if (!dir) return 0;
  const ids = new Set((await db.aimRecordings.toArray()).flatMap((r) => (r.runId ? [r.runId] : [])));
  const runs = (await db.runs.bulkGet([...ids])).filter((r) => r && !r.killLog) as Run[];
  let n = 0;
  for (const f of await readFrom(dir)(runs.map((r) => r.id))) {
    if ('error' in f) continue;
    const run = runs.find((r) => r.id === f.name);
    if (!run) continue;
    await db.runs.update(run.id, { killLog: parseKillLog(parseStatsCsv(f.text).kills, run.playedAt) });
    n++;
  }
  return n;
}

/** Import every stats file in `dir` that is not in the database yet. */
export async function syncStatsDir(dir: string): Promise<ImportResult> {
  const names = await invoke<string[]>('list_stats_files', { dir });
  return importByName(names, readFrom(dir));
}

/**
 * Watch `dir` and import new runs as KovaaK's writes them.
 * Returns a function that stops listening.
 */
export async function watchStatsDir(dir: string, onImport: (r: ImportResult) => void): Promise<() => void> {
  const unlisten = await listen<string[]>('stats-files-changed', async (e) => {
    onImport(await importByName(e.payload, readFrom(dir)));
  });
  await invoke('watch_stats_dir', { dir });
  return unlisten;
}
