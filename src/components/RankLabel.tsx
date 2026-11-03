import type { CellColor } from '../lib/benchmark';
import { rampColor } from '../lib/rankColors';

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
