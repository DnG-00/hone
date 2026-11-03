import { useEffect, useRef, useState } from 'react';
import {
  forgetDirectory,
  getSavedDirectory,
  importFiles,
  pickDirectory,
  supportsDirectoryHandle,
  syncDirectory,
  type ImportResult,
} from '../lib/importer';

export type Status = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; result: ImportResult } | { kind: 'error'; message: string };

export const btn =
  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-50';
export const primary = `${btn} bg-accent text-white hover:brightness-110`;
export const secondary = `${btn} border border-line bg-surface text-ink hover:bg-surface-2`;

export function ImportBar() {
  const [dir, setDir] = useState<FileSystemDirectoryHandle>();
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (supportsDirectoryHandle) getSavedDirectory().then(setDir);
  }, []);

  // React does not know the non-standard webkitdirectory attribute.
  useEffect(() => {
    inputRef.current?.setAttribute('webkitdirectory', '');
  }, []);

  async function run(task: () => Promise<ImportResult>) {
    setStatus({ kind: 'busy' });
    try {
      setStatus({ kind: 'done', result: await task() });
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return setStatus({ kind: 'idle' });
      setStatus({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }

  const choose = () =>
    run(async () => {
      const handle = await pickDirectory();
      setDir(handle);
      return syncDirectory(handle);
    });

  const busy = status.kind === 'busy';

  return (
    <div className="flex flex-wrap items-center gap-2">
      {supportsDirectoryHandle && dir && (
        <>
          <button className={primary} disabled={busy} onClick={() => run(() => syncDirectory(dir))}>
            {busy ? 'Syncing…' : 'Sync'}
          </button>
          <button className={secondary} disabled={busy} onClick={choose} title={`Current folder: ${dir.name}`}>
            Change folder
          </button>
          <button
            className={`${btn} text-ink-3 hover:text-ink`}
            disabled={busy}
            onClick={async () => {
              await forgetDirectory();
              setDir(undefined);
            }}
          >
            Forget
          </button>
        </>
      )}
      {supportsDirectoryHandle && !dir && (
        <button className={primary} disabled={busy} onClick={choose}>
          {busy ? 'Importing…' : 'Choose stats folder'}
        </button>
      )}
      <label className={supportsDirectoryHandle ? `${btn} cursor-pointer text-ink-3 hover:text-ink` : `${primary} cursor-pointer`}>
        {supportsDirectoryHandle ? 'Upload folder' : busy ? 'Importing…' : 'Import stats folder'}
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          disabled={busy}
          onChange={(e) => {
            const files = e.currentTarget.files;
            if (files?.length) run(() => importFiles(files));
            e.currentTarget.value = '';
          }}
        />
      </label>
      <StatusText status={status} />
    </div>
  );
}

export function StatusText({ status }: { status: Status }) {
  const [open, setOpen] = useState(false);
  if (status.kind === 'error') return <span className="text-sm text-bad">{status.message}</span>;
  if (status.kind !== 'done') return null;
  const { added, skipped, failed } = status.result;
  return (
    <span className="relative text-sm text-ink-2">
      {added ? `${added} new run${added === 1 ? '' : 's'}` : 'No new runs'}
      {skipped > 0 && ` · ${skipped} already imported`}
      {failed.length > 0 && (
        <>
          {' · '}
          <button className="text-bad underline decoration-dotted underline-offset-2" onClick={() => setOpen(!open)}>
            {failed.length} failed
          </button>
        </>
      )}
      {open && failed.length > 0 && <FailureList failed={failed} onClose={() => setOpen(false)} />}
    </span>
  );
}

/** Failures grouped by error message, so one systematic problem shows as one line. */
function FailureList({ failed, onClose }: { failed: ImportResult['failed']; onClose: () => void }) {
  const groups = new Map<string, string[]>();
  for (const f of failed) {
    const list = groups.get(f.error) ?? [];
    list.push(f.name);
    groups.set(f.error, list);
  }
  const text = failed.map((f) => `${f.name}: ${f.error}`).join('\n');
  return (
    <div className="absolute right-0 top-full z-10 mt-2 w-[min(32rem,calc(100vw-2rem))] rounded-lg border border-line bg-surface p-3 text-left shadow-xl">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-medium text-ink">Files that could not be imported</span>
        <span className="flex gap-3 text-xs">
          <button className="text-accent" onClick={() => navigator.clipboard?.writeText(text)}>
            Copy all
          </button>
          <button className="text-ink-3 hover:text-ink" onClick={onClose}>
            Close
          </button>
        </span>
      </div>
      <ul className="max-h-72 space-y-2 overflow-y-auto">
        {[...groups].map(([error, names]) => (
          <li key={error} className="rounded-md bg-surface-2 px-2 py-1.5">
            <div className="break-words font-mono text-xs text-bad">{error}</div>
            <div className="mt-1 truncate text-xs text-ink-3" title={names.join('\n')}>
              {names.length} file{names.length === 1 ? '' : 's'}, e.g. {names[0]}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
