// Skill ratings on a benchmark's rank ladder.
//
// A scenario's value is its position on the ladder: reaching rank i (0-based)
// gives i + 1, plus the progress towards the next rank. Below the first rank
// it is the fraction of the first threshold. The top rank gives ranks.length.
import { rankStatus, scenarioKey, type Benchmark } from './benchmark';

export interface ScenarioRating {
  name: string;
  pb: number | null;
  value: number;
}

export interface SubcategoryRating {
  category: string;
  subcategory: string;
  /** Best scenario value in the subcategory (0 when none are played). */
  value: number;
  /** The scenario that gives `value`, if any were played. */
  best: ScenarioRating | null;
  scenarios: ScenarioRating[];
  played: number;
}

export interface CategoryRating {
  category: string;
  /** Mean of the category's subcategory values. */
  value: number;
  subcategories: SubcategoryRating[];
}

export interface BenchmarkRating {
  categories: CategoryRating[];
  subcategories: SubcategoryRating[];
  /** Mean over all subcategories; unplayed ones count as 0. */
  overall: number;
  played: number;
  total: number;
}

export function scenarioValue(pb: number | null, thresholds: (number | null)[]): number {
  if (pb === null) return 0;
  const st = rankStatus(pb, thresholds);
  return st.rank + 1 + (st.toNext === null ? 0 : st.progress);
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/**
 * Rate a benchmark tab from the player's personal bests.
 * `bests` maps `scenarioKey(name)` to the best score.
 */
export function rateBenchmark(b: Benchmark, bests: Map<string, number>): BenchmarkRating {
  const subs = new Map<string, SubcategoryRating>();
  for (const s of b.scenarios) {
    const key = `${s.category}\u0000${s.subcategory}`;
    let sub = subs.get(key);
    if (!sub) {
      sub = { category: s.category, subcategory: s.subcategory, value: 0, best: null, scenarios: [], played: 0 };
      subs.set(key, sub);
    }
    const pb = bests.get(scenarioKey(s.name)) ?? null;
    const rating = { name: s.name, pb, value: scenarioValue(pb, s.thresholds) };
    sub.scenarios.push(rating);
    if (pb !== null) {
      sub.played++;
      if (!sub.best || rating.value > sub.best.value) sub.best = rating;
    }
  }
  for (const sub of subs.values()) sub.value = sub.best?.value ?? 0;

  const subcategories = [...subs.values()];
  const categories: CategoryRating[] = [];
  for (const sub of subcategories) {
    let cat = categories.find((c) => c.category === sub.category);
    if (!cat) categories.push((cat = { category: sub.category, value: 0, subcategories: [] }));
    cat.subcategories.push(sub);
  }
  for (const cat of categories) cat.value = mean(cat.subcategories.map((s) => s.value));

  return {
    categories,
    subcategories,
    overall: mean(subcategories.map((s) => s.value)),
    played: b.scenarios.filter((s) => bests.has(scenarioKey(s.name))).length,
    total: b.scenarios.length,
  };
}

/** The rank a rating value falls in (-1 below the first rank) and the progress within it. */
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

// ---- Current rank (benchmark rules) --------------------------------------------

export interface CurrentRank {
  /**
   * `energy`: the sheet lists energy per rank (Voltaic) - overall energy is the
   * harmonic mean of the best energy per subcategory.
   * `lowest`: no energy values (Viscose) - the lowest rank reached across subcategories.
   */
  method: 'energy' | 'lowest';
  /** Index into `ranks`, or -1 when unranked. */
  rank: number;
  /** Counted subcategories with no score yet (a rank needs one in each). */
  missing: string[];
  /** Overall energy (energy method only). */
  energy?: number;
  /** For the lowest-rank method: counted subcategories still below the next rank. */
  belowNext?: number;
}

/** Subcategories that don't count toward rank (Voltaic: Strafe). */
const NOT_COUNTED = /strafe/i;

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

const harmonicMean = (xs: number[]) => (xs.length && xs.every((x) => x > 0) ? xs.length / xs.reduce((a, x) => a + 1 / x, 0) : 0);

export function currentRank(b: Benchmark, bests: Map<string, number>): CurrentRank {
  const subs = new Map<string, (typeof b.scenarios)[number][]>();
  for (const s of b.scenarios) {
    const key = `${s.category} › ${s.subcategory}`;
    subs.set(key, [...(subs.get(key) ?? []), s]);
  }
  const energyMethod = !!b.rankPoints && b.rankPoints.some((p) => p !== null);
  const counted = [...subs].filter(([, list]) => !(energyMethod && NOT_COUNTED.test(list[0].subcategory)));
  const label = (key: string, list: (typeof b.scenarios)[number][]) => list[0].subcategory || key;
  const missing = counted.filter(([, list]) => !list.some((s) => bests.has(scenarioKey(s.name)))).map(([k, l]) => label(k, l));

  if (energyMethod) {
    const points = b.rankPoints!;
    const energies = counted.map(([, list]) =>
      Math.max(0, ...list.map((s) => (bests.has(scenarioKey(s.name)) ? scenarioEnergy(bests.get(scenarioKey(s.name))!, s.thresholds, points) : 0))),
    );
    const energy = missing.length ? 0 : harmonicMean(energies);
    let rank = -1;
    points.forEach((p, i) => {
      if (p !== null && energy >= p) rank = i;
    });
    return { method: 'energy', rank: missing.length ? -1 : rank, missing, energy };
  }

  // Lowest rank reached across subcategories.
  const bestRanks = counted.map(([, list]) =>
    Math.max(-1, ...list.map((s) => (bests.has(scenarioKey(s.name)) ? rankStatus(bests.get(scenarioKey(s.name))!, s.thresholds).rank : -1))),
  );
  const rank = missing.length ? -1 : Math.min(...bestRanks);
  const belowNext = bestRanks.filter((r) => r <= rank).length;
  return { method: 'lowest', rank, missing, belowNext: rank < b.ranks.length - 1 ? belowNext : 0 };
}
