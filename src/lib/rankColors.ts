import type { CellColor } from './benchmark';

// Ordinal ramp for ranks (one hue, light -> dark). Steps 250-600 keep >= 2:1
// contrast on both the light and the dark surface.
export const RAMP = ['#86b6ef', '#6da7ec', '#5598e7', '#3987e5', '#2a78d6', '#256abf', '#1c5cab', '#184f95'];
export const rampColor = (i: number, n: number) => RAMP[n <= 1 ? RAMP.length - 1 : Math.round((i * (RAMP.length - 1)) / (n - 1))];

/**
 * A rank's colours: the sheet's own when known, else a step of the fallback
 * ramp with a readable text colour.
 */
export function rankColor(index: number, ranks: string[], colors?: (CellColor | null)[]): CellColor {
  const c = colors?.[index];
  if (c) return c;
  const n = ranks.length;
  const step = n <= 1 ? RAMP.length - 1 : Math.round((index * (RAMP.length - 1)) / (n - 1));
  return { background: RAMP[step], text: step < 4 ? '#0b0b0b' : '#ffffff' };
}
