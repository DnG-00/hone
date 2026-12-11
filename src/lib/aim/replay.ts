// Replay reconstruction (not a video; no images are stored): mouse movement is
// integrated into view angles, and targets are placed in the same angle space,
// so a replay can show the crosshair moving over still targets ("world") or
// targets moving around a fixed crosshair ("crosshair").
import { pxToDeg, type AimUnits } from './geometry';
import { outline } from './shape';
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
  /** Outline points relative to the centre (degrees), when the detector measured one. */
  outline?: [number, number][];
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
        const pts = outline(tg);
        return {
          id: tg.id,
          x: ya + rx,
          y: pa + ry,
          r,
          rx,
          ry,
          ...(pts.length ? { outline: pts.map(([x, y]): [number, number] => [pxToDeg(x, u.focal), pxToDeg(y, u.focal)]) } : {}),
        };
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

/**
 * Colour for a crosshair speed: one hue (blue), slow = light, fast = dark on a
 * light background (reversed on dark).
 */
export function speedColor(speed: number, dark: boolean, [h, s]: readonly [number, number] = TRAIL_HUE, max = 600): string {
  const k = Math.min(1, Math.max(0, speed / max));
  // Never near black or white, so it shows on the page and on the video.
  const l = dark ? 55 + 35 * k : 65 - 27 * k;
  return `hsl(${h} ${s}% ${l}%)`;
}

/** The default trail's hue and saturation (the --trail colour: grey). */
const TRAIL_HUE: [number, number] = [0, 0];
const hueSats = new Map<string, [number, number]>();

/**
 * Hue (degrees) and saturation (%) of a CSS colour in hex or rgb() form, for
 * shading the trail in it; the default trail's when it can't be read. Cached
 * (it's asked for every trail segment).
 */
export function hueSat(css: string): [number, number] {
  let hs = hueSats.get(css);
  if (hs) return hs;
  let rgb: number[] | null = null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(css.trim());
  if (hex) {
    const x = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    rgb = [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16));
  } else {
    const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(css.trim());
    if (m) rgb = [m[1], m[2], m[3]].map(Number);
  }
  if (!rgb || rgb.some((v) => !Number.isFinite(v))) hs = TRAIL_HUE;
  else {
    const [r, g, b] = rgb.map((v) => v / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    const l = (max + min) / 2;
    const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    let h = 0;
    if (d) h = max === r ? 60 * (((g - b) / d + 6) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
    hs = [Math.round(h), Math.round(s * 100)];
  }
  hueSats.set(css, hs);
  return hs;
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

/**
 * Screen offset (px from the centre) of the direction the crosshair pointed at
 * (`yaw`, `pitch`) as seen from the camera now (`yaw0`, `pitch0`): a real 3D
 * perspective projection, so turning while looking up or down bends the path
 * like the game does. Angles in degrees; pitch positive = down (screen y down).
 * The pitch at the start of a recording is unknown and taken as level.
 * `null` when the point is behind the camera.
 */
export function projectAim(yaw: number, pitch: number, yaw0: number, pitch0: number, focal: number): [number, number] | null {
  const r = Math.PI / 180;
  const clamp = (p: number) => Math.max(-89, Math.min(89, p)) * r;
  const [ps, th] = [yaw * r, clamp(pitch)];
  const [ps0, th0] = [yaw0 * r, clamp(pitch0)];
  // Direction in the world: x right, y down, z forward.
  const dx = Math.cos(th) * Math.sin(ps);
  const dy = Math.sin(th);
  const dz = Math.cos(th) * Math.cos(ps);
  // Into the camera: undo its yaw, then its pitch.
  const x1 = dx * Math.cos(ps0) - dz * Math.sin(ps0);
  const z1 = dx * Math.sin(ps0) + dz * Math.cos(ps0);
  const y2 = dy * Math.cos(th0) - z1 * Math.sin(th0);
  const z2 = dy * Math.sin(th0) + z1 * Math.cos(th0);
  if (z2 < 0.05) return null;
  return [(focal * x1) / z2, (focal * y2) / z2];
}

/**
 * Screen offset (px from the centre) of a point `dYaw`/`dPitch` degrees away
 * from where the crosshair points now. Used to draw past aim points on video.
 */
export function projectDelta(dYaw: number, dPitch: number, focal: number): [number, number] {
  const r = Math.PI / 180;
  return [focal * Math.tan(dYaw * r), focal * Math.tan(dPitch * r)];
}
