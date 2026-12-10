// Moments in a recording where a habit (a `Check.group`) showed up, for the
// Advice card's evidence clips. Pure: the popup decodes and analyses.
import { MISS_LABELS, nearest, type AimAnalysis, type MissKind } from './analysis';
import type { AimFrame } from './types';

export interface Moment {
  /** Epoch ms. */
  t: number;
  /** What happened there, e.g. "Overshoot · 1.6 radii". */
  label: string;
  /** A miss kind or replay colour key, for the chip. */
  tone: string;
}

/** Moments shown per recording. */
export const MOMENTS_PER_RECORDING = 5;
/** Clips per recording in the popup, and in total. */
export const CLIPS_PER_RECORDING = 3;
export const MAX_CLIPS = 10;
/** Window length for shaky / vertical tracking moments, ms. */
const WINDOW_MS = 2000;

/** Moments in one recording are at least this far apart (ms), so their clips (±1.5 s) don't overlap. */
export const MOMENT_GAP_MS = 3000;

/** The worst few, worst first, skipping any too close to one already picked. */
function top<T extends { t: number }>(xs: T[], score: (x: T) => number): T[] {
  const out: T[] = [];
  for (const x of [...xs].sort((a, b) => score(b) - score(a))) {
    if (out.length >= MOMENTS_PER_RECORDING) break;
    if (out.every((o) => Math.abs(o.t - x.t) >= MOMENT_GAP_MS)) out.push(x);
  }
  return out;
}

/** Up to five moments in this recording where `group` happened, worst first. */
export function evidenceTimes(group: string, a: AimAnalysis, frames: readonly AimFrame[] = []): Moment[] {
  if (group.startsWith('miss-')) {
    const kind = group.slice(5) as MissKind;
    const shots = a.shots.filter((s) => !s.hit && s.kind === kind);
    return top(shots, (s) => s.errRadii).map((s) => ({ t: s.t, label: `${MISS_LABELS[kind]} · ${s.errRadii.toFixed(1)} radii off`, tone: kind }));
  }
  if (group.startsWith('lean-')) {
    // errX/errY: the target relative to the crosshair, so leaning right = target to the left.
    const side = group.slice(5);
    const off = (s: { errX: number; errY: number }) =>
      side === 'right' ? -s.errX : side === 'left' ? s.errX : side === 'below' ? -s.errY : s.errY;
    const shots = a.shots.filter((s) => !s.hit && off(s) > 0);
    return top(shots, off).map((s) => ({ t: s.t, label: `Missed ${off(s).toFixed(2)}° ${side === 'left' || side === 'right' ? `to the ${side}` : side}`, tone: s.kind ?? 'static' }));
  }
  if (group === 'slow-reaction') {
    const starts = a.flicks.filter((f) => f.reactionMs !== null).map((f) => ({ t: f.t - f.flickMs - f.reactionMs!, ms: f.reactionMs! }));
    return top(starts, (f) => f.ms).map((f) => ({ t: f.t, label: `Started moving after ${Math.round(f.ms)} ms`, tone: 'late' }));
  }
  const misses = a.track?.misses ?? [];
  const tracking = (kind: 'overshoot' | 'undershoot', label: string) =>
    top(
      misses.filter((m) => m.group === 'tracking' && m.kind === kind),
      (m) => m.endT - m.startT,
    ).map((m) => ({ t: m.t, label: `${label} for ${Math.round(m.endT - m.startT)} ms`, tone: kind }));
  if (group === 'trails' || group === 'tracking-undershoot') return tracking('undershoot', 'Behind');
  if (group === 'leads' || group === 'tracking-overshoot') return tracking('overshoot', 'Past it');
  if (group === 'dash-flicks')
    return top(
      misses.filter((m) => m.group === 'dash' && m.kind !== 'landed'),
      (m) => m.distDeg,
    ).map((m) => ({ t: m.t, label: `Dash flick ${m.kind === 'overshoot' ? 'went past' : 'stopped short'} by ${m.distDeg.toFixed(1)}°`, tone: m.kind }));
  if (group === 'slow-turns') {
    const turns = (a.track?.events ?? []).filter((e) => e.kind === 'turn' && e.followMs !== null);
    return top(turns, (e) => e.followMs!).map((e) => ({ t: e.t, label: `Followed the turn after ${Math.round(e.followMs!)} ms`, tone: 'late' }));
  }
  if (group === 'shaky-tracking' || group === 'shaky-clicking')
    return top(
      a.shake.map((s) => ({ ...s, t: (s.start + s.end) / 2 })),
      (s) => s.end - s.start,
    ).map((s) => ({ t: s.t, label: `Shaking for ${((s.end - s.start) / 1000).toFixed(1)} s`, tone: 'off' }));
  if (group === 'vertical-tracking') return windows(group, frames);
  return [];
}

/**
 * The worst 2 s windows while tracking: shaky = the most frame-to-frame wobble
 * in the error, vertical = the largest vertical error. In screen pixels: only
 * the order within one recording matters.
 */
function windows(group: string, frames: readonly AimFrame[]): Moment[] {
  const out: { t: number; score: number }[] = [];
  let i = 0;
  while (i < frames.length) {
    const t0 = frames[i].t;
    let sum = 0;
    let n = 0;
    let prev: { x: number; y: number; id: number } | null = null;
    let j = i;
    for (; j < frames.length && frames[j].t < t0 + WINDOW_MS; j++) {
      const tg = nearest(frames[j].targets);
      if (!tg) {
        prev = null;
        continue;
      }
      if (group === 'vertical-tracking') {
        sum += tg.y * tg.y;
        n++;
      } else if (prev && prev.id === tg.id) {
        // Change in the error from the last frame: smooth following barely changes it.
        sum += (tg.x - prev.x) ** 2 + (tg.y - prev.y) ** 2;
        n++;
      }
      prev = { x: tg.x, y: tg.y, id: tg.id };
    }
    if (n >= 10) out.push({ t: t0 + WINDOW_MS / 2, score: Math.sqrt(sum / n) });
    i = Math.max(j, i + 1);
  }
  const label = group === 'vertical-tracking' ? 'Large vertical error' : 'Shaky tracking';
  return top(out, (w) => w.score).map((w, k) => ({ t: w.t, label: k === 0 ? `${label} (worst stretch)` : label, tone: 'off' }));
}

export interface Clip<R> {
  rec: R;
  moment: Moment;
}

/**
 * Clips across recordings for the popup: round-robin over recordings (newest
 * first, as given) so it shows the habit in different runs, at most
 * CLIPS_PER_RECORDING each and MAX_CLIPS in all.
 */
export function gatherClips<R>(lists: readonly { rec: R; moments: readonly Moment[] }[]): Clip<R>[] {
  const out: Clip<R>[] = [];
  for (let round = 0; round < CLIPS_PER_RECORDING; round++)
    for (const { rec, moments } of lists) {
      if (out.length >= MAX_CLIPS) return out;
      const m = moments[round];
      if (m) out.push({ rec, moment: m });
    }
  return out;
}
