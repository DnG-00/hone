// Benchmark ratings, computed with each benchmark's own method.
//
// - "energy" (sheets that list energy per rank; Voltaic's formulas): see
//   scenarioEnergy(); a subcategory is trunc(best energy in it); the overall
//   energy is trunc(harmean(counted subcategories)) with Strafe not counted;
//   the rank is the highest whose energy is met.
// - "lowest" (sheets without energy; Viscose's formulas): a subcategory is the
//   best rank reached in it (MATCH against the thresholds); the rank is the
//   lowest across subcategories (MIN).
// Either way a subcategory below the first rank leaves you unranked, and the
// "Complete" tag means every scenario reaches the current rank.
//
// For display (radar, bars) every result is also placed on the rank ladder:
// reaching rank i (0-based) = i + 1 plus progress to the next; the top rank = ranks.length.
import { rankStatus, scenarioKey, type Benchmark } from './benchmark';

export type RatingMethod = 'energy' | 'lowest';

export interface ScenarioRating {
  name: string;
  pb: number | null;
  /** Position on the rank ladder (0 when not played). */
  value: number;
  /** Energy (energy method only). */
  energy?: number;
}

export interface SubcategoryRating {
  category: string;
  subcategory: string;
  /** Ladder position of the subcategory's best scenario (0 when none are played). */
  value: number;
  /** Best energy in the subcategory (energy method only). */
  energy?: number;
  best: ScenarioRating | null;
  scenarios: ScenarioRating[];
  played: number;
  /** Whether it counts toward the rank (Voltaic: Strafe doesn't). */
  counted: boolean;
}

export interface CategoryRating {
  category: string;
  /** Ladder position of the combined counted subcategories. */
  value: number;
  energy?: number;
  subcategories: SubcategoryRating[];
}

export interface CurrentRank {
  method: RatingMethod;
  /** Index into `ranks`, or -1 when unranked. */
  rank: number;
  /** Counted subcategories with no score yet. */
  missing: string[];
  /** Overall energy (energy method). */
  energy?: number;
  /** Lowest method: counted subcategories still below the next rank. */
  belowNext?: number;
  /**
   * Those subcategories (or category when it has none) and the rank each is at,
   * in sheet order. `category` is the one each belongs to: sheets reuse
   * subcategory names across categories ("Speed" under two of them).
   */
  belowNextSubs?: { category: string; name: string; rank: number }[];
  /** With the sheet's formulas: the rank Hone's built-in method gives (`belowNext*` are relative to it). */
  builtInRank?: number;
  /** Every scenario (including uncounted ones) reaches the current rank: the sheet's "Complete" tag. */
  complete?: boolean;
  /** Where rank/energy/complete came from: the sheet's own formulas, or Hone's built-in method. */
  source?: 'sheet' | 'built-in';
  /** Why the sheet's formulas weren't used (built-in source only). */
  sourceNote?: string;
}

export interface BenchmarkRating {
  method: RatingMethod;
  categories: CategoryRating[];
  /** Counted and non-counted subcategories, in sheet order. */
  subcategories: SubcategoryRating[];
  /** Overall ladder position (0 while any counted subcategory is unplayed). */
  overall: number;
  current: CurrentRank;
  played: number;
  total: number;
}

/** Subcategories that don't count toward rank on energy benchmarks (Voltaic: Strafe). */
const NOT_COUNTED = /strafe/i;

export const ratingMethod = (b: Benchmark): RatingMethod =>
  b.rankPoints && b.rankPoints.some((p) => p !== null) ? 'energy' : 'lowest';

export function scenarioValue(pb: number | null, thresholds: (number | null)[]): number {
  if (pb === null) return 0;
  const st = rankStatus(pb, thresholds);
  return st.rank + 1 + (st.toNext === null ? 0 : st.progress);
}

