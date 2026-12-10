// Splitting the continuous capture stream into recordings (one per attempt),
// and linking KovaaK's recordings to the run they belong to.
import type { Run } from '../types';
import type { AimClick, AimFrame } from './types';

/** A gap in frames this long means capture stopped (focus lost, game paused). */
export const GAP_MS = 2000;
/** This long without targets ends a recording (menu, results screen). */
export const IDLE_MS = 3000;
/** Shorter recordings are dropped. */
export const MIN_MS = 3000;
/** How much history the capture keeps (src-tauri/src/aim/mod.rs, Recorder::new). */
export const BUFFER_MS = 10 * 60_000;

/**
 * Where to start taking frames from the capture when the page (re)starts: just
 * after the last saved recording, as far back as the capture's history goes. A
 * recording in progress during a reload is then rebuilt from its real start
 * (the frames taken before were only in the old page's memory), and nothing
 * already saved is read again.
 */
export function resumeFrom(now: number, lastSavedEnd: number | null): number {
  return Math.max(now - BUFFER_MS, lastSavedEnd === null ? -Infinity : lastSavedEnd + 1);
}

export interface Segment {
  frames: AimFrame[];
  clicks: AimClick[];
  start: number;
  end: number;
}

export interface SplitResult {
  /** Finished recordings. */
  done: Segment[];
  /** Frames and clicks of a recording that may still continue; pass them in again with the next batch. */
  rest: { frames: AimFrame[]; clicks: AimClick[] };
}

/**
 * Split frames (in time order) into recordings: a recording is a run of frames
 * with targets, ending at a gap of GAP_MS without frames or IDLE_MS without
 * targets. The last recording is only finished when `now` is past its idle
 * time; otherwise it is returned in `rest`.
 */
export function splitRecordings(
  frames: readonly AimFrame[],
  clicks: readonly AimClick[],
  now: number,
): SplitResult {
  const done: Segment[] = [];
  let first = -1; // index of the first frame with targets in the current recording
  let last = -1; // index of the last frame with targets
  let lastT = -Infinity;

  const close = () => {
    if (first < 0) return;
    const start = frames[first].t;
    const end = frames[last].t;
    if (end - start >= MIN_MS) {
      done.push({
        frames: frames.slice(first, last + 1),
        clicks: clicks.filter((c) => c.t >= start - 200 && c.t <= end + 200),
        start,
        end,
      });
    }
    first = last = -1;
  };

  frames.forEach((f, i) => {
    if (first >= 0 && (f.t - lastT > GAP_MS || f.t - frames[last].t > IDLE_MS)) close();
    lastT = f.t;
    if (f.targets.length > 0) {
      if (first < 0) first = i;
      last = i;
    }
  });

  // The open recording: finished if it has been idle long enough.
  if (first >= 0 && now - frames[last].t > IDLE_MS) close();
  if (first >= 0) {
    const from = frames[first].t;
    return { done, rest: { frames: frames.slice(first), clicks: clicks.filter((c) => c.t >= from - 200) } };
  }
  // Nothing open: keep only the last few seconds of frames, in case targets appear.
  const keepFrom = now - IDLE_MS;
  return {
    done,
    rest: { frames: frames.filter((f) => f.t >= keepFrom), clicks: clicks.filter((c) => c.t >= keepFrom) },
  };
}

/** A KovaaK's run's time window (epoch ms): from Challenge Start to the file's time. */
export function runWindow(run: Run): { start: number; end: number } | null {
  const end = run.playedAt.getTime();
  if (!run.challengeStart) return null;
  const m = /^(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d+))?/.exec(run.challengeStart);
  if (!m) return null;
  const s = new Date(run.playedAt);
  s.setHours(+m[1], +m[2], +m[3], m[4] ? Math.round(+`0.${m[4]}` * 1000) : 0);
  let start = s.getTime();
  if (start > end + 1000) start -= 24 * 3600 * 1000; // started before midnight
  return { start, end };
}

/**
 * The run a recording belongs to: the run whose window overlaps it most,
 * covering at least half of the run. KovaaK's only.
 */
export function linkRun(seg: { start: number; end: number }, runs: readonly Run[]): Run | null {
  let best: Run | null = null;
  let bestOverlap = 0;
  for (const r of runs) {
    const w = runWindow(r);
    if (!w) continue;
    const overlap = Math.min(w.end, seg.end) - Math.max(w.start, seg.start);
    if (overlap > bestOverlap && overlap >= (w.end - w.start) / 2) {
      best = r;
      bestOverlap = overlap;
    }
  }
  return best;
}

/**
 * Every run a recording covers at least half of, in time order. Usually one,
 * but runs played back to back can end up in one recording when something on
 * the results screen in between was taken for a target.
 */
export function runsIn(seg: { start: number; end: number }, runs: readonly Run[]): Run[] {
  return runs
    .map((r) => ({ r, w: runWindow(r) }))
    .filter((x): x is { r: Run; w: { start: number; end: number } } => !!x.w && Math.min(x.w.end, seg.end) - Math.max(x.w.start, seg.start) >= (x.w.end - x.w.start) / 2)
    .sort((a, b) => a.w.start - b.w.start)
    .map((x) => x.r);
}

/**
 * Put frames and clicks from before a recording (from the capture's history)
 * in front of it. A recording starts at the first frame with a target, so a
 * run where the target wasn't found at first would otherwise lose its start.
 */
export function withEarlier(seg: Segment, earlier: { frames: readonly AimFrame[]; clicks: readonly AimClick[] }): Segment {
  const first = seg.frames[0]?.t ?? seg.start;
  const frames = earlier.frames.filter((f) => f.t < first);
  if (!frames.length) return seg;
  // The recording already has clicks from 200 ms before its first frame.
  const clicks = earlier.clicks.filter((c) => c.t < first - 200);
  return { frames: [...frames, ...seg.frames], clicks: [...clicks, ...seg.clicks], start: frames[0].t, end: seg.end };
}

/** Trim a recording to a run's window (with a little slack). */
export function trimTo(seg: Segment, w: { start: number; end: number }): Segment {
  const a = w.start - 300;
  const b = w.end + 300;
  const frames = seg.frames.filter((f) => f.t >= a && f.t <= b);
  if (frames.length < 2) return seg;
  return {
    frames,
    clicks: seg.clicks.filter((c) => c.t >= a && c.t <= b),
    start: frames[0].t,
    end: frames[frames.length - 1].t,
  };
}
