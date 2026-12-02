import { MISS_COLORS, MISS_HELP, MISS_KINDS, MISS_LABELS, type MissKind } from '../../lib/aim/analysis';

/** Horizontal bars: share of misses per miss type, labelled. */
export function MissBreakdown({ counts }: { counts: Record<MissKind, number> }) {
  const total = MISS_KINDS.reduce((s, k) => s + counts[k], 0);
  if (!total) return <p className="text-sm text-ink-3">No misses recorded.</p>;
  const max = Math.max(...MISS_KINDS.map((k) => counts[k]));
  return (
    <ul className="space-y-2">
      {MISS_KINDS.map((k) => (
        <li key={k} title={MISS_HELP[k]}>
          <div className="flex items-baseline justify-between text-sm">
            <span className="text-ink">{MISS_LABELS[k]}</span>
            <span className="num text-ink-2">
              {Math.round((counts[k] / total) * 100)}% <span className="text-ink-3">({counts[k]})</span>
            </span>
          </div>
          <div className="mt-0.5 h-2 rounded-full bg-surface-2">
            <div
              className="h-2 rounded-full"
              style={{ width: `${(counts[k] / max) * 100}%`, minWidth: counts[k] ? 4 : 0, background: MISS_COLORS[k] }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
