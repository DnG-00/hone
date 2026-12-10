import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { loadTrace, type AimRecording } from '../../../lib/aim/store';
import type { AimTrace } from '../../../lib/aim/types';
import { db } from '../../../lib/db';
import { href } from '../../../lib/router';
import type { Run } from '../../../lib/types';

/**
 * One recording with its KovaaK's run and replay data, for the recording page.
 * `rec` is null when there's no such recording; `run` and `trace` are null when
 * it has none. `loading` stays true until all three belong to this recording.
 */
export function useRecording(id: string) {
  // null: no such recording (undefined: still loading).
  const rec = useLiveQuery(() => db.aimRecordings.get(id).then((r) => r ?? null), [id]);
  // A KovaaK's recording waiting for its stats file is saved again under a new
  // id once linked: remember its time, then follow it to the linked one.
  const [waiting, setWaiting] = useState<{ id: string; game: string; start: number; end: number } | null>(null);
  if (rec?.pendingRun && waiting?.id !== id) setWaiting({ id, game: rec.game, start: rec.startedAt.getTime(), end: rec.endedAt.getTime() });
  const linked = useLiveQuery(async () => {
    if (rec !== null || waiting?.id !== id) return null;
    const near = await db.aimRecordings.where('startedAt').between(new Date(waiting.start - 120_000), new Date(waiting.end)).toArray();
    // The linked one is the same game's recording over the same time (trimmed to the run, or reaching back to its start).
    const same = (r: AimRecording) => r.game === waiting.game && !r.pendingRun && r.startedAt.getTime() < waiting.end && r.endedAt.getTime() > waiting.start;
    return near.find(same)?.id ?? null;
  }, [rec, waiting, id]);
  useEffect(() => {
    if (linked) location.replace(href({ page: 'aimRecording', id: linked }));
  }, [linked]);
  // Live queries keep their last result until a new one arrives, so after Previous/Next
  // these can briefly belong to the last recording: use them only once they match
  // this one (undefined = still loading).
  const runRow = useLiveQuery(async () => (rec?.runId ? ((await db.runs.get(rec.runId)) ?? null) : null), [rec?.runId]);
  let run: Run | null | undefined = null;
  if (rec?.runId) run = runRow === null || runRow?.id === rec.runId ? runRow : undefined;
  // Read apart from the recording: the trace only changes when the replay data is removed.
  const traceRow = useLiveQuery(async () => (rec?.hasTrace ? { id: rec.id, trace: await loadTrace(rec.id) } : null), [rec?.id, rec?.hasTrace]);
  let trace: AimTrace | null | undefined = null;
  if (rec?.hasTrace) trace = traceRow?.id === rec.id ? traceRow.trace : undefined;
  // Wait for the replay data and run too, so the page doesn't flash "Replay removed" or show the last recording's.
  const loading = rec === undefined || !!linked || (!!rec && (trace === undefined || run === undefined));
  return { rec, run, trace, loading };
}
