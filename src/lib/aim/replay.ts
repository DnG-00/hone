// Replay reconstruction (not a video; no images are stored): mouse movement is
// integrated into view angles, and targets are placed in the same angle space,
// so a replay can show the crosshair moving over still targets ("world") or
// targets moving around a fixed crosshair ("crosshair").
import type { Shot } from './analysis';
import { pxToDeg, type AimUnits } from './geometry';
import type { AimFrame } from './types';

export interface ReplayTarget {
  id: number;
  /** World angles (degrees); +y = down. */
  x: number;
  y: number;
  /** Radius, degrees. */
  r: number;
  /** Relative to the crosshair (degrees). */
  rx: number;
  ry: number;
}

export interface Replay {
  /** ms since the start. */
  t: Float64Array;
  /** Crosshair view angle (degrees). */
  yaw: Float64Array;
  pitch: Float64Array;
  /** Crosshair speed, deg/s. */
  speed: Float64Array;
  targets: ReplayTarget[][];
  duration: number;
  /** Extent of everything in world angles, for fitting the view. */
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
}

export function buildReplay(frames: readonly AimFrame[], u: AimUnits): Replay {
  const n = frames.length;
  const start = frames[0]?.t ?? 0;
  const t = new Float64Array(n);
  const yaw = new Float64Array(n);
  const pitch = new Float64Array(n);
  const speed = new Float64Array(n);
  const targets: ReplayTarget[][] = [];
  let ya = 0;
  let pa = 0;
  const b = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  const grow = (x: number, y: number, r = 0) => {
    b.minX = Math.min(b.minX, x - r);
    b.maxX = Math.max(b.maxX, x + r);
    b.minY = Math.min(b.minY, y - r);
    b.maxY = Math.max(b.maxY, y + r);
  };
  frames.forEach((f, i) => {
    ya += f.dx * u.degPerCount;
    pa += f.dy * u.degPerCount;
    t[i] = f.t - start;
    yaw[i] = ya;
    pitch[i] = pa;
    const dt = i ? Math.max(4, f.t - frames[i - 1].t) : 16;
    speed[i] = ((Math.hypot(f.dx, f.dy) * u.degPerCount) / dt) * 1000;
    grow(ya, pa);
    targets.push(
      f.targets.map((tg) => {
        const rx = pxToDeg(tg.x, u.focal);
        const ry = pxToDeg(tg.y, u.focal);
        const r = pxToDeg(tg.r, u.focal);
        grow(ya + rx, pa + ry, r);
        return { id: tg.id, x: ya + rx, y: pa + ry, r, rx, ry };
      }),
    );
  });
  return { t, yaw, pitch, speed, targets, duration: n ? t[n - 1] : 0, bounds: b };
}

/** Index of the frame shown at time `ms` (since start). */
export function indexAt(r: Replay, ms: number): number {
  let lo = 0;
  let hi = r.t.length - 1;
  if (hi < 0) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (r.t[mid] <= ms) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Frame index range [from, to] of the trail ending at `ms`, `windowMs` long. */
export function trailRange(r: Replay, ms: number, windowMs: number): [number, number] {
  return [indexAt(r, ms - windowMs), indexAt(r, ms)];
}

/** Shots placed in world angles: crosshair position at the click. */
export function shotPositions(r: Replay, shots: readonly Shot[], start: number) {
  return shots.map((s) => {
    const i = indexAt(r, s.t - start);
    return { shot: s, i, x: r.yaw[i], y: r.pitch[i] };
  });
}

/**
 * Colour for a crosshair speed: one hue (blue), slow = light, fast = dark on a
 * light background (reversed on dark).
 */
export function speedColor(speed: number, dark: boolean, max = 600): string {
  const k = Math.min(1, Math.max(0, speed / max));
  const l = dark ? 40 + 35 * k : 62 - 34 * k;
  return `hsl(212 80% ${l}%)`;
}

/** Centred moving average of the view angle over ±halfMs: a camera that follows the crosshair slowly. */
export function smoothCamera(r: Replay, halfMs: number): { x: Float64Array; y: Float64Array } {
  const n = r.t.length;
  const sx = new Float64Array(n + 1);
  const sy = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    sx[i + 1] = sx[i] + r.yaw[i];
    sy[i + 1] = sy[i] + r.pitch[i];
  }
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  let a = 0;
  let b = 0;
  for (let i = 0; i < n; i++) {
    while (r.t[a] < r.t[i] - halfMs) a++;
    while (b + 1 < n && r.t[b + 1] <= r.t[i] + halfMs) b++;
    const c = b - a + 1;
    x[i] = (sx[b + 1] - sx[a]) / c;
    y[i] = (sy[b + 1] - sy[a]) / c;
  }
  return { x, y };
}