/**
 * Energy of one score, as Voltaic's sheet computes it (before truncation):
 * - between rank thresholds T[i] and T[i+1]: P[i] + progress * (P[i+1] - P[i]);
 * - past the top rank it keeps growing at the last step's rate;
 * - below the first rank: on the easiest tab it rises from 0 at score 0 to
 *   P[0]; on harder tabs a virtual threshold one step below T[0] marks the
 *   previous difficulty's top energy (`floor`), with 0 at score 0 below that;
 * - capped at `cap` (the next difficulty's first rank).
 */
export function scenarioEnergy(
  pb: number,
  thresholds: (number | null)[],
  points: (number | null)[],
  floor?: number,
  cap?: number,
): number {
  const t = thresholds.map((x) => x ?? 0);
  const p = points.map((x) => x ?? 0);
  const n = t.length;
  const lerp = (x: number, x0: number, x1: number, y0: number, y1: number) => y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  let e: number;
  if (pb < t[0]) {
    if (floor === undefined || n < 2) {
      e = lerp(pb, 0, t[0], 0, p[0]);
    } else {
      const virtual = t[0] - (t[1] - t[0]);
      e = pb < virtual ? lerp(pb, 0, virtual, 0, floor) : lerp(pb, virtual, t[0], floor, p[0]);
    }
  } else {
    let i = n - 1;
    while (i > 0 && pb < t[i]) i--;
    e = i < n - 1 ? lerp(pb, t[i], t[i + 1], p[i], p[i + 1]) : n > 1 ? lerp(pb, t[n - 2], t[n - 1], p[n - 2], p[n - 1]) : p[0];
  }
  return Math.max(0, cap === undefined ? e : Math.min(cap, e));
}

/** Place an energy value on the rank ladder (rank i reached at points[i]). */
export function energyToLadder(energy: number, points: (number | null)[]): number {
  const pts = points.map((p) => p ?? 0);
  if (!pts.length || energy <= 0) return 0;
  if (energy < pts[0]) return energy / pts[0];
  for (let i = 0; i < pts.length - 1; i++) {
    if (energy < pts[i + 1]) return i + 1 + (energy - pts[i]) / (pts[i + 1] - pts[i]);
  }
  return pts.length;
}

export const harmonicMean = (xs: number[]) =>
  xs.length && xs.every((x) => x > 0) ? xs.length / xs.reduce((a, x) => a + 1 / x, 0) : 0;

