// Current rank from the benchmark sheet's own formulas, with Hone's built-in
// method as the fallback. The formula engine is loaded on demand.
import { useEffect, useState } from 'react';
import type { Benchmark } from './benchmark';
import { rateBenchmark, type CurrentRank } from './rating';
import { errorMessage } from './format';

/**
 * The coded result with rank, energy and "Complete" replaced by what the
 * sheet's formulas give, when the benchmark has formulas and they evaluate.
 */
export async function sheetCurrentRank(b: Benchmark, bests: Map<string, number>): Promise<CurrentRank> {
  const coded: CurrentRank = { ...rateBenchmark(b, bests).current, source: 'built-in' };
  if (!b.formula) return { ...coded, sourceNote: b.formulaError ?? 'Refresh the benchmark to read its formulas' };
  try {
    const { evaluateRank } = await import('./sheetFormulas');
    const r = evaluateRank(b.formula, b.ranks, bests);
    return {
      ...coded,
      rank: r.rank,
      builtInRank: coded.rank,
      complete: r.rank >= 0 ? r.complete : undefined,
      energy: r.energy ?? coded.energy,
      source: 'sheet',
      sourceNote: undefined,
    };
  } catch (e) {
    return { ...coded, sourceNote: `the sheet’s formulas couldn’t be evaluated (${errorMessage(e)})` };
  }
}

/** React hook: the coded rank immediately, replaced by the sheet's once evaluated. */
export function useCurrentRank(b: Benchmark, bests: Map<string, number>): CurrentRank {
  const [state, setState] = useState<{ key: unknown[]; rank: CurrentRank } | null>(null);
  useEffect(() => {
    let live = true;
    sheetCurrentRank(b, bests).then((rank) => live && setState({ key: [b, bests], rank }));
    return () => {
      live = false;
    };
  }, [b, bests]);
  if (state && state.key[0] === b && state.key[1] === bests) return state.rank;
  return rateBenchmark(b, bests).current; // pending: no source yet
}
