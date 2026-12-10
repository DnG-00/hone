import type { Benchmark } from '../lib/benchmark';
import type { CurrentRank } from '../lib/rating';
import { RankLabel } from './RankLabel';
import { plural } from '../lib/format';

/** The lowest-rank rule: how many subcategories hold you back from the next rank, and which. */
function belowNextDetail(c: CurrentRank, b: Benchmark, next: number): string {
  const names = (c.belowNextSubs ?? []).map((s) => s.name);
  const n = c.belowNext ?? names.length;
  return `${plural(n, 'subcategory', 'subcategories')} below ${b.ranks[next]}${names.length ? `: ${names.join(', ')}` : ''}`;
}

/**
 * The benchmark's own rank rule applied to your PBs (see `currentRank`). `hero`:
 * the page's headline (Benchmarks), large and without a card around it.
 */
export function CurrentRankTile({ current: c, b, label = 'Current rank', hero }: { current: CurrentRank; b: Benchmark; label?: string; hero?: boolean }) {
  const next = c.rank + 1 < b.ranks.length ? c.rank + 1 : null;
  // On the headline, the subcategories below the next rank are marked in the tables instead.
  let detail: string | null;
  if (c.missing.length) {
    detail = `Needs a score in ${c.missing.length === 1 ? '' : 'each of '}${c.missing.slice(0, 3).join(', ')}${c.missing.length > 3 ? ` +${c.missing.length - 3} more` : ''}`;
  } else if (c.method === 'energy') {
    const nextPts = next !== null ? b.rankPoints?.[next] : null;
    detail = `Energy ${Math.floor(c.energy ?? 0)}${nextPts != null ? ` · ${b.ranks[next!]} at ${nextPts}` : ''}`;
  } else {
    detail = next === null ? 'Top rank in every subcategory' : hero ? null : belowNextDetail(c, b, next);
  }
  return (
    <div
      className={hero ? 'min-w-0' : 'rounded-xl border border-line bg-surface shadow-xs px-4 py-3'}
      title={[
        c.method === 'energy'
          ? 'Energy system: whole-number harmonic mean of your best energy per subcategory (Strafe not counted).'
          : 'Rank rules: the lowest rank you have reached across all subcategories.',
        c.source === 'sheet' ? 'Calculated with the benchmark sheet’s own formulas.' : c.source ? `Hone’s built-in method: ${c.sourceNote ?? ''}.` : '',
      ]
        .filter(Boolean)
        .join('\n')}
    >
      <div className="text-xs uppercase tracking-wide text-ink-3">{label}</div>
      <div className={hero ? 'mt-2 text-3xl font-semibold' : 'mt-1 text-xl font-semibold'}>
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
      {detail && <div className={hero ? 'num mt-2 text-sm text-ink-2' : 'num mt-0.5 truncate text-xs text-ink-3'}>{detail}</div>}
    </div>
  );
}
