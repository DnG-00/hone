// Benchmark ratings, computed with each benchmark's own method.
//
// - "energy" (sheets that list energy per rank, e.g. Voltaic): a score earns
//   the energy of the rank it reaches plus progress towards the next rank;
//   only the best score per subcategory counts; scores are combined with the
//   harmonic mean (overall excludes subcategories that don't count, e.g.
//   Strafe); the rank is the highest whose energy is met.
// - "lowest" (sheets without energy, e.g. Viscose): a subcategory is the best
//   rank reached in it; scores are combined by taking the lowest.
// Either way a rank needs a score in every counted subcategory.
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
 * Energy of one score: the points of the highest rank reached plus the
 * progress towards the next rank's points; capped at the top rank. Below the
 * first rank, energy rises linearly from 0 to the first rank's points.
 */
export function scenarioEnergy(pb: number, thresholds: (number | null)[], points: (number | null)[]): number {
  const st = rankStatus(pb, thresholds);
  const pts = points.map((p) => p ?? 0);
  if (st.rank < 0) {
    const first = thresholds.find((t): t is number => t !== null) ?? 1;
    return Math.max(0, Math.min(1, pb / first)) * pts[0];
  }
  if (st.toNext === null) return pts[pts.length - 1];
  const next = pts[st.rank + 1] ?? pts[st.rank];
  return pts[st.rank] + st.progress * (next - pts[st.rank]);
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
    if (method === 'energy') rating.energy = pb === null ? 0 : scenarioEnergy(pb, s.thresholds, points);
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
      sub.energy = sub.best?.energy ?? 0;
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
      const energy = counted.some((x) => !x.played) ? 0 : harmonicMean(counted.map((x) => x.energy ?? 0));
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
  if (method === 'energy') current.energy = overall.energy ?? 0;
  else if (!missing.length) {
    const subRanks = counted.map((x) => valueRank(x.value, b.ranks.length).rank);
    current.belowNext = rank < b.ranks.length - 1 ? subRanks.filter((r) => r <= rank).length : 0;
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

