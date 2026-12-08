// The KovaaK's stats folder: found through Steam (or picked), synced on start,
// then watched. One instance for the app; components subscribe to it.
import { useSyncExternalStore } from 'react';
import { chooseStatsDir, resolveStatsDir, syncStatsDir, watchStatsDir } from './desktop';
import type { ImportResult } from './importer';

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

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function run(task: () => Promise<ImportResult>) {
  set({ status: { kind: 'busy' } });
  try {
    set({ status: { kind: 'done', result: await task(), at: Date.now() } });
  } catch (e) {
    set({ status: { kind: 'error', message: message(e) } });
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
    set({ status: { kind: 'error', message: message(e) } });
  }
}

/** Find the folder and start watching. Once per app. */
export function startStatsSync(): void {
  if (started) return;
  started = true;
  resolveStatsDir().then(
    (found) => (found ? watchDir(found) : set({ dir: null })),
    (e) => set({ dir: null, status: { kind: 'error', message: message(e) } }),
  );
}

export const rescanStats = () => (state.dir ? run(() => syncStatsDir(state.dir!)) : Promise.resolve());

/** Let the user pick the folder. */
export async function changeStatsDir(): Promise<void> {
  const picked = await chooseStatsDir();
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
