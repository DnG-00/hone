// Moments for the Advice card's evidence (tiles and clips), kept for the session:
// decoding and analysing a whole recording is the slow part.
import { db } from '../db';
import { evidenceTimes, type Moment } from './evidence';
import { analyseRecording, type RecordingAnalysis } from './recordingAnalysis';
import { loadTrace, type AimRecording } from './store';

// Analyses only for the last few recordings (they are large); moments for all.
const momentCache = new Map<string, Moment[]>();
const analysed = new Map<string, RecordingAnalysis | null>();
const KEEP_ANALYSED = 6;

/** A recording's analysis if it is still cached (undefined if not). */
export const cachedAnalysis = (id: string) => analysed.get(id);

export async function analyseRec(rec: AimRecording): Promise<RecordingAnalysis | null> {
  if (analysed.has(rec.id)) return analysed.get(rec.id)!;
  const trace = rec.hasTrace ? await loadTrace(rec.id) : null;
  const run = trace && rec.runId ? await db.runs.get(rec.runId) : undefined;
  const out = analyseRecording(rec, trace, run);
  analysed.set(rec.id, out);
  while (analysed.size > KEEP_ANALYSED) analysed.delete(analysed.keys().next().value!);
  return out;
}

// One analysis at a time, with a break between, so several tiles loading at once
// don't hold up the page.
let queue: Promise<unknown> = Promise.resolve();

/** Where in a recording the habit (`group`) showed up, worst first. */
export function momentsFor(rec: AimRecording, group: string): Promise<Moment[]> {
  const key = `${rec.id}:${group}`;
  const hit = momentCache.get(key);
  if (hit) return Promise.resolve(hit);
  const next = queue.then(async () => {
    if (momentCache.has(key)) return momentCache.get(key)!;
    await new Promise((r) => setTimeout(r, 0));
    const a = await analyseRec(rec);
    const out = a ? evidenceTimes(group, a.analysis, a.frames) : [];
    momentCache.set(key, out);
    return out;
  });
  queue = next.catch(() => {});
  return next;
}