/** Rate a benchmark tab from personal bests (`bests`: scenarioKey -> best score). */
export function rateBenchmark(b: Benchmark, bests: Map<string, number>): BenchmarkRating {
  const method = ratingMethod(b);
  const points = b.rankPoints ?? [];
  const subs = new Map<string, SubcategoryRating>();
  for (const s of b.scenarios) {
    const key = `${s.category}\u0000${s.subcategory}`;
    let sub = subs.get(key);
    if (!sub) {
      sub = {
        category: s.category,
        subcategory: s.subcategory,
        value: 0,
        best: null,
        scenarios: [],
        played: 0,
        counted: !(method === 'energy' && NOT_COUNTED.test(s.subcategory)),
      };
      subs.set(key, sub);
    }
    const pb = bests.get(scenarioKey(s.name)) ?? null;
    const rating: ScenarioRating = { name: s.name, pb, value: scenarioValue(pb, s.thresholds) };
    if (method === 'energy') rating.energy = pb === null ? 0 : scenarioEnergy(pb, s.thresholds, points, b.energyFloor, b.energyCap);
    sub.scenarios.push(rating);
    if (pb !== null) {
      sub.played++;
      const better = method === 'energy' ? (rating.energy ?? 0) > (sub.best?.energy ?? -1) : rating.value > (sub.best?.value ?? -1);
      if (!sub.best || better) sub.best = rating;
    }
  }
  const subcategories = [...subs.values()];
  for (const sub of subcategories) {
    if (method === 'energy') {
      // The sheet truncates each subcategory's energy to a whole number.
      sub.energy = Math.trunc(sub.best?.energy ?? 0);
      sub.value = energyToLadder(sub.energy, points);
    } else {
      sub.value = sub.best?.value ?? 0;
    }
  }

  // Combine with the benchmark's own rule: harmonic mean of energy, or the lowest rank.
  const combine = (list: SubcategoryRating[]): { value: number; energy?: number } => {
    const counted = list.filter((x) => x.counted);
    if (!counted.length) return { value: 0 };
    if (method === 'energy') {
      // trunc(harmean(...)); any subcategory at 0 makes the sheet's HARMEAN fail -> 0.
      const energy = Math.trunc(harmonicMean(counted.map((x) => x.energy ?? 0)));
      return { value: energyToLadder(energy, points), energy };
    }
    return { value: Math.min(...counted.map((x) => (x.played ? x.value : 0))) };
  };

  const categories: CategoryRating[] = [];
  for (const sub of subcategories) {
    let cat = categories.find((c) => c.category === sub.category);
    if (!cat) categories.push((cat = { category: sub.category, value: 0, subcategories: [] }));
    cat.subcategories.push(sub);
  }
  for (const cat of categories) Object.assign(cat, combine(cat.subcategories));

  const counted = subcategories.filter((x) => x.counted);
  const missing = counted.filter((x) => !x.played).map((x) => x.subcategory || x.category);
  const overall = combine(subcategories);
  let rank = -1;
  if (!missing.length) {
    if (method === 'energy') {
      points.forEach((p, i) => {
        if (p !== null && (overall.energy ?? 0) >= p) rank = i;
      });
    } else {
      rank = valueRank(overall.value, b.ranks.length).rank;
    }
  }
  const current: CurrentRank = { method, rank, missing };
  if (rank >= 0) {
    current.complete = b.scenarios.every((s) => {
      const pb = bests.get(scenarioKey(s.name));
      const t = s.thresholds[rank];
      return pb !== undefined && t !== null && pb >= t;
    });
  }
  if (method === 'energy') current.energy = overall.energy ?? 0;
  else if (!missing.length) {
    const below = rank < b.ranks.length - 1 ? counted.filter((x) => valueRank(x.value, b.ranks.length).rank <= rank) : [];
    current.belowNext = below.length;
    current.belowNextSubs = below.map((x) => ({
      category: x.category,
      name: x.subcategory || x.category,
      rank: valueRank(x.value, b.ranks.length).rank,
    }));
  }

  return {
    method,
    categories,
    subcategories,
    overall: overall.value,
    current,
    played: b.scenarios.filter((s) => bests.has(scenarioKey(s.name))).length,
    total: b.scenarios.length,
  };
}

/** Current rank by the benchmark's own rules. */
export const currentRank = (b: Benchmark, bests: Map<string, number>): CurrentRank => rateBenchmark(b, bests).current;

/** The rank a ladder value falls in (-1 below the first rank) and the progress within it. */
export function valueRank(value: number, rankCount: number): { rank: number; progress: number } {
  if (value >= rankCount) return { rank: rankCount - 1, progress: 1 };
  const rank = Math.floor(value) - 1;
  return { rank, progress: value - Math.floor(value) };
}

/** Rank text for a ladder value ("Satin +40%", "Unranked", "Not played"). */
export function rankText(value: number, ranks: string[]): string {
  const { rank, progress } = valueRank(value, ranks.length);
  if (rank < 0) return value > 0 ? 'Unranked' : 'Not played';
  return rank === ranks.length - 1 && progress >= 1 ? ranks[rank] : `${ranks[rank]} +${Math.round(progress * 100)}%`;
}

/** Best score per scenario key. */
export function bestScores(runs: { scenario: string; score: number }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of runs) {
    const k = scenarioKey(r.scenario);
    if (!m.has(k) || r.score > m.get(k)!) m.set(k, r.score);
  }
  return m;
}

/** The benchmark tab with the most played scenarios (the sensible default). */
export function mostPlayedBenchmark<T extends Benchmark>(benchmarks: T[], bests: Map<string, number>): T | undefined {
  const played = (b: Benchmark) => b.scenarios.filter((s) => bests.has(scenarioKey(s.name))).length;
  return [...benchmarks].sort((a, b) => played(b) - played(a))[0];
}

