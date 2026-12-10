// Display helpers shared by the aim pages.
import { MISS_KINDS, type MissKind } from './analysis';
import { gameName, type AimSettings } from './settings';
import type { AimRecording } from './store';

export const recordingTitle = (r: AimRecording, settings?: AimSettings) =>
  r.scenario ?? r.label ?? `${gameName(settings, r.game)} recording`;

/** A copy sorted newest first (by start time). */
export const newestFirst = <T extends { startedAt: Date }>(items: readonly T[]): T[] =>
  [...items].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());

export const fmtDuration = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
};

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

/** Hit rate, or null when the recording had no shots (a tracking scenario). */
export const accuracy = (r: AimRecording) => (r.summary.shots ? r.summary.hits / r.summary.shots : null);

/** Hit rate as text, falling back to time on target for tracking. */
export function hitRateText(r: AimRecording): string {
  const acc = accuracy(r);
  if (acc !== null) return `${Math.round(acc * 100)}%`;
  const t = r.summary.tracking;
  return t ? `${Math.round(t.onTarget * 100)}% on target` : '–';
}

/** The miss kind with the most misses, if any. */
export function topMiss(r: AimRecording): MissKind | null {
  let best: MissKind | null = null;
  for (const k of MISS_KINDS) if (r.summary.missKinds[k] > (best ? r.summary.missKinds[best] : 0)) best = k;
  return best;
}

/** Sum miss counts over several summaries. */
export function sumMisses(list: { missKinds: Record<MissKind, number> }[]): Record<MissKind, number> {
  const out = Object.fromEntries(MISS_KINDS.map((k) => [k, 0])) as Record<MissKind, number>;
  for (const s of list) for (const k of MISS_KINDS) out[k] += s.missKinds[k] ?? 0;
  return out;
}

/** What a recording is filed under: the KovaaK's scenario, else the user's label; null when neither. */
export const recordingName = (r: Pick<AimRecording, 'scenario' | 'label'>) => r.scenario ?? r.label ?? null;

export interface ScenarioGroup {
  /** Scenario or label; null for recordings with neither. */
  name: string | null;
  /** Newest first. */
  recordings: AimRecording[];
  last: Date;
}

/** Recordings by scenario, most recently played first; the unnamed group goes last. */
export function groupByScenario(recs: readonly AimRecording[]): ScenarioGroup[] {
  const map = new Map<string | null, AimRecording[]>();
  for (const r of recs) {
    const k = recordingName(r);
    const list = map.get(k);
    if (list) list.push(r);
    else map.set(k, [r]);
  }
  const groups = [...map].map(([name, list]) => {
    const recordings = newestFirst(list);
    return { name, recordings, last: recordings[0].startedAt };
  });
  return groups.sort((a, b) => (a.name === null ? 1 : 0) - (b.name === null ? 1 : 0) || b.last.getTime() - a.last.getTime());
}

export interface AimTrendPoint {
  id: string;
  /** Recording start, epoch ms. */
  t: number;
  /** Clicking: hits / shots. */
  hitRate: number | null;
  /** Tracking: share of frames on the target. */
  onTarget: number | null;
  behind: number | null;
  ahead: number | null;
  /** Tracking: share of flicks after a dash that landed. */
  dashLanded: number | null;
  /** Share of misses that were overshoots / undershoots (shots, or tracking misses). */
  overshoot: number | null;
  undershoot: number | null;
  /** Score of the linked KovaaK's run. */
  score: number | null;
}

const share = (n: number, total: number) => (total > 0 ? n / total : null);

/** One point per recording, oldest first, for the scenario trend chart. */
export function aimTrend(recs: readonly AimRecording[], scores: ReadonlyMap<string, number> = new Map()): AimTrendPoint[] {
  return [...recs]
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())
    .map((r) => {
      const s = r.summary;
      const tr = s.tracking;
      const flicks = tr?.dashFlicks;
      const flickTotal = flicks ? flicks.landed + flicks.overshoot + flicks.undershoot : 0;
      const misses = s.shots
        ? { over: s.missKinds.overshoot, under: s.missKinds.undershoot, total: s.shots - s.hits }
        : tr?.misses
          ? { over: tr.misses.overshoot, under: tr.misses.undershoot, total: tr.misses.overshoot + tr.misses.undershoot }
          : { over: 0, under: 0, total: 0 };
      return {
        id: r.id,
        t: r.startedAt.getTime(),
        hitRate: share(s.hits, s.shots),
        onTarget: tr ? tr.onTarget : null,
        behind: tr?.states?.behind ?? null,
        ahead: tr?.states?.ahead ?? null,
        dashLanded: flicks ? share(flicks.landed, flickTotal) : null,
        overshoot: share(misses.over, misses.total),
        undershoot: share(misses.under, misses.total),
        score: r.runId ? (scores.get(r.runId) ?? null) : null,
      };
    });
}

const WEEK_MS = 7 * 86_400_000;

/** One week of recordings, summed. Rates are null when nothing in the week measures them. */
export interface WeekStats {
  recordings: number;
  /** Clicking: hits / shots. */
  hitRate: number | null;
  /** Tracking: mean share of time on target. */
  onTarget: number | null;
  /** Misses of each kind per shot. */
  missRate: Record<MissKind, number> | null;
}

function weekStats(recs: readonly AimRecording[]): WeekStats {
  let shots = 0;
  let hits = 0;
  const tracking: number[] = [];
  for (const r of recs) {
    shots += r.summary.shots;
    hits += r.summary.hits;
    if (r.summary.tracking) tracking.push(r.summary.tracking.onTarget);
  }
  const misses = sumMisses(recs.map((r) => r.summary));
  return {
    recordings: recs.length,
    hitRate: shots ? hits / shots : null,
    onTarget: tracking.length ? tracking.reduce((a, b) => a + b, 0) / tracking.length : null,
    missRate: shots ? (Object.fromEntries(MISS_KINDS.map((k) => [k, misses[k] / shots])) as Record<MissKind, number>) : null,
  };
}

/** The last 7 days against the 7 before them. */
export function weekCompare(recs: readonly AimRecording[], now = Date.now()): { thisWeek: WeekStats; lastWeek: WeekStats } {
  const inRange = (from: number, to: number) => recs.filter((r) => r.startedAt.getTime() > from && r.startedAt.getTime() <= to);
  return { thisWeek: weekStats(inRange(now - WEEK_MS, now)), lastWeek: weekStats(inRange(now - 2 * WEEK_MS, now - WEEK_MS)) };
}
