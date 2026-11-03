import { db, getMeta, setMeta } from './db';
import { decodeStats, isStatsFile, parseRun } from './parser';
import type { Run } from './types';

export interface ImportResult {
  added: number;
  skipped: number;
  failed: { name: string; error: string }[];
}

export interface StatsText {
  name: string;
  text: string;
}

/** Reads the contents of a batch of files, by name. */
export type BatchReader = (names: string[]) => Promise<(StatsText | { name: string; error: string })[]>;

const readFile = async (f: File) => decodeStats(new Uint8Array(await f.arrayBuffer()));

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const BATCH = 200;

/**
 * Import the stats files among `names` that are not in the database yet.
 * Already-imported files are skipped before they are read.
 */
export async function importByName(names: string[], read: BatchReader): Promise<ImportResult> {
  const existing = new Set(await db.runs.toCollection().primaryKeys());
  const result: ImportResult = { added: 0, skipped: 0, failed: [] };
  const todo: string[] = [];

  for (const name of new Set(names.map(baseName))) {
    if (!isStatsFile(name)) continue;
    if (existing.has(name)) result.skipped++;
    else todo.push(name);
  }

  for (let i = 0; i < todo.length; i += BATCH) {
    const fresh: Run[] = [];
    for (const file of await read(todo.slice(i, i + BATCH))) {
      if ('error' in file) {
        result.failed.push({ name: file.name, error: file.error });
        continue;
      }
      try {
        fresh.push(parseRun(file.name, file.text));
      } catch (e) {
        result.failed.push({ name: file.name, error: e instanceof Error ? e.message : String(e) });
      }
    }
    await db.runs.bulkPut(fresh);
    result.added += fresh.length;
  }
  return result;
}

/** Import from a FileList (folder picker / <input webkitdirectory>). */
export function importFiles(files: Iterable<File>): Promise<ImportResult> {
  const byName = new Map([...files].map((f) => [baseName(f.name), f]));
  return importByName([...byName.keys()], (names) =>
    Promise.all(names.map(async (name) => ({ name, text: await readFile(byName.get(name)!) }))),
  );
}

// ---- File System Access API (Chrome / Edge) --------------------------------

const HANDLE_KEY = 'statsDirHandle';

export const supportsDirectoryHandle = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

export async function getSavedDirectory(): Promise<FileSystemDirectoryHandle | undefined> {
  return getMeta<FileSystemDirectoryHandle>(HANDLE_KEY);
}

/** Ask the user for the stats folder once and remember the handle. */
export async function pickDirectory(): Promise<FileSystemDirectoryHandle> {
  const handle = await window.showDirectoryPicker({ id: 'kovaaks-stats', mode: 'read' });
  await setMeta(HANDLE_KEY, handle);
  return handle;
}

export async function forgetDirectory(): Promise<void> {
  await db.meta.delete(HANDLE_KEY);
}

async function ensurePermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  const opts = { mode: 'read' as const };
  if ((await handle.queryPermission(opts)) === 'granted') return true;
  return (await handle.requestPermission(opts)) === 'granted';
}

/** Rescan a remembered folder. Only files not yet imported are read. */
export async function syncDirectory(handle: FileSystemDirectoryHandle): Promise<ImportResult> {
  if (!(await ensurePermission(handle))) throw new Error('Permission to read the folder was denied.');
  const files = new Map<string, FileSystemFileHandle>();
  for await (const entry of handle.values()) {
    if (entry.kind === 'file') files.set(entry.name, entry as FileSystemFileHandle);
  }
  return importByName([...files.keys()], (names) =>
    Promise.all(names.map(async (name) => ({ name, text: await readFile(await files.get(name)!.getFile()) }))),
  );
}
