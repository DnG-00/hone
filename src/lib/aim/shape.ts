// Target outlines: distance from a target's centre to its edge in SHAPE_DIRS
// directions, as the desktop detector measures them (src-tauri/src/aim/detect.rs).
import type { AimTarget } from './types';

export const SHAPE_DIRS = 16;
const SECTOR = (Math.PI * 2) / SHAPE_DIRS;

/**
 * Distance from the target's centre to its edge towards (dx, dy) (pixels, +y down),
 * interpolated between the outline's directions; the radius for targets without
 * an outline (older recordings).
 */
export function edge(tg: AimTarget, dx: number, dy: number): number {
  const s = tg.shape;
  if (!s || s.length !== SHAPE_DIRS || (dx === 0 && dy === 0)) return tg.r;
  let a = Math.atan2(dy, dx);
  if (a < 0) a += Math.PI * 2;
  // Direction k is the middle of sector k.
  const u = a / SECTOR - 0.5;
  const k0 = Math.floor(u);
  const f = u - k0;
  const at = (k: number) => s[((k % SHAPE_DIRS) + SHAPE_DIRS) % SHAPE_DIRS];
  return at(k0) * (1 - f) + at(k0 + 1) * f;
}

/** Edge distance towards the crosshair (which is at the origin). */
export const edgeToCrosshair = (tg: AimTarget) => edge(tg, -tg.x, -tg.y);

/** Whether the crosshair is on the target, with `tol` as a factor on its size. */
export const crosshairOn = (tg: AimTarget, tol = 1) => Math.hypot(tg.x, tg.y) <= edgeToCrosshair(tg) * tol;

/** Outline points relative to the centre (pixels), for drawing. */
export function outline(tg: AimTarget): [number, number][] {
  const s = tg.shape;
  if (!s || s.length !== SHAPE_DIRS) return [];
  return s.map((d, k) => {
    const a = (k + 0.5) * SECTOR;
    return [Math.cos(a) * d, Math.sin(a) * d];
  });
}
