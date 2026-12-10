import { AlertCircle } from 'lucide-react';
import type { ImportResult } from '../../lib/importer';
import { Button } from './button';
import { Popover } from './menu';
import { plural } from '../../lib/format';

/** Result of an import: counts, and the failures in a popover. */
export function ImportSummary({ result }: { result: ImportResult }) {
  const { added, skipped, failed } = result;
  return (
    <span className="text-xs text-ink-3">
      {added ? plural(added, 'new run') : 'No new runs'}
      {skipped > 0 && ` · ${skipped} already imported`}
      {failed.length > 0 && (
        <>
          {' · '}
          <Popover
            align="start"
            className="w-[min(32rem,calc(100vw-2rem))]"
            trigger={
              <Button variant="link" className="text-xs text-bad">
                {failed.length} failed
              </Button>
            }
          >
            <FailureList failed={failed} />
          </Popover>
        </>
      )}
    </span>
  );
}

/** Failures grouped by error message, so one systematic problem shows as one line. */
function FailureList({ failed }: { failed: ImportResult['failed'] }) {
  const groups = new Map<string, string[]>();
  for (const f of failed) groups.set(f.error, [...(groups.get(f.error) ?? []), f.name]);
  const text = failed.map((f) => `${f.name}: ${f.error}`).join('\n');
  return (
    <div className="text-sm">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-medium text-ink">
          <AlertCircle className="size-4 text-bad" /> Files that could not be imported
        </span>
        <Button size="sm" variant="ghost" onClick={() => navigator.clipboard?.writeText(text)}>
          Copy all
        </Button>
      </div>
      <ul className="max-h-72 space-y-2 overflow-y-auto">
        {[...groups].map(([error, names]) => (
          <li key={error} className="rounded-md bg-surface-2 px-2 py-1.5">
            <div className="break-words font-mono text-xs text-bad">{error}</div>
            <div className="mt-1 truncate text-xs text-ink-3" title={names.join('\n')}>
              {plural(names.length, 'file')}, e.g. {names[0]}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
