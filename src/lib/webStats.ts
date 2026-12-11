// Browser (web build) access to the KovaaK's stats folder. Chrome and Edge
// remember the folder through the File System Access API; other browsers pick
// it again each time through <input webkitdirectory>. Either way the files go
// through `importByName`, so parsing and dedupe match the desktop app.
import { getMeta, setMeta } from './db';
import { importByName, type BatchReader, type ImportResult } from './importer';

const HANDLE_KEY = 'webStatsDirHandle';
const NAME_KEY = 'webStatsDirName';

/** Chrome / Edge: the folder can be remembered and read again without picking. */
export const canRememberDir = typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';

/** A folder the browser can read: a remembered handle, or files picked just now. */
export type WebStatsDir = { kind: 'handle'; handle: FileSystemDirectoryHandle } | { kind: 'files'; name: string; files: File[] };

export const dirName = (d: WebStatsDir) => (d.kind === 'handle' ? d.handle.name : d.name);

/** The remembered folder handle (Chrome / Edge), or the name of the folder picked last. */
export async function savedWebDir(): Promise<{ handle?: FileSystemDirectoryHandle; name?: string }> {
  const handle = canRememberDir ? await getMeta<FileSystemDirectoryHandle>(HANDLE_KEY) : undefined;
  return { handle, name: handle?.name ?? (await getMeta<string>(NAME_KEY)) };
}

/** Whether a remembered folder can be read without asking (browsers ask again after a restart). */
export async function hasPermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  return !handle.queryPermission || (await handle.queryPermission({ mode: 'read' })) === 'granted';
}

/** Ask to read a remembered folder again. Must run from a click. */
async function ensurePermission(handle: FileSystemDirectoryHandle): Promise<void> {
  if (await hasPermission(handle)) return;
  if (handle.requestPermission && (await handle.requestPermission({ mode: 'read' })) === 'granted') return;
  throw new Error('The browser was not allowed to read the stats folder.');
}

const aborted = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

/** Largest stats file read (bytes), as the desktop app. Real ones are a few KB to a few hundred. */
export const MAX_STATS_BYTES = 4 << 20;

/** As the desktop app: a plain "… Stats.csv" file name, no folders. */
export const isStatsName = (n: string) => n.endsWith(' Stats.csv') && !/[/\\:]/.test(n);

/**
 * Whether a picked folder is KovaaK's stats folder: it holds stats files, or it's
 * the `stats` folder of an install with no runs yet (the browser doesn't say
 * where a folder is, so only its own name can be checked).
 */
export function checkStatsFolder(name: string, fileNames: readonly string[]): void {
  if (fileNames.some(isStatsName) || name.toLowerCase() === 'stats') return;
  throw new Error(`"${name}" isn't KovaaK's stats folder: it has no "… Stats.csv" files. It's usually …\\steamapps\\common\\FPSAimTrainer\\FPSAimTrainer\\stats.`);
}

/** Let the user pick the stats folder. Returns null if cancelled. */
export async function pickWebDir(): Promise<WebStatsDir | null> {
  if (canRememberDir) {
    try {
      const handle = await window.showDirectoryPicker!({ id: 'kovaaks-stats', mode: 'read' });
      const names: string[] = [];
      for await (const entry of handle.values()) if (entry.kind === 'file') names.push(entry.name);
      checkStatsFolder(handle.name, names);
      await setMeta(HANDLE_KEY, handle);
      return { kind: 'handle', handle };
    } catch (e) {
      if (aborted(e)) return null;
      throw e;
    }
  }
  const files = await pickFolderFiles();
  if (!files?.length) return null;
  // "stats/2024.01.01-....csv" → "stats".
  const name = files[0].webkitRelativePath.split('/')[0] || 'stats';
  checkStatsFolder(
    name,
    files.filter((f) => f.webkitRelativePath.split('/').length <= 2).map((f) => f.name),
  );
  await setMeta(NAME_KEY, name);
  return { kind: 'files', name, files };
}

/** <input type="file" webkitdirectory>: the files of one folder, or null if cancelled. */
function pickFolderFiles(): Promise<File[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.webkitdirectory = true;
    input.addEventListener('change', () => resolve(input.files ? [...input.files] : null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/** Import every stats file in the folder that is not in the database yet. */
export async function syncWebDir(dir: WebStatsDir): Promise<ImportResult> {
  if (dir.kind === 'files') {
    // Only the folder's own files, as on desktop (not those in subfolders).
    const top = dir.files.filter((f) => f.webkitRelativePath.split('/').length <= 2);
    const byName = new Map(top.map((f) => [f.name, f]));
    return importByName([...byName.keys()], readFiles((n) => byName.get(n)));
  }
  const { handle } = dir;
  await ensurePermission(handle);
  const files = new Map<string, FileSystemFileHandle>();
  for await (const entry of handle.values()) if (entry.kind === 'file') files.set(entry.name, entry);
  return importByName([...files.keys()], readFiles(async (n) => files.get(n)?.getFile()));
}

const readFiles =
  (get: (name: string) => File | undefined | Promise<File | undefined>): BatchReader =>
  (names) =>
    Promise.all(
      names.map(async (name) => {
        try {
          if (!isStatsName(name)) return { name, error: 'not a stats file' };
          const file = await get(name);
          if (!file) return { name, error: 'not found' };
          if (file.size > MAX_STATS_BYTES) return { name, error: 'too large for a stats file' };
          return { name, text: await file.text() };
        } catch (e) {
          return { name, error: e instanceof Error ? e.message : String(e) };
        }
      }),
    );
