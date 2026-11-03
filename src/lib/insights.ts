// Analysis over a player's runs: trends/plateaus, warm-up, settings changes,
// and the speed/accuracy trade-off. Pure functions; the UI lives elsewhere.
import { groupBy, groupSessions, mean, sortByTime, type Session } from './stats';
import type { Run } from './types';

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ---- Trend / plateau ---------------------------------------------------------

export type TrendStatus = 'new' | 'improving' | 'steady' | 'plateau' | 'declining';

export interface Trend {
  status: TrendStatus;
  /** Change of the (robustly) fitted score per 10 runs, as a % of the window's mean score. */
  slopePct: number;
  /** Runs played since the last personal best (0 = the latest run is the PB). */
  runsSincePb: number;
  /** Number of recent runs the slope is fitted on. */
  window: number;
}

/** Least-squares slope of ys against 0..n-1. */
export function slope(ys: readonly number[]): number {
  const n = ys.length;
  if (n < 2) return 0;
  const mx = (n - 1) / 2;
  const my = mean(ys);
  let num = 0;
  let den = 0;
  ys.forEach((y, x) => {
    num += (x - mx) * (y - my);
    den += (x - mx) ** 2;
  });
  return num / den;
}

/**
 * Theil–Sen slope: the median of all pairwise slopes. Unlike least squares,
 * one outlier run (a lucky PB, a disconnect) doesn't tilt the trend.
 */
export function robustSlope(ys: readonly number[]): number {
  const slopes: number[] = [];
  for (let i = 0; i < ys.length; i++) for (let j = i + 1; j < ys.length; j++) slopes.push((ys[j] - ys[i]) / (j - i));
  return slopes.length ? median(slopes) : 0;
}

export const TREND_MIN_RUNS = 10;
const TREND_WINDOW = 20;
/** A slope beyond ±1.5% of the mean per 10 runs counts as a real trend. */
const TREND_SLOPE_PCT = 1.5;
/** No PB in this many runs (with a flat slope) is a plateau. */
const PLATEAU_RUNS = 10;

/** Trend of one scenario's scores. `runs` must belong to a single scenario. */
export function scenarioTrend(runs: readonly Run[]): Trend {
  const sorted = sortByTime(runs);
  let best = -Infinity;
  let lastPb = 0;
  sorted.forEach((r, i) => {
    if (r.score > best) {
      best = r.score;
      lastPb = i;
    }
  });
  const runsSincePb = sorted.length - 1 - lastPb;
  const recent = sorted.slice(-TREND_WINDOW).map((r) => r.score);
  const m = mean(recent);
  const slopePct = m > 0 ? ((robustSlope(recent) * 10) / m) * 100 : 0;

  let status: TrendStatus;
  if (sorted.length < TREND_MIN_RUNS) status = 'new';
  else if (slopePct >= TREND_SLOPE_PCT) status = 'improving';
  else if (slopePct <= -TREND_SLOPE_PCT) status = 'declining';
  else if (runsSincePb >= PLATEAU_RUNS) status = 'plateau';
  else status = 'steady';
  return { status, slopePct, runsSincePb, window: recent.length };
}

export const TREND_LABEL: Record<TrendStatus, string> = {
  new: 'Not enough runs',
  improving: 'Improving',
  steady: 'Steady',
  plateau: 'Plateau',
  declining: 'Declining',
};

// ---- Warm-up -------------------------------------------------------------------

export interface WarmupPoint {
  /** 1-based run number within a session; the last bucket collects the rest. */
  position: number;
  /** Mean score relative to each scenario's median (1 = typical). */
  relative: number;
  count: number;
}

export interface Warmup {
  curve: WarmupPoint[];
  /** Runs it usually takes to reach full performance, or null if unclear. */
  runs: number | null;
  /** Typical performance of the first run vs settled play, e.g. -0.04 = 4% lower. */
  firstRunDelta: number | null;
}

const WARMUP_BUCKETS = 10;
const WARMUP_MIN_SCENARIO_RUNS = 5;
const WARMUP_MIN_SAMPLES = 3;
/** Within 2% of settled performance counts as warmed up. */
const WARMUP_TOLERANCE = 0.02;

