import { db, getMeta, setMeta } from './db';
import { isStatsFile, parseRun } from './parser';
import type { Run } from './types';

export interface ImportResult {
  added: number;
  skipped: number;
  failed: { name: string; error: string }[];
}

interface Source {
  name: string;
  read: () => Promise<string>;
}

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Parse every stats file not yet in the database and store it. */
async function importSources(sources: Source[]): Promise<ImportResult> {
  const existing = new Set(await db.runs.toCollection().primaryKeys());
  const result: ImportResult = { added: 0, skipped: 0, failed: [] };
  const fresh: Run[] = [];

  for (const src of sources) {
    const name = baseName(src.name);
    if (!isStatsFile(name)) continue;
    if (existing.has(name)) {
      result.skipped++;
      continue;
    }
    try {
      fresh.push(parseRun(name, await src.read()));
      existing.add(name);
    } catch (e) {
      result.failed.push({ name, error: e instanceof Error ? e.message : String(e) });
    }
  }

  await db.runs.bulkPut(fresh);
  result.added = fresh.length;
  return result;
}

/** Import from a FileList (folder picker / <input webkitdirectory>). */
export function importFiles(files: Iterable<File>): Promise<ImportResult> {
  return importSources([...files].map((f) => ({ name: f.name, read: () => f.text() })));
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
  const sources: Source[] = [];
  for await (const entry of handle.values()) {
    if (entry.kind !== 'file') continue;
    const fileHandle = entry as FileSystemFileHandle;
    sources.push({ name: entry.name, read: async () => (await fileHandle.getFile()).text() });
  }
  return importSources(sources);
}
