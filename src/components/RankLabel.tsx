import type { CellColor } from '../lib/benchmark';

// Ordinal ramp for ranks (one hue, light -> dark). Steps 250-600 keep >= 2:1
// contrast on both the light and the dark surface.
const RAMP = ['#86b6ef', '#6da7ec', '#5598e7', '#3987e5', '#2a78d6', '#256abf', '#1c5cab', '#184f95'];
const rampColor = (i: number, n: number) => RAMP[n <= 1 ? RAMP.length - 1 : Math.round((i * (RAMP.length - 1)) / (n - 1))];

/**
 * A rank name in the sheet's own colours (as a pill), or with a swatch from
 * the fallback ramp when the sheet's colours are unknown.
 */
export function RankLabel({ name, index, ranks, colors }: { name: string; index: number; ranks: string[]; colors?: (CellColor | null)[] }) {
  const c = colors?.[index];
  if (c) {
    return (
      <span className="inline-block rounded px-1.5 py-0.5 font-medium leading-tight" style={{ background: c.background, color: c.text }}>
        {name}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="inline-block size-2.5 rounded-sm" style={{ background: rampColor(index, ranks.length) }} />
      {name}
    </span>
  );
}
