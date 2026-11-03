// Desktop (Tauri) integration: the Rust side finds, reads and watches the
// stats folder; parsing and storage stay in the shared TypeScript code.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { getMeta, setMeta } from './db';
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

/** Let the user pick the folder manually. Returns null if cancelled. */
export async function chooseStatsDir(): Promise<string | null> {
  const dir = await open({ directory: true, title: "Select the KovaaK's stats folder" });
  if (typeof dir !== 'string') return null;
  await setMeta(DIR_KEY, dir);
  return dir;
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
