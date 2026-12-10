// Analysis page insights over runs and benchmarks: which rank-ups are closest,
// how the rank developed over time, how settings compare per aim type, and
// how aim-capture misses spread over a benchmark's categories. Pure functions.
import { MISS_KINDS, TRACK_STATES, type MissKind, type TrackState } from './aim/analysis';
import { rankStatus, scenarioKey, type Benchmark } from './benchmark';
import { settingsKey } from './insights';
import { rateBenchmark, type BenchmarkRating } from './rating';
import { groupBy, sortByTime } from './stats';
import type { Run } from './types';

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ---- Closest rank-ups ----------------------------------------------------------

export interface RankUp {
  scenario: string;
  category: string;
  subcategory: string;
  pb: number | null;
  /** Index into `ranks` of the next rank to reach. */
  nextRank: number;
  /** Score of that rank. */
  target: number;
  /** Points still needed (the whole target when unplayed). */
  gap: number;
  /** Gap relative to the PB (Infinity when unplayed). */
  gapPct: number;
  /** Reaching it lifts a subcategory that holds the overall rank back. */
  bottleneck: boolean;
}

/**
 * Every benchmark scenario's next rank, closest first, with the ones that
 * would lift the overall rank ahead. The overall rank is held back by the
 * lowest counted subcategories; raising any of their scenarios past the
 * subcategory's current level lifts it.
 */
export function closestRankUps(b: Benchmark, bests: Map<string, number>, rating: BenchmarkRating = rateBenchmark(b, bests)): RankUp[] {
  const counted = rating.subcategories.filter((s) => s.counted);
  const low = counted.length ? Math.min(...counted.map((s) => Math.floor(s.value))) : -1;
  const level = new Map(rating.subcategories.map((s) => [`${s.category}\u0000${s.subcategory}`, s]));
  const out: RankUp[] = [];
  for (const s of b.scenarios) {
    const sub = level.get(`${s.category}\u0000${s.subcategory}`);
    const subLow = !!sub?.counted && Math.floor(sub.value) === low;
    // Ladder index of the subcategory's current rank (-1 below the first).
    const subRank = sub ? Math.floor(sub.value) - 1 : -1;
    const pb = bests.get(scenarioKey(s.name)) ?? null;
    const from = pb === null ? -1 : rankStatus(pb, s.thresholds).rank;
    const nextRank = s.thresholds.findIndex((t, i) => i > from && t !== null);
    if (nextRank < 0) continue; // top rank
    const target = s.thresholds[nextRank]!;
    const gap = pb === null ? target : target - pb;
    out.push({
      scenario: s.name,
      category: s.category,
      subcategory: s.subcategory,
      pb,
      nextRank,
      target,
      gap,
      gapPct: pb && pb > 0 ? gap / pb : Infinity,
      bottleneck: subLow && nextRank > subRank,
    });
  }
  return out.sort((x, y) => Number(y.bottleneck) - Number(x.bottleneck) || x.gapPct - y.gapPct);
}

// ---- Rank history --------------------------------------------------------------

