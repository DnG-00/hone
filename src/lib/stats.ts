import type { Run } from './types';

export interface ScenarioSummary {
  scenario: string;
  plays: number;
  best: Run;
  last: Run;
  /** Mean score of the last 10 runs. */
  recentAvg: number;
  /** Mean accuracy over all runs, 0..1. */
  avgAccuracy: number;
  /** Distinct scenario hashes seen (more than one means the scenario was edited). */
  versions: number;
}

const byTime = (a: Run, b: Run) => a.playedAt.getTime() - b.playedAt.getTime();

export function sortByTime(runs: readonly Run[]): Run[] {
  return [...runs].sort(byTime);
}

export function mean(xs: readonly number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

export function groupBy<T, K>(items: readonly T[], key: (t: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const it of items) {
    const k = key(it);
    const list = out.get(k);
    if (list) list.push(it);
    else out.set(k, [it]);
  }
  return out;
}

export function summarizeScenarios(runs: readonly Run[]): ScenarioSummary[] {
  const out: ScenarioSummary[] = [];
  for (const [scenario, list] of groupBy(runs, (r) => r.scenario)) {
    const sorted = sortByTime(list);
    const best = sorted.reduce((a, b) => (b.score > a.score ? b : a));
    out.push({
      scenario,
      plays: sorted.length,
      best,
      last: sorted[sorted.length - 1],
      recentAvg: mean(sorted.slice(-10).map((r) => r.score)),
      avgAccuracy: mean(sorted.map((r) => r.accuracy)),
      versions: new Set(sorted.map((r) => r.scenarioHash)).size,
    });
  }
  return out.sort((a, b) => b.last.playedAt.getTime() - a.last.playedAt.getTime());
}

/** Trailing rolling mean; the first window-1 points average what is available. */
export function rollingAverage(values: readonly number[], window: number): number[] {
  const out: number[] = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= window) sum -= values[i - window];
    out.push(sum / Math.min(i + 1, window));
  }
  return out;
}

/**
 * Ids of runs that set a new personal best when they were played
 * (strictly higher than every earlier run of the same scenario).
 * The first run of a scenario counts as a PB.
 */
export function personalBestIds(runs: readonly Run[]): Set<string> {
  const best = new Map<string, number>();
  const ids = new Set<string>();
  for (const r of sortByTime(runs)) {
    const prev = best.get(r.scenario);
    if (prev === undefined || r.score > prev) {
      best.set(r.scenario, r.score);
      ids.add(r.id);
    }
  }
  return ids;
}

export interface Session {
  /** Id of the first run; stable as long as no earlier run is imported into the gap. */
  id: string;
  start: Date;
  end: Date;
  runs: Run[];
}

/** Default gap that splits two sessions. */
export const SESSION_GAP_MS = 30 * 60 * 1000;

/** Split runs into sessions wherever two consecutive runs are more than `gapMs` apart. */
export function groupSessions(runs: readonly Run[], gapMs = SESSION_GAP_MS): Session[] {
  const sessions: Session[] = [];
  let cur: Run[] = [];
  const flush = () => {
    if (!cur.length) return;
    sessions.push({ id: cur[0].id, start: cur[0].playedAt, end: cur[cur.length - 1].playedAt, runs: cur });
    cur = [];
  };
  for (const r of sortByTime(runs)) {
    const prev = cur[cur.length - 1];
    if (prev && r.playedAt.getTime() - prev.playedAt.getTime() > gapMs) flush();
    cur.push(r);
  }
  flush();
  return sessions.reverse(); // newest first
}
