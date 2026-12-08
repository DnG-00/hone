import type { Benchmark } from '../lib/benchmark';
import type { CurrentRank } from '../lib/rating';
import { RankLabel } from './RankLabel';

/** The benchmark's own rank rule applied to your PBs (see `currentRank`). */
export function CurrentRankTile({ current: c, b, label = 'Current rank' }: { current: CurrentRank; b: Benchmark; label?: string }) {
  const next = c.rank + 1 < b.ranks.length ? c.rank + 1 : null;
  let detail: string;
  if (c.missing.length) {
    detail = `Needs a score in ${c.missing.length === 1 ? '' : 'each of '}${c.missing.slice(0, 3).join(', ')}${c.missing.length > 3 ? ` +${c.missing.length - 3} more` : ''}`;
  } else if (c.method === 'energy') {
    const nextPts = next !== null ? b.rankPoints?.[next] : null;
    detail = `Energy ${Math.floor(c.energy ?? 0)}${nextPts != null ? ` · ${b.ranks[next!]} at ${nextPts}` : ''}`;
  } else {
    detail =
      next === null
        ? 'Top rank in every subcategory'
        : `Lowest subcategory · ${c.belowNext} below ${b.ranks[next]}`;
  }
  return (
    <div
      className="rounded-xl border border-line bg-surface shadow-xs px-4 py-3"
      title={
        c.method === 'energy'
          ? 'Energy system: whole-number harmonic mean of your best energy per subcategory (Strafe not counted).'
          : 'Rank rules: the lowest rank you have reached across all subcategories.'
      }
    >
      <div className="text-xs uppercase tracking-wide text-ink-3">{label}</div>
      <div className="mt-1 text-xl font-semibold">
        {c.rank >= 0 ? (
          <span className="inline-flex items-center gap-2">
            <RankLabel name={b.ranks[c.rank]} index={c.rank} ranks={b.ranks} colors={b.rankColors} />
            {c.complete && (
              <span className="text-sm font-medium text-good" title="Every scenario, including ones that don't count toward rank, reaches this rank">
                Complete
              </span>
            )}
          </span>
        ) : (
          'Unranked'
        )}
      </div>
      <div className="num mt-0.5 truncate text-xs text-ink-3">{detail}</div>
      {c.source && (
        <div
          className="mt-1 truncate text-[11px] text-ink-3"
          title={c.source === 'sheet' ? 'Calculated with the benchmark sheet’s own formulas' : `Hone’s built-in method: ${c.sourceNote ?? ''}`}
        >
          {c.source === 'sheet' ? '✓ Sheet’s own formulas' : `Built-in method · ${c.sourceNote ?? ''}`}
        </div>
      )}
    </div>
  );
}