export function warmup(runs: readonly Run[], sessions: Session[] = groupSessions(runs)): Warmup {
  // Baseline: each scenario's median score (only scenarios with enough runs).
  const baseline = new Map<string, number>();
  for (const [scenario, list] of groupBy(runs, (r) => r.scenario)) {
    if (list.length >= WARMUP_MIN_SCENARIO_RUNS) baseline.set(scenario, median(list.map((r) => r.score)));
  }

  const buckets = Array.from({ length: WARMUP_BUCKETS }, () => [] as number[]);
  for (const s of sessions) {
    s.runs.forEach((r, i) => {
      const base = baseline.get(r.scenario);
      if (base) buckets[Math.min(i, WARMUP_BUCKETS - 1)].push(r.score / base);
    });
  }
  const curve = buckets
    .map((xs, i) => ({ position: i + 1, relative: mean(xs), count: xs.length }))
    .filter((p) => p.count >= WARMUP_MIN_SAMPLES);

  // Settled level: the later half of the curve.
  const later = curve.filter((p) => p.position > WARMUP_BUCKETS / 2);
  if (curve.length < 4 || !later.length) return { curve, runs: null, firstRunDelta: null };
  const settled = mean(later.map((p) => p.relative));
  const ready = curve.find((p) => p.relative >= settled * (1 - WARMUP_TOLERANCE));
  const first = curve.find((p) => p.position === 1);
  return {
    curve,
    runs: ready ? ready.position - 1 : null,
    firstRunDelta: first ? first.relative / settled - 1 : null,
  };
}

// ---- Settings ----------------------------------------------------------------

/** What identifies a setup: sensitivity and field of view. */
export function settingsKey(r: Run): string {
  const sens = r.sensCm360 !== null ? `${round(r.sensCm360)} cm/360` : `${round(r.horizSens)} ${r.sensScale}`;
  return `${sens} · ${round(r.fov)} FOV${r.fovScale ? ` (${r.fovScale})` : ''}`;
}

const round = (x: number) => Math.round(x * 100) / 100;

export interface SettingsPeriod {
  label: string;
  start: Date;
  end: Date;
  runs: Run[];
}

/** Split runs into periods of unchanged settings, oldest first. */
export function settingsPeriods(runs: readonly Run[]): SettingsPeriod[] {
  const periods: SettingsPeriod[] = [];
  for (const r of sortByTime(runs)) {
    const label = settingsKey(r);
    const cur = periods[periods.length - 1];
    if (cur && cur.label === label) {
      cur.runs.push(r);
      cur.end = r.playedAt;
    } else {
      periods.push({ label, start: r.playedAt, end: r.playedAt, runs: [r] });
    }
  }
  return periods;
}

export interface SettingsChange {
  at: Date;
  from: string;
  to: string;
  /** Median relative score change across scenarios played on both sides (e.g. 0.03 = +3%). */
  effect: number | null;
  /** Per-scenario expected (trend-projected) and actual means after the change. */
  scenarios: { scenario: string; before: number; after: number; change: number }[];
}

const COMPARE_RUNS = 10;
const TREND_FIT_MIN = 5;
const MIN_SIDE_RUNS = 2;

/**
 * Compare performance around each settings change: for every scenario played
 * on both sides, its first runs after the change vs what its last runs before
 * the change (and their trend) predicted.
 */
export function settingsChanges(periods: SettingsPeriod[]): SettingsChange[] {
  const out: SettingsChange[] = [];
  for (let i = 1; i < periods.length; i++) {
    const before = groupBy(periods[i - 1].runs, (r) => r.scenario);
    const after = groupBy(periods[i].runs, (r) => r.scenario);
    const scenarios: SettingsChange['scenarios'] = [];
    for (const [scenario, a] of after) {
      const b = before.get(scenario);
      if (!b || b.length < MIN_SIDE_RUNS || a.length < MIN_SIDE_RUNS) continue;
      const bs = b.slice(-COMPARE_RUNS).map((r) => r.score);
      const as = a.slice(0, COMPARE_RUNS).map((r) => r.score);
      // Project the pre-change trend forward, so normal improvement isn't
      // credited to the new settings (needs enough runs for a stable slope).
      const trend = bs.length >= TREND_FIT_MIN ? robustSlope(bs) : 0;
      const expected = mean(bs) + trend * ((bs.length + as.length) / 2);
      const am = mean(as);
      if (expected > 0) scenarios.push({ scenario, before: expected, after: am, change: am / expected - 1 });
    }
    out.push({
      at: periods[i].start,
      from: periods[i - 1].label,
      to: periods[i].label,
      effect: scenarios.length ? median(scenarios.map((s) => s.change)) : null,
      scenarios,
    });
  }
  return out;
}

// ---- Correlation ---------------------------------------------------------------

/** Pearson correlation, or null with fewer than 3 points or no variance. */
export function pearson(xs: readonly number[], ys: readonly number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const mx = mean(xs.slice(0, n));
  const my = mean(ys.slice(0, n));
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

/** Plain-language reading of accuracy-vs-TTK correlation (lower TTK = faster). */
export function speedAccuracyText(r: number | null): string {
  if (r === null) return 'Not enough runs with kills to compare speed and accuracy.';
  if (r >= 0.3) return 'Your more accurate runs tend to be slower: you trade speed for accuracy.';
  if (r <= -0.3) return 'Your more accurate runs are also faster: accuracy and speed go together for you.';
  return 'No clear trade-off between speed and accuracy in your runs.';
}
