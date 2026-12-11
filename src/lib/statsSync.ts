// The KovaaK's stats folder: found through Steam (or picked), synced on start,
// then watched. One instance for the app; components subscribe to it.
// In the browser the folder is picked, synced on start where the browser
// remembers it (Chrome, Edge), and synced again on request: no watching.
import { useSyncExternalStore } from 'react';
import { chooseStatsDir, isDesktop, resolveStatsDir, syncStatsDir, watchStatsDir } from './desktop';
import type { ImportResult } from './importer';
import { errorMessage } from './format';
import { dirName, hasPermission, pickWebDir, savedWebDir, syncWebDir, type WebStatsDir } from './webStats';

/** Where KovaaK's keeps its stats on a default Steam install, and how to find it in Steam. */
export const USUAL_STATS_DIR = 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\FPSAimTrainer\\FPSAimTrainer\\stats';
export const STATS_DIR_IN_STEAM = "right-click KovaaK's → Manage → Browse local files → FPSAimTrainer → stats";

export type SyncStatus = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; result: ImportResult; at: number } | { kind: 'error'; message: string };

export interface SyncState {
  /** undefined = still looking, null = not found. */
  dir: string | null | undefined;
  status: SyncStatus;
}

let state: SyncState = { dir: undefined, status: { kind: 'idle' } };
const listeners = new Set<() => void>();
let stopWatch: (() => void) | undefined;
let started = false;

function set(next: Partial<SyncState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

async function run(task: () => Promise<ImportResult>) {
  set({ status: { kind: 'busy' } });
  try {
    set({ status: { kind: 'done', result: await task(), at: Date.now() } });
  } catch (e) {
    set({ status: { kind: 'error', message: errorMessage(e) } });
  }
}

/** Sync `dir` once, then watch it for new runs. */
async function watchDir(dir: string) {
  stopWatch?.();
  stopWatch = undefined;
  set({ dir });
  await run(() => syncStatsDir(dir));
  if (state.dir !== dir) return;
  try {
    const unlisten = await watchStatsDir(dir, (r) => {
      if (r.added || r.failed.length) set({ status: { kind: 'done', result: r, at: Date.now() } });
    });
    if (state.dir === dir) stopWatch = unlisten;
    else unlisten();
  } catch (e) {
    set({ status: { kind: 'error', message: errorMessage(e) } });
  }
}

// ---- Web build -----------------------------------------------------------------

/** The folder the browser can read again without picking (a remembered handle). */
let webDir: WebStatsDir | undefined;

/** Sync a remembered folder on start if the browser still allows reading it; otherwise wait for a click. */
async function startWeb() {
  const { handle, name } = await savedWebDir();
  if (!handle) return set({ dir: name ?? null });
  const dir: WebStatsDir = { kind: 'handle', handle };
  webDir = dir;
  set({ dir: handle.name });
  if (await hasPermission(handle)) await run(() => syncWebDir(dir));
}

async function changeWebDir() {
  let picked: WebStatsDir | null;
  try {
    picked = await pickWebDir();
  } catch (e) {
    return set({ status: { kind: 'error', message: errorMessage(e) } });
  }
  if (!picked) return;
  // Picked files can't be read again later: only a handle is kept.
  webDir = picked.kind === 'handle' ? picked : undefined;
  set({ dir: dirName(picked) });
  await run(() => syncWebDir(picked));
}

const rescanWeb = () => (webDir ? run(() => syncWebDir(webDir!)) : changeWebDir());

// ---- Both -----------------------------------------------------------------------

/** Find the folder and start watching. Once per app. */
export function startStatsSync(): void {
  if (started) return;
  started = true;
  if (!isDesktop) {
    startWeb().catch((e) => set({ dir: null, status: { kind: 'error', message: errorMessage(e) } }));
    return;
  }
  resolveStatsDir().then(
    (found) => (found ? watchDir(found) : set({ dir: null })),
    (e) => set({ dir: null, status: { kind: 'error', message: errorMessage(e) } }),
  );
}

export const rescanStats = () => (!isDesktop ? rescanWeb() : state.dir ? run(() => syncStatsDir(state.dir!)) : Promise.resolve());

/** Let the user pick the folder. */
export async function changeStatsDir(): Promise<void> {
  if (!isDesktop) return changeWebDir();
  let picked: string | null;
  try {
    picked = await chooseStatsDir();
  } catch (e) {
    // Not KovaaK's stats folder: say why, and keep the one in use.
    return set({ status: { kind: 'error', message: errorMessage(e) } });
  }
  if (!picked) return;
  if (picked === state.dir) return rescanStats();
  await watchDir(picked);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/**
 * The stats folder is found and not mid-import, so any finished KovaaK's run
 * has had its chance to be imported (and linked to its recording).
 */
export const statsFolderReady = () => typeof state.dir === 'string' && state.status.kind !== 'busy';

export const useStatsSync = () => useSyncExternalStore(subscribe, () => state);
