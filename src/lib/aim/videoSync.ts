// Automatic video sync (pure, tested). The same thing is measured in both the
// capture and the video: whether a target is under the crosshair. In the capture
// that comes from the detected targets; in the video, from how much of a small
// disk at the centre of the picture has the target's colour. The offset is the
// time shift at which the two agree best.
import type { ColorRange } from './settings';
import type { AimFrame } from './types';

/** Whether a target covered the crosshair, per captured frame (epoch ms). */
export interface OnTarget {
  t: number;
  on: boolean;
}

export function onTargetSeries(frames: readonly AimFrame[]): OnTarget[] {
  return frames.map((f) => ({ t: f.t, on: f.targets.some((g) => g.r > 0 && Math.hypot(g.x, g.y) <= g.r) }));
}

/** Median radius (screen px) of the targets under the crosshair; null when there were none. */
export function typicalRadius(frames: readonly AimFrame[]): number | null {
  const r: number[] = [];
  for (const f of frames) for (const g of f.targets) if (g.r > 0 && Math.hypot(g.x, g.y) <= g.r) r.push(g.r);
  if (!r.length) return null;
  r.sort((a, b) => a - b);
  return r[r.length >> 1];
}

/**
 * Times (epoch ms) to look at in the video: moments the crosshair went on or off
 * a target, one from each of `count` equal parts of the recording (the one nearest
 * the middle of its part), so the measurement isn't from one stretch only.
 */
export function syncMoments(series: readonly OnTarget[], count: number): number[] {
  if (series.length < 2) return [];
  const edges: number[] = [];
  for (let i = 1; i < series.length; i++) if (series[i].on !== series[i - 1].on) edges.push(series[i].t);
  if (!edges.length) return [];
  const from = series[0].t;
  const part = (series[series.length - 1].t - from) / count;
  const out: number[] = [];
  for (let k = 0; k < count; k++) {
    const mid = from + part * (k + 0.5);
    const inPart = edges.filter((t) => t >= from + part * k && t < from + part * (k + 1));
    if (inPart.length) out.push(inPart.reduce((a, b) => (Math.abs(b - mid) < Math.abs(a - mid) ? b : a)));
  }
  return out;
}

/** RGB (0..255) to HSV (h in degrees, s and v in 0..1), as `rgb_to_hsv` in detect.rs. */
export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const [rf, gf, bf] = [r / 255, g / 255, b / 255];
  const max = Math.max(rf, gf, bf);
  const d = max - Math.min(rf, gf, bf);
  let h = 0;
  if (d !== 0) {
    if (max === rf) {
      const k = ((gf - bf) / d) % 6;
      h = 60 * (k < 0 ? k + 6 : k);
    }
    else if (max === gf) h = 60 * ((bf - rf) / d + 2);
    else h = 60 * ((rf - gf) / d + 4);
  }
  return [h, max === 0 ? 0 : d / max, max];
}

/** Whether a colour is in the range, as `ColorRange::contains` in detect.rs. */
export function inRange(c: ColorRange, h: number, s: number, v: number): boolean {
  if (s < c.s_min || s > (c.s_max ?? 1) || v < c.v_min) return false;
  return c.h_min <= c.h_max ? h >= c.h_min && h <= c.h_max : h >= c.h_min || h <= c.h_max;
}

const WHITE: ColorRange = { h_min: 0, h_max: 360, s_min: 0, v_min: 0.85, s_max: 0.2 };

/**
 * Colours that could be the target's, from pixels around the crosshair: white and
 * the most common strongly coloured hues (as `colour_candidates` in detect.rs, but
 * without its upper limit: near the crosshair a target fills much of the picture).
 */
export function colourCandidates(pixels: readonly Uint8ClampedArray[]): ColorRange[] {
  const S_MIN = 0.45;
  const V_MIN = 0.35;
  const bins = new Array<number>(24).fill(0);
  let total = 0;
  let white = 0;
  for (const px of pixels) {
    for (let i = 0; i < px.length; i += 4) {
      const [h, s, v] = rgbToHsv(px[i], px[i + 1], px[i + 2]);
      total++;
      if (inRange(WHITE, h, s, v)) white++;
      if (s >= S_MIN && v >= V_MIN) bins[Math.min(23, Math.floor(h / 15))]++;
    }
  }
  const plausible = (n: number) => n >= Math.max(12, total * 0.01);
  const out: ColorRange[] = [];
  if (plausible(white)) out.push(WHITE);
  const order = bins.map((n, b) => [n, b]).filter(([n]) => plausible(n)).sort((a, b) => b[0] - a[0]);
  for (const [, b] of order.slice(0, 3)) {
    const centre = b * 15 + 7.5;
    out.push({ h_min: (centre - 20 + 360) % 360, h_max: (centre + 20) % 360, s_min: S_MIN, v_min: V_MIN, s_max: 1 });
  }
  return out;
}

/**
 * Share of the pixels within `radius` of the centre of a square RGBA crop (`size`
 * px wide) that have the target's colour.
 */
