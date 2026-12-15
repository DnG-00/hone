// Background check for changes to imported benchmark sheets. Google gives no
// "last modified" for a public sheet without an API key, so each sheet's tabs
// are read again and compared with what's stored (`diffBenchmarks`). Nothing is
// saved to the benchmarks themselves: the user decides whether to Refresh.
import { useLiveQuery } from 'dexie-react-hooks';
import { diffBenchmarks, fetchSheetInfo, fetchTabData, type OnlineTab, type SheetChanges } from './benchmark';
import { db, getMeta, setMeta } from './db';

/** Setting: check sheets at launch (default on). */
const SETTING_KEY = 'benchmarkUpdateCheck';
/** Per-sheet results, `Record<sheetId, UpdateEntry>`. */
const KEY = 'benchmarkUpdates';
/** A sheet is checked again at most this often. */
const INTERVAL_MS = 6 * 60 * 60 * 1000;

interface UpdateEntry {
  checkedAt: number;
  changes: SheetChanges | null;
  /** Fingerprint of `changes`, so a dismissed change stays dismissed but a new one shows. */
  hash?: string;
  dismissedHash?: string;
}

/** A change online that the user hasn't refreshed or dismissed. */
export interface PendingUpdate {
  changes: SheetChanges;
  hash: string;
}

type Entries = Record<string, UpdateEntry>;

const loadEntries = async () => (await getMeta<Entries>(KEY)) ?? {};

/** Read-modify-write one sheet's entry in a transaction, so concurrent checks don't overwrite each other. */
async function updateEntry(sheetId: string, f: (e: UpdateEntry | undefined) => UpdateEntry | undefined): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    const all = await loadEntries();
    const next = f(all[sheetId]);
    if (next) all[sheetId] = next;
    else delete all[sheetId];
    await setMeta(KEY, all);
  });
}

/** Short stable fingerprint of a JSON-able value (djb2). */
function fingerprint(v: unknown): string {
  const s = JSON.stringify(v);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export async function updateCheckEnabled(): Promise<boolean> {
  return (await getMeta<boolean>(SETTING_KEY)) ?? true;
}

/** Turn the launch check on or off; off also forgets every pending notice. */
export async function setUpdateCheckEnabled(on: boolean): Promise<void> {
  await setMeta(SETTING_KEY, on);
  if (on) void checkBenchmarkUpdates();
  else await setMeta(KEY, {});
}

/** Forget a sheet's check result: after a Refresh or re-import, or when it's removed. */
export async function clearBenchmarkUpdate(sheetId: string): Promise<void> {
  await updateEntry(sheetId, () => undefined);
}

/** Hide a sheet's current change until the sheet changes again. */
export async function dismissBenchmarkUpdate(sheetId: string, hash: string): Promise<void> {
  await updateEntry(sheetId, (e) => e && { ...e, dismissedHash: hash });
}

/** Read one sheet online and compare it with its stored tabs. Throws when the sheet can't be reached at all. */
async function checkSheet(sheetId: string): Promise<SheetChanges | null> {
  const stored = await db.benchmarks.where('sheetId').equals(sheetId).toArray();
  if (!stored.length) return null;
  const info = await fetchSheetInfo(sheetId);
  // Without the tab list, only the stored tabs can be checked (none reported added or removed).
  const tabs = info.tabs.length ? info.tabs : stored.map((b) => ({ gid: b.gid, name: b.tabName ?? b.title }));
  const online: OnlineTab[] = [];
  let read = 0;
  for (const t of tabs) {
    let data: OnlineTab['data'];
    try {
      data = await fetchTabData(sheetId, t.gid);
      read++;
    } catch {
      data = undefined; // unreadable this time: not counted as a change
    }
    online.push({ gid: t.gid, name: t.name, data });
  }
  if (!read) throw new Error('sheet unreachable');
  return diffBenchmarks(stored, online);
}

let running: Promise<void> | null = null;

/**
 * Check every imported sheet not checked in the last 6 hours, one after
 * another. Does nothing when the setting is off. Failures (offline, blocked)
 * are silent and retried next launch.
 */
export function checkBenchmarkUpdates(): Promise<void> {
  running ??= (async () => {
    try {
      if (!(await updateCheckEnabled())) return;
      const sheetIds = [...new Set((await db.benchmarks.toArray()).map((b) => b.sheetId))];
      const entries = await loadEntries();
      for (const sheetId of sheetIds) {
        if (Date.now() - (entries[sheetId]?.checkedAt ?? 0) < INTERVAL_MS) continue;
        // A Refresh during the check makes its result stale: compare import times before and after.
        const importedAt = async () => Math.max(0, ...(await db.benchmarks.where('sheetId').equals(sheetId).toArray()).map((b) => +b.importedAt));
        const before = await importedAt();
        let changes: SheetChanges | null;
        try {
          changes = await checkSheet(sheetId);
        } catch (e) {
          console.warn('benchmark update check', sheetId, e);
          continue;
        }
        if ((await importedAt()) !== before || !(await updateCheckEnabled())) continue;
        const hash = changes ? fingerprint(changes) : undefined;
        await updateEntry(sheetId, (e) => ({ checkedAt: Date.now(), changes, hash, dismissedHash: e?.dismissedHash }));
      }
    } finally {
      running = null;
    }
  })();
  return running;
}

let started = false;

/** Run the check once per app launch. */
export function startBenchmarkUpdateCheck(): void {
  if (started) return;
  started = true;
  checkBenchmarkUpdates().catch((e) => console.warn('benchmark update check', e));
}

/** Pending changes by sheet id: sheets still imported, check on, and not dismissed. */
export function usePendingUpdates(): Map<string, PendingUpdate> {
  return (
    useLiveQuery(async () => {
      const out = new Map<string, PendingUpdate>();
      if (!(await updateCheckEnabled())) return out;
      const [entries, benchmarks] = await Promise.all([loadEntries(), db.benchmarks.toArray()]);
      const sheets = new Set(benchmarks.map((b) => b.sheetId));
      for (const [sheetId, e] of Object.entries(entries)) {
        if (sheets.has(sheetId) && e.changes && e.hash && e.hash !== e.dismissedHash) out.set(sheetId, { changes: e.changes, hash: e.hash });
      }
      return out;
    }, []) ?? new Map()
  );
}

/** The launch check setting, live. */
export function useUpdateCheckEnabled(): boolean | undefined {
  return useLiveQuery(updateCheckEnabled, []);
}
