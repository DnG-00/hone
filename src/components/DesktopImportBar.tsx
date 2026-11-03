import { useCallback, useEffect, useState } from 'react';
import { chooseStatsDir, resolveStatsDir, syncStatsDir, watchStatsDir } from '../lib/desktop';
import type { ImportResult } from '../lib/importer';
import { btn, primary, secondary, StatusText, type Status } from './ImportBar';

/**
 * Desktop import controls: the folder is found through Steam (or picked once),
 * synced on start, then watched so new runs import as soon as a challenge ends.
 */
export function DesktopImportBar() {
  // undefined = still looking, null = not found
  const [dir, setDir] = useState<string | null>();
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  useEffect(() => {
    resolveStatsDir().then(
      (found) => {
        if (found) setStatus({ kind: 'busy' });
        setDir(found);
      },
      (e) => {
        setDir(null);
        setStatus({ kind: 'error', message: String(e) });
      },
    );
  }, []);

  const run = useCallback(async (task: () => Promise<ImportResult>) => {
    setStatus({ kind: 'busy' });
    try {
      setStatus({ kind: 'done', result: await task() });
    } catch (e) {
      setStatus({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  // Sync once, then keep watching while this folder is selected.
  // Status is already 'busy' here (set wherever `dir` changes).
  useEffect(() => {
    if (!dir) return;
    let stop: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      try {
        const result = await syncStatsDir(dir);
        if (cancelled) return;
        setStatus({ kind: 'done', result });
        const unlisten = await watchStatsDir(dir, (r) => {
          if (r.added || r.failed.length) setStatus({ kind: 'done', result: r });
        });
        if (cancelled) unlisten();
        else stop = unlisten;
      } catch (e) {
        if (!cancelled) setStatus({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [dir]);

  const change = async () => {
    const picked = await chooseStatsDir();
    if (!picked) return;
    if (picked === dir) return run(() => syncStatsDir(picked));
    setStatus({ kind: 'busy' });
    setDir(picked);
  };

  if (dir === undefined) return <span className="text-sm text-ink-3">Looking for KovaaK's…</span>;

  if (dir === null) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-ink-2">Stats folder not found</span>
        <button className={primary} onClick={change}>
          Choose stats folder
        </button>
        <StatusText status={status} />
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="flex items-center gap-1.5 text-sm text-ink-2" title={dir}>
        <span className="inline-block size-2 rounded-full bg-good" aria-hidden />
        {status.kind === 'busy' ? 'Importing…' : 'Watching for new runs'}
      </span>
      <button className={secondary} disabled={status.kind === 'busy'} onClick={() => run(() => syncStatsDir(dir))}>
        Rescan
      </button>
      <button className={`${btn} text-ink-3 hover:text-ink`} onClick={change}>
        Change folder
      </button>
      <StatusText status={status} />
    </div>
  );
}
