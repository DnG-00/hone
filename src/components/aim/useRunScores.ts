import { useLiveQuery } from 'dexie-react-hooks';
import type { AimRecording } from '../../lib/aim/store';
import { db } from '../../lib/db';
import { fmtScore } from '../../lib/format';

/** Score of each recording's linked KovaaK's run, by run id (unlinked recordings have none). */
export function useRunScores(recordings: readonly AimRecording[]): ReadonlyMap<string, number> {
  const ids = recordings.flatMap((r) => (r.runId ? [r.runId] : []));
  const key = ids.join(',');
  const runs = useLiveQuery(() => db.runs.bulkGet(ids), [key]);
  const scores = new Map<string, number>();
  for (const run of runs ?? []) if (run) scores.set(run.id, run.score);
  return scores;
}

/** A recording's score, or a dash when it has no linked run. */
export const scoreText = (r: AimRecording, scores: ReadonlyMap<string, number>) => {
  const s = r.runId ? scores.get(r.runId) : undefined;
  return s === undefined ? '–' : fmtScore(s);
};