export interface RankHistoryPoint {
  date: Date;
  /** Overall ladder position, or null while a counted subcategory is unplayed. */
  overall: number | null;
  /** Ladder position per category (null while unplayed). */
  categories: Record<string, number | null>;
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** The benchmark rating at the end of each day that set a PB on one of its scenarios. */
export function rankHistory(b: Benchmark, runs: readonly Run[]): RankHistoryPoint[] {
  const keys = new Set(b.scenarios.map((s) => scenarioKey(s.name)));
  const bests = new Map<string, number>();
  const out: RankHistoryPoint[] = [];
  let day: string | null = null;
  let dayDate: Date | null = null;
  let changed = false;
  const flush = () => {
    if (!changed || !dayDate) return;
    const r = rateBenchmark(b, bests);
    out.push({
      date: dayDate,
      overall: r.overall > 0 ? r.overall : null,
      categories: Object.fromEntries(r.categories.map((c) => [c.category, c.value > 0 ? c.value : null])),
    });
    changed = false;
  };
  for (const run of sortByTime(runs)) {
    const k = scenarioKey(run.scenario);
    if (!keys.has(k)) continue;
    const d = dayKey(run.playedAt);
    if (d !== day) {
      flush();
      day = d;
      dayDate = new Date(run.playedAt.getFullYear(), run.playedAt.getMonth(), run.playedAt.getDate());
    }
    if (!bests.has(k) || run.score > bests.get(k)!) {
      bests.set(k, run.score);
      changed = true;
    }
  }
  flush();
  return out;
}

// ---- Aim types -----------------------------------------------------------------

export const AIM_TYPES = ['Clicking', 'Tracking', 'Switching', 'Other'] as const;
export type AimType = (typeof AIM_TYPES)[number];

function typeOf(text: string): AimType | null {
  if (/track/i.test(text)) return 'Tracking';
  if (/switch/i.test(text)) return 'Switching';
  if (/click|flick|static|dynamic|linear/i.test(text)) return 'Clicking';
  return null;
}

/** A benchmark category (or its subcategory) as a broad aim type, so any benchmark's names compare. */
export const aimType = (category: string, subcategory = ''): AimType => typeOf(category) ?? typeOf(subcategory) ?? 'Other';

/** Aim type per scenario key across all benchmarks; when they disagree the most common wins. */
export function scenarioAimTypes(benchmarks: readonly Benchmark[]): Map<string, AimType> {
  const votes = new Map<string, AimType[]>();
  for (const b of benchmarks)
    for (const s of b.scenarios) {
      const k = scenarioKey(s.name);
      votes.set(k, [...(votes.get(k) ?? []), aimType(s.category, s.subcategory)]);
    }
  const out = new Map<string, AimType>();
  for (const [k, list] of votes) {
    const counts = new Map<AimType, number>();
    for (const t of list) counts.set(t, (counts.get(t) ?? 0) + 1);
    // Ties go to the first benchmark's answer (Map keeps insertion order).
    out.set(k, [...counts].sort((x, y) => y[1] - x[1])[0][0]);
  }
  return out;
}

// ---- Settings comparison -------------------------------------------------------

export interface SettingsRow {
  setting: string;
  /** cm/360 (null when the run used another sensitivity scale) and FOV, for sorting and charting. */
  cm360: number | null;
  fov: number;
  runs: number;
  scenarios: number;
  first: Date;
  last: Date;
  /** Median score vs the scenario's own trend (0.03 = 3% above), or null with too few runs. */
  effect: number | null;
  current: boolean;
  best: boolean;
}

/** How far ahead of the runner-up a setting must be to be called best (smaller gaps are noise). */
export const BEST_MARGIN = 0.01;
/** Runs and scenarios a setting needs before its effect is shown. */
export const SETTINGS_MIN_RUNS = 15;
export const SETTINGS_MIN_SCENARIOS = 2;
/** Scenarios with fewer runs have no trend to compare against. */
const TREND_MIN = 5;

/**
 * How each sensitivity/FOV setting scored, per aim type and overall. Each run
 * is compared with its scenario's long-term trend (Theil–Sen over all its
 * runs), so getting better over time doesn't make later settings look better.
 */
export function settingsByAimType(runs: readonly Run[], types: Map<string, AimType>): Map<AimType | 'All', SettingsRow[]> {
  interface Cell { residuals: number[]; scenarios: Set<string>; first: Date; last: Date; runs: number; cm360: number | null; fov: number }
  const cells = new Map<AimType | 'All', Map<string, Cell>>();
  const add = (group: AimType | 'All', setting: string, r: Run, residual: number | null) => {
    const g = cells.get(group) ?? cells.set(group, new Map()).get(group)!;
    const c = g.get(setting) ?? g.set(setting, { residuals: [], scenarios: new Set(), first: r.playedAt, last: r.playedAt, runs: 0, cm360: r.sensCm360, fov: r.fov }).get(setting)!;
    c.runs++;
    if (residual !== null) {
      c.residuals.push(residual);
      c.scenarios.add(r.scenario);
    }
    if (r.playedAt < c.first) c.first = r.playedAt;
    if (r.playedAt > c.last) c.last = r.playedAt;
  };

  for (const [, list] of groupBy(sortByTime(runs), (r) => scenarioKey(r.scenario))) {
    const ys = list.map((r) => r.score);
    let expected: ((i: number) => number) | null = null;
    if (ys.length >= TREND_MIN) {
      const s = trendSlope(ys);
      const intercept = median(ys.map((y, i) => y - s * i));
      expected = (i) => intercept + s * i;
    }
    const type = types.get(scenarioKey(list[0].scenario)) ?? 'Other';
    list.forEach((r, i) => {
      const e = expected?.(i);
      const residual = e && e > 0 ? r.score / e - 1 : null;
      const setting = settingsKey(r);
      add('All', setting, r, residual);
      add(type, setting, r, residual);
    });
  }

  const latest = runs.reduce<Run | null>((a, r) => (!a || r.playedAt > a.playedAt ? r : a), null);
  const current = latest ? settingsKey(latest) : null;
  const out = new Map<AimType | 'All', SettingsRow[]>();
  for (const group of ['All', ...AIM_TYPES] as const) {
    const g = cells.get(group);
    if (!g) continue;
    const rows: SettingsRow[] = [...g].map(([setting, c]) => ({
      setting,
      cm360: c.cm360,
      fov: c.fov,
      runs: c.runs,
      scenarios: c.scenarios.size,
      first: c.first,
      last: c.last,
      effect: c.residuals.length >= SETTINGS_MIN_RUNS && c.scenarios.size >= SETTINGS_MIN_SCENARIOS ? median(c.residuals) : null,
      current: setting === current,
      best: false,
    }));
    const rated = rows.filter((r) => r.effect !== null).sort((a, b) => b.effect! - a.effect!);
    if (rated.length > 1 && rated[0].effect! - rated[1].effect! >= BEST_MARGIN) rated[0].best = true;
    // Lowest sensitivity (fewest cm/360) first, then FOV; other sens scales last.
    out.set(group, rows.sort((a, b) => (a.cm360 ?? Infinity) - (b.cm360 ?? Infinity) || a.fov - b.fov || a.setting.localeCompare(b.setting)));
  }
  return out;
}

/** Theil–Sen slope over (at most) the last 400 runs, sampled evenly, to keep it quick. */
function trendSlope(ys: readonly number[]): number {
  const step = Math.max(1, Math.ceil(ys.length / 400));
  const slopes: number[] = [];
  for (let i = 0; i < ys.length; i += step) for (let j = i + step; j < ys.length; j += step) slopes.push((ys[j] - ys[i]) / (j - i));
  return slopes.length ? median(slopes) : 0;
}

// ---- Misses by category --------------------------------------------------------

export interface CategoryMisses {
  category: string;
  recordings: number;
  total: number;
  /** Miss kinds by count, most first (only kinds that occurred). */
  kinds: { kind: MissKind; count: number; share: number }[];
  /** Where the crosshair was while tracking (null without tracking recordings). */
  tracking: TrackingShares | null;
}

/** Share of tracking time on, behind, ahead of and otherwise off the target, over several recordings. */
export interface TrackingShares {
  recordings: number;
  states: Record<TrackState, number>;
}

interface TrackedSummary {
  durationMs?: number;
  tracking?: { onTarget: number; states?: Record<TrackState, number> } | null;
}

/**
 * Tracking shares averaged over recordings, weighted by length. Counts only
 * recordings with a target found (some time on it) and known states (they
 * need the sensitivity); null when there are none.
 */
export function trackingShares(summaries: readonly TrackedSummary[]): TrackingShares | null {
  const states = Object.fromEntries(TRACK_STATES.map((k) => [k, 0])) as Record<TrackState, number>;
  let weight = 0;
  let recordings = 0;
  for (const s of summaries) {
    const st = s.tracking?.states;
    if (!st || !(s.tracking!.onTarget > 0)) continue;
    const w = Math.max(1, s.durationMs ?? 1);
    for (const k of TRACK_STATES) states[k] += (st[k] ?? 0) * w;
    weight += w;
    recordings++;
  }
  if (!recordings) return null;
  for (const k of TRACK_STATES) states[k] /= weight;
  return { recordings, states };
}

/**
 * Aim-capture misses summed per benchmark category, across every benchmark
 * (recordings matched by scenario name; a scenario listed in several tabs
 * uses the first). Recordings of scenarios in no benchmark are left out.
 */
export function missesByCategory(
  recordings: readonly { scenario?: string | null; summary: { missKinds: Record<MissKind, number> } & TrackedSummary }[],
  benchmarks: readonly Benchmark[],
): CategoryMisses[] {
  const listed = benchmarks.flatMap((b) => b.scenarios);
  const catOf = new Map<string, string>();
  for (const s of listed) if (!catOf.has(scenarioKey(s.name))) catOf.set(scenarioKey(s.name), s.category);
  const sums = new Map<string, { recordings: number; misses: Record<MissKind, number>; summaries: TrackedSummary[] }>();
  for (const r of recordings) {
    const cat = r.scenario ? catOf.get(scenarioKey(r.scenario)) : undefined;
    if (!cat) continue;
    const s = sums.get(cat) ?? sums.set(cat, { recordings: 0, misses: Object.fromEntries(MISS_KINDS.map((k) => [k, 0])) as Record<MissKind, number>, summaries: [] }).get(cat)!;
    s.recordings++;
    s.summaries.push(r.summary);
    for (const k of MISS_KINDS) s.misses[k] += r.summary.missKinds[k] ?? 0;
  }
  const order = [...new Set(listed.map((s) => s.category))];
  return [...sums]
    .map(([category, s]) => {
      const total = MISS_KINDS.reduce((n, k) => n + s.misses[k], 0);
      return {
        category,
        recordings: s.recordings,
        total,
        kinds: MISS_KINDS.filter((k) => s.misses[k] > 0)
          .map((k) => ({ kind: k, count: s.misses[k], share: s.misses[k] / total }))
          .sort((x, y) => y.count - x.count),
        tracking: trackingShares(s.summaries),
      };
    })
    .sort((x, y) => order.indexOf(x.category) - order.indexOf(y.category));
}