export function centreShare(px: Uint8ClampedArray, size: number, radius: number, colour: ColorRange): number {
  const c = (size - 1) / 2;
  let n = 0;
  let hit = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if ((x - c) ** 2 + (y - c) ** 2 > radius * radius) continue;
      const i = (y * size + x) * 4;
      const [h, s, v] = rgbToHsv(px[i], px[i + 1], px[i + 2]);
      n++;
      if (inRange(colour, h, s, v)) hit++;
    }
  }
  return n ? hit / n : 0;
}

/** One video frame: its time in the video (s) and the share of target colour at the centre. */
export interface VideoSample {
  m: number;
  share: number;
}

export interface SyncResult {
  /** Correction (ms) added to the video's start time. */
  offset: number;
  /** Correlation between the two signals at that offset (−1..1). */
  score: number;
}

/**
 * The offset (ms, between `min` and `max`) at which the video's centre colour
 * best follows whether the capture had a target under the crosshair, by
 * correlation. Several offsets often score the same (the capture is only so
 * finely timed): the middle of those is taken. Null when either signal doesn't
 * change, so there is nothing to line up.
 */
export function bestOffset(
  series: readonly OnTarget[],
  samples: readonly VideoSample[],
  videoStart: number,
  { min, max, step = 2 }: { min: number; max: number; step?: number },
): SyncResult | null {
  if (series.length < 2 || samples.length < 10) return null;
  const share = samples.map((s) => s.share);
  const mean = share.reduce((a, b) => a + b, 0) / share.length;
  const dv = share.map((s) => s - mean);
  const vv = dv.reduce((a, d) => a + d * d, 0);
  if (vv < 1e-6) return null;
  // The capture frame at or before each time.
  const stateAt = (t: number) => {
    let lo = 0;
    let hi = series.length - 1;
    if (t < series[0].t) return null;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (series[mid].t <= t) lo = mid;
      else hi = mid - 1;
    }
    return series[lo].on ? 1 : 0;
  };
  const scored: SyncResult[] = [];
  for (let offset = min; offset <= max; offset += step) {
    const c: number[] = [];
    const d: number[] = [];
    samples.forEach((s, i) => {
      const on = stateAt(videoStart + offset + s.m * 1000);
      if (on !== null) {
        c.push(on);
        d.push(dv[i]);
      }
    });
    if (c.length < 10) continue;
    const cm = c.reduce((a, b) => a + b, 0) / c.length;
    let cov = 0;
    let cc = 0;
    let dd = 0;
    for (let i = 0; i < c.length; i++) {
      cov += (c[i] - cm) * d[i];
      cc += (c[i] - cm) ** 2;
      dd += d[i] * d[i];
    }
    if (cc < 1e-9 || dd < 1e-9) continue;
    scored.push({ offset, score: cov / Math.sqrt(cc * dd) });
  }
  if (!scored.length) return null;
  // The run of offsets around the best one that score (almost) as well.
  let at = 0;
  scored.forEach((s, i) => {
    if (s.score > scored[at].score) at = i;
  });
  const top = scored[at].score;
  let lo = at;
  let hi = at;
  while (lo > 0 && scored[lo - 1].score >= top - 1e-3) lo--;
  while (hi < scored.length - 1 && scored[hi + 1].score >= top - 1e-3) hi++;
  return { offset: Math.round((scored[lo].offset + scored[hi].offset) / 2), score: top };
}

// ---- This PC's delay ----------------------------------------------------------
// Steam writes a frame to disk a little after capturing it, and video times are
// Steam's file times, so a video's offset is about minus that delay. The delay
// depends on the PC (encoder, load), so it is learned from the offsets measured
// on this PC, and the search for a new video's offset narrows as they agree.

/** Offset (ms) for a PC with nothing measured yet (Steam's delay on the PC it was first measured on). */
export const FIRST_GUESS_MS = -133;
/** Search range (ms, either side) while this PC's delay isn't known. */
export const WIDE_RANGE_MS = 1500;
/** Narrowest search range (ms, either side) once it is. */
export const NARROW_RANGE_MS = 300;
/** Measurements needed before the range narrows. */
const LEARN_MIN = 3;

const median = (v: readonly number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The offset (ms) a new video starts from: the median of this PC's measured offsets, else the first guess. */
export function learnedOffset(measured: readonly number[]): number {
  return measured.length ? Math.round(median(measured)) : FIRST_GUESS_MS;
}

/**
 * How far (ms) either side of the starting offset to search: wide until a few
 * measurements agree, then about four times their spread (median distance from
 * the median, so one bad measurement doesn't widen it), within the limits.
 */
export function searchRange(measured: readonly number[]): number {
  if (measured.length < LEARN_MIN) return WIDE_RANGE_MS;
  const mid = median(measured);
  const spread = median(measured.map((m) => Math.abs(m - mid)));
  return Math.round(Math.min(WIDE_RANGE_MS, Math.max(NARROW_RANGE_MS, spread * 6)));
}

/** Whether a result sits at the edge of the range searched (the real offset may lie beyond it). */
export function atEdge(offset: number, prior: number, range: number, margin = 20): boolean {
  return Math.abs(offset - prior) >= range - margin;
}
