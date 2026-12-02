// Converting between screen pixels, view angles and mouse counts.
import type { AimFrame } from './types';

const RAD = 180 / Math.PI;
/** Used when a game's FOV isn't known; angles are then approximate. */
export const DEFAULT_HFOV = 103;

/**
 * Horizontal FOV in degrees for the actual aspect ratio, from a FOV value and
 * the way the game measures it (KovaaK's "FOV Scale"): horizontal at 4:3, at
 * 16:9 (also Overwatch), vertical, or horizontal at the actual aspect.
 */
export function horizontalFov(fov: number, scale: string, aspect: number): number {
  const s = scale.toLowerCase();
  const fromAspect = (base: number) => 2 * Math.atan((Math.tan(fov / 2 / RAD) * aspect) / base) * RAD;
  if (s.includes('vertical') || s === 'vert') return fromAspect(1);
  if (s.includes('4:3') || s.includes('cs')) return fromAspect(4 / 3);
  if (s.includes('16:9') || s.includes('overwatch')) return fromAspect(16 / 9);
  return fov;
}

/** Focal length in pixels: the distance at which 1 px subtends `atan(1/f)`. */
export function focalPx(screenW: number, hfov: number): number {
  return screenW / 2 / Math.tan(hfov / 2 / RAD);
}

/** Angle (degrees) between the crosshair and a point `px` pixels away along one axis. */
export function pxToDeg(px: number, focal: number): number {
  return Math.atan(px / focal) * RAD;
}

/** Degrees of view rotation per mouse count, from cm/360 and DPI. */
export function degPerCountFromSens(cm360: number, dpi: number): number {
  return 360 / ((cm360 / 2.54) * dpi);
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Estimate screen pixels per mouse count from the recording itself: when the
 * mouse moves, targets near the crosshair shift the opposite way. Median of
 * the per-frame ratios, so frame timing averages out. Only frames with two or
 * more targets count: a lone target you are tracking moves with your mouse,
 * which would make the estimate far too low. Returns null without enough data.
 */
export function estimatePxPerCount(frames: readonly AimFrame[], screenW: number): number | null {
  const ratios: number[] = [];
  const near = screenW / 5;
  for (let i = 1; i < frames.length; i++) {
    const f = frames[i];
    const prev = frames[i - 1];
    if (f.t - prev.t > 100 || f.targets.length < 2) continue;
    for (const [d, key] of [
      [f.dx, 'x'],
      [f.dy, 'y'],
    ] as const) {
      if (Math.abs(d) < 4) continue;
      for (const tg of f.targets) {
        const p = prev.targets.find((q) => q.id === tg.id);
        if (!p || Math.abs(p[key]) > near) continue;
        const ratio = -(tg[key] - p[key]) / d;
        if (ratio > 0) ratios.push(ratio);
      }
    }
  }
  return ratios.length >= 20 ? median(ratios) : null;
}

/** How errors are converted to degrees for one recording. */
export interface AimUnits {
  screenW: number;
  screenH: number;
  /** Horizontal FOV used (degrees). */
  hfov: number;
  /** true when the FOV wasn't known and DEFAULT_HFOV was used. */
  fovAssumed: boolean;
  focal: number;
  /** View rotation per mouse count (degrees). */
  degPerCount: number;
  /** Where degPerCount came from. */
  sensSource: 'settings' | 'estimated' | 'assumed';
}

export interface UnitsInput {
  screenW: number;
  screenH: number;
  hfov?: number | null;
  cm360?: number | null;
  dpi?: number | null;
}

export function aimUnits(frames: readonly AimFrame[], input: UnitsInput): AimUnits {
  const screenW = input.screenW || 1920;
  const screenH = input.screenH || 1080;
  const fovAssumed = !input.hfov;
  const hfov = input.hfov || DEFAULT_HFOV;
  const focal = focalPx(screenW, hfov);
  if (input.cm360 && input.dpi) {
    return { screenW, screenH, hfov, fovAssumed, focal, degPerCount: degPerCountFromSens(input.cm360, input.dpi), sensSource: 'settings' };
  }
  const ppc = estimatePxPerCount(frames, screenW);
  if (ppc) {
    return { screenW, screenH, hfov, fovAssumed, focal, degPerCount: pxToDeg(ppc, focal), sensSource: 'estimated' };
  }
  // 34 cm/360 at 800 DPI: a common middle value, only used to draw something.
  return { screenW, screenH, hfov, fovAssumed, focal, degPerCount: degPerCountFromSens(34, 800), sensSource: 'assumed' };
}
