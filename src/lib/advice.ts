// Advice for the Aim page: short tips built by fixed rules from the player's
// recent runs and aim recordings, across every imported benchmark. Every tip carries the numbers it is
// based on and a link to that data. No sensitivity or FOV advice, by design.
import { checks, MISS_KINDS, type AimSummary, type Check, type MissKind } from './aim/analysis';
import { aimType, type AimType } from './analysis';
import { scenarioKey, type Benchmark, type BenchmarkScenario } from './benchmark';
import { scenarioTrend } from './insights';
import { sortByTime } from './stats';
import type { Run } from './types';

export interface Advice {
  id: string;
  kind: 'habit-clicking' | 'habit-tracking' | 'plateau' | 'speed';
  title: string;
  text: string;
  /** The numbers behind the tip. Required: a rule that can't fill it doesn't fire. */
  evidence: string;
  /** Scenario whose page shows the data (the aim page for that scenario). */
  scenario: string;
  /** Why it matters, in one sentence (shown when the tip is expanded). */
  why: string;
  /** Habits: the check group (`Check.group`), used to find the moments to show as clips. */
  group?: string;
  /** Habits: how often it showed up this week vs the week before (recordings with it, of those it applies to). */
  trend?: { thisWeek: [number, number]; lastWeek: [number, number] };
  /** Habits: recordings where it showed up, newest first. */
  examples?: AdviceExample[];
  /** Plateau and speed tips: the scenario's last scores, oldest first. */
  recent?: number[];
}

export interface AdviceExample {
  id: string;
  scenario: string;
  date: Date;
  /** The measurement in that recording, e.g. "41 ms behind". */
  value: string;
}

export interface AdviceRecording {
  id: string;
  scenario: string | null;
  label: string | null;
  startedAt: Date;
  summary: AimSummary;
}

/** Only data from this many days back counts. */
export const ADVICE_WINDOW_DAYS = 14;
export const MAX_ADVICE = 4;
/** Habits: the most recent recordings looked at, how many must apply, and how often a check must fire. */
export const HABIT_RECORDINGS = 20;
export const HABIT_MIN_RECORDINGS = 4;
export const HABIT_SHARE = 0.5;
const MAX_HABITS = 2;
const MAX_EXAMPLES = 5;
/** Trend: each week needs this many recordings the habit applies to. */
const TREND_MIN = 2;
/** Plateau: runs without a personal best, and recent runs needed to judge it. */
export const PLATEAU_RUNS = 10;
const RECENT_BLOCK = 10;
/** A recent slope within ±1.5% per 10 runs counts as flat (as in `scenarioTrend`). */
const FLAT_SLOPE_PCT = 1.5;
/** Speed vs accuracy: an accuracy drop this large with a score within ±2% means slow down. */
export const ACCURACY_DROP = 0.05;
const SCORE_FLAT = 0.02;
export const HIGH_ACCURACY = 0.95;

const DAY_MS = 86_400_000;

function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const fmtScore = (x: number) => (Math.abs(x) >= 100 ? Math.round(x).toLocaleString('en-US') : (Math.round(x * 10) / 10).toString());
const fmtDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** A benchmark scenario and the tab it was found on (the first tab that lists it). */
interface Listed {
  s: BenchmarkScenario;
  tab: Benchmark;
}

export function adviceFor({
  benchmarks,
  runs,
  recordings,
  now,
  unlistedType = 'Other',
}: {
  benchmarks: readonly Benchmark[];
  runs: readonly Run[];
  recordings: readonly AdviceRecording[];
  now: number;
  /**
   * Aim type for recordings of scenarios in no benchmark. 'Other' (the default)
   * allows only clicking habits, so mixed recordings (autofire, switching)
   * never feed tracking ones; one scenario's own advice can pass its type.
   */
  unlistedType?: AimType;
}): Advice[] {
  const since = now - ADVICE_WINDOW_DAYS * DAY_MS;
  const byKey = new Map<string, Listed>();
  for (const tab of benchmarks) for (const s of tab.scenarios) if (!byKey.has(scenarioKey(s.name))) byKey.set(scenarioKey(s.name), { s, tab });
  const out: Advice[] = [...habits(recordings, byKey, since, now, unlistedType)];
  const seen = new Set(out.map((a) => scenarioKey(a.scenario)));
  const add = (a: Advice) => {
    // One tip per scenario.
    if (seen.has(scenarioKey(a.scenario))) return;
    seen.add(scenarioKey(a.scenario));
    out.push(a);
  };

  const runsByKey = new Map<string, Run[]>();
  for (const r of runs) {
    const k = scenarioKey(r.scenario);
    if (byKey.has(k)) (runsByKey.get(k) ?? runsByKey.set(k, []).get(k)!).push(r);
  }
  const scenarioRuns = [...runsByKey].map(([k, list]) => ({ ...byKey.get(k)!, all: sortByTime(list) }));

  // A speed/accuracy tip is the more specific diagnosis for a stuck scenario, so it
  // claims the scenario before the plateau tip; it is still listed after plateaus.
  const speed = speedAccuracy(scenarioRuns, since).filter((a) => !seen.has(scenarioKey(a.scenario)));
  speed.forEach((a) => seen.add(scenarioKey(a.scenario)));
  plateaus(scenarioRuns, since, benchmarks).forEach(add);
  out.push(...speed);
  return out.slice(0, MAX_ADVICE);
}

// ---- Habits ------------------------------------------------------------------

const MISS_WHY = 'Every miss costs a second shot, and the time to line it up again.';
const LEAN_WHY = 'Misses that always land on the same side point to your setup or arm position, not your speed.';
const HABIT_WHY: Record<string, string> = {
  'miss-overshoot': 'Going past the target means a second movement back before you can hit it.',
  'miss-undershoot': 'Stopping short means a second movement before you can hit it.',
  'miss-early': 'Clicking before you arrive turns a good flick into a miss.',
  'miss-late': 'Waiting too long lets the target move away or wastes the time you saved flicking.',
  'miss-off-axis': 'A flick that drifts sideways needs a correction across its path, which is slow and hard to judge.',
  'miss-static': MISS_WHY,
  'lean-left': LEAN_WHY,
  'lean-right': LEAN_WHY,
  'lean-above': LEAN_WHY,
  'lean-below': LEAN_WHY,
  'slow-reaction': 'Every millisecond before you move is added to every target.',
  trails: 'Staying behind loses time on target every time it moves.',
  leads: 'Running ahead loses time on target as much as falling behind does.',
  'vertical-tracking': 'Targets move up and down too; losing height drops you off small targets.',
  'tracking-overshoot': 'Going past the target when it slows or turns takes you off it until you come back.',
  'tracking-undershoot': 'When it speeds up and you don’t, you lose it until you catch up.',
  'slow-turns': 'Each direction change you follow late is time off the target.',
  'dash-flicks': 'A flick that misses after a dash leaves you chasing the target instead of tracking it.',
  'shaky-tracking': 'Small wobbles pull you off small targets even when your speed is right.',
  'shaky-clicking': 'Clicking while your crosshair moves back and forth turns shots that were on target into misses.',
};

const HABIT_TEXT: Record<string, { title: string; text: string }> = {
  'miss-overshoot': { title: 'Overshooting flicks', text: 'Slow the end of each flick.' },
  'miss-undershoot': { title: 'Stopping short', text: 'Commit to the full distance.' },
  'miss-early': { title: 'Clicking too early', text: 'Let the crosshair arrive first.' },
  'miss-late': { title: 'Clicking too late', text: 'Click as you cross the target.' },
  'miss-off-axis': { title: 'Flicks drift sideways', text: 'Flick straight at the target.' },
  'miss-static': { title: 'Clicking just off target', text: 'Make a small correction before clicking.' },
  'lean-left': { title: 'Misses lean left', text: 'Check your arm and mouse angle.' },
  'lean-right': { title: 'Misses lean right', text: 'Check your arm and mouse angle.' },
  'lean-above': { title: 'Misses lean high', text: 'Check your arm and mouse angle.' },
  'lean-below': { title: 'Misses lean low', text: 'Check your arm and mouse angle.' },
  'slow-reaction': { title: 'Slow to start moving', text: 'Move as soon as the target appears.' },
  trails: { title: 'Trailing the target', text: 'Stay with it; anticipate its path.' },
  leads: { title: 'Leading too much', text: "Match the target's speed." },
  'vertical-tracking': { title: 'Weak vertical tracking', text: 'Follow its height, not just its sideways movement.' },
  'tracking-overshoot': { title: 'Overshooting while tracking', text: 'Slow down sooner when it slows or turns.' },
  'tracking-undershoot': { title: 'Losing the target', text: 'Match its speed when it speeds up.' },
  'slow-turns': { title: 'Slow on direction changes', text: 'React to turns sooner.' },
  'dash-flicks': { title: 'Missing flicks after dashes', text: 'Flick straight onto it after a dash.' },
  'shaky-tracking': { title: 'Shaky tracking', text: 'Loosen your grip.' },
  'shaky-clicking': { title: 'Shaky on target', text: 'Settle on the target before you click.' },
};

/** Whether a check applies to a recording at all (the denominator of "in N of M recordings"). */
const isTrackingGroup = (g: string) =>
  ['trails', 'leads', 'vertical-tracking', 'tracking-overshoot', 'tracking-undershoot', 'slow-turns', 'dash-flicks', 'shaky-tracking'].includes(g);
/**
 * Whether a check applies to a recording at all (the denominator of "in N of M
 * recordings"): tracking checks only on the benchmark's tracking scenarios where
 * the target was actually detected (autofire clicking scenarios record no clicks
 * and look like tracking, with target switches read as shakiness); clicking
 * checks only on the other scenarios, with enough shots.
 */
function applies(g: string, s: AimSummary, type: AimType): boolean {
  if (isTrackingGroup(g)) return type === 'Tracking' && s.tracking !== null && s.tracking.onTarget > 0;
  return type !== 'Tracking' && s.shots >= 10;
}

function habits(recordings: readonly AdviceRecording[], byKey: Map<string, Listed>, since: number, now: number, unlistedType: AimType): Advice[] {
  const nameOf = (r: AdviceRecording) => r.scenario ?? r.label;
  const recent = recordings
    .filter((r) => nameOf(r) !== null && r.startedAt.getTime() >= since)
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
    .slice(0, HABIT_RECORDINGS);

  // Scenarios in no benchmark (other trainers, unbenchmarked KovaaK's) count as Other, unless the caller knows better.
  const typeOf = (r: AdviceRecording): AimType => {
    const l = byKey.get(scenarioKey(nameOf(r)!));
    return l ? aimType(l.s.category, l.s.subcategory) : unlistedType;
  };
  const fired = new Map<string, { rec: AdviceRecording; check: Check }[]>();
  for (const rec of recent) {
    const groups = new Set<string>();
    for (const c of checks(rec.summary)) {
      if (groups.has(c.group) || !applies(c.group, rec.summary, typeOf(rec))) continue; // one count per recording
      groups.add(c.group);
      (fired.get(c.group) ?? fired.set(c.group, []).get(c.group)!).push({ rec, check: c });
    }
  }

  const weekStart = now - 7 * DAY_MS;
  const found: (Advice & { share: number })[] = [];
  for (const [group, hits] of fired) {
    const text = HABIT_TEXT[group];
    if (!text) continue;
    const eligible = recent.filter((r) => applies(group, r.summary, typeOf(r)));
    if (eligible.length < HABIT_MIN_RECORDINGS || hits.length / eligible.length < HABIT_SHARE) continue;
    const measured = habitEvidence(group, hits);
    if (!measured) continue;
    const week = (inWeek: (t: number) => boolean): [number, number] => [
      hits.filter((h) => inWeek(h.rec.startedAt.getTime())).length,
      eligible.filter((r) => inWeek(r.startedAt.getTime())).length,
    ];
    const thisWeek = week((t) => t >= weekStart);
    const lastWeek = week((t) => t < weekStart);
    found.push({
      id: `habit:${group}`,
      kind: isTrackingGroup(group) ? 'habit-tracking' : 'habit-clicking',
      ...text,
      evidence: `${measured} · in ${hits.length} of your last ${eligible.length} recordings (${ADVICE_WINDOW_DAYS} days)`,
      scenario: mostCommon(hits.map((h) => nameOf(h.rec)!)),
      why: HABIT_WHY[group],
      group,
      trend: thisWeek[1] >= TREND_MIN && lastWeek[1] >= TREND_MIN ? { thisWeek, lastWeek } : undefined,
      examples: hits.slice(0, MAX_EXAMPLES).map((h) => ({
        id: h.rec.id,
        scenario: nameOf(h.rec)!,
        date: h.rec.startedAt,
        value: exampleValue(h.check, h.rec.summary),
      })),
      share: hits.length / eligible.length,
    });
  }
  return found
    .sort((a, b) => b.share - a.share)
    .slice(0, MAX_HABITS)
    .map(({ share: _s, ...a }) => a);
}

/** One recording's measurement, short. */
function exampleValue(c: Check, s: AimSummary): string {
  const v = c.value;
  if (c.id.startsWith('miss-')) {
    const kind = c.id.slice(5) as MissKind;
    return `${s.missKinds[kind]} of ${s.shots - s.hits} misses`;
  }
  switch (c.id) {
    case 'lean-left':
    case 'lean-right':
    case 'lean-above':
    case 'lean-below':
      return `${v.toFixed(2)}° ${c.id.slice(5)}`;
    case 'slow-reaction':
      return `${Math.round(v)} ms to react`;
    case 'trails-ms':
      return `${Math.round(v)} ms behind`;
    case 'trails-deg':
      return `${v.toFixed(1)}° behind`;
    case 'behind-target':
      return `behind ${pct(v)} of the time`;
    case 'leads-ms':
      return `${Math.round(v)} ms ahead`;
    case 'leads-deg':
      return `${v.toFixed(1)}° ahead`;
    case 'ahead-of-target':
      return `ahead ${pct(v)} of the time`;
    case 'vertical-tracking':
      return `vertical error ${v.toFixed(1)}×`;
    case 'tracking-overshoot':
    case 'tracking-undershoot':
      return `${pct(v)} of times off`;
    case 'slow-turns':
      return `${Math.round(v)} ms per turn`;
    case 'dash-flicks':
      return `${pct(v)} landed`;
    case 'shaky-tracking':
    case 'shaky-clicking':
      return `shaking ${pct(v)} of the time`;
    default:
      return '';
  }
}

function mostCommon(xs: string[]): string {
  const n = new Map<string, number>();
  for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0][0];
}

/** The measured problem, from the recordings where the habit showed up. */
function habitEvidence(group: string, hits: { rec: AdviceRecording; check: Check }[]): string | null {
  if (group.startsWith('miss-')) {
    const kind = group.slice(5) as MissKind;
    const n = hits.reduce((t, h) => t + (h.rec.summary.missKinds[kind] ?? 0), 0);
    const total = hits.reduce((t, h) => t + MISS_KINDS.reduce((u, k) => u + (h.rec.summary.missKinds[k] ?? 0), 0), 0);
    return total ? `${pct(n / total)} of your misses are ${MISS_WORD[kind]} (${n} of ${total})` : null;
  }
  // Groups measured two ways (trails/leads): use the measurement seen most.
  const ids = mostCommon(hits.map((h) => h.check.id));
  const v = median(hits.filter((h) => h.check.id === ids).map((h) => h.check.value));
  switch (ids) {
    case 'lean-left':
    case 'lean-right':
      return `Misses land ${v.toFixed(2)}° ${ids.slice(5)} of the target on average`;
    case 'lean-above':
    case 'lean-below':
      return `Misses land ${v.toFixed(2)}° ${ids.slice(5)} the target on average`;
    case 'slow-reaction':
      return `You start moving ${Math.round(v)} ms after a target appears (median)`;
    case 'trails-ms':
      return `You trail the target by ${Math.round(v)} ms (median)`;
    case 'trails-deg':
      return `You trail the target by ${v.toFixed(1)}° (median)`;
    case 'behind-target':
      return `Behind the target ${pct(v)} of the time (median)`;
    case 'leads-ms':
      return `You run ${Math.round(v)} ms ahead of the target (median)`;
    case 'leads-deg':
      return `You run ${v.toFixed(1)}° ahead of the target (median)`;
    case 'ahead-of-target':
      return `Ahead of the target ${pct(v)} of the time (median)`;
    case 'vertical-tracking':
      return `Vertical error is ${v.toFixed(1)}× your horizontal error (median)`;
    case 'tracking-overshoot':
      return `${pct(v)} of the times you come off the target, you go past it (median)`;
    case 'tracking-undershoot':
      return `${pct(v)} of the times you come off the target, it gets away (median)`;
    case 'slow-turns':
      return `${Math.round(v)} ms to follow a direction change (median)`;
    case 'dash-flicks':
      return `Flicks after a dash land ${pct(v)} of the time (median)`;
    case 'shaky-tracking':
    case 'shaky-clicking':
      return `Shaking ${pct(v)} of the time (median)`;
    default:
      return null;
  }
}

const MISS_WORD: Record<MissKind, string> = {
  overshoot: 'overshoots',
  undershoot: 'undershoots',
  early: 'early clicks',
  late: 'late clicks',
  'off-axis': 'off-axis',
  static: 'still, off target',
};

// ---- Plateaus ----------------------------------------------------------------

interface ScenarioRuns {
  s: BenchmarkScenario;
  tab: Benchmark;
  /** All runs of the scenario, oldest first. */
  all: Run[];
}

function plateaus(list: ScenarioRuns[], since: number, benchmarks: readonly Benchmark[]): Advice[] {
  const found: (Advice & { stuck: number })[] = [];
  for (const { s, tab, all } of list) {
    const recent = all.filter((r) => r.playedAt.getTime() >= since);
    if (recent.length < RECENT_BLOCK) continue;
    const { slopePct } = scenarioTrend(recent);
    if (Math.abs(slopePct) >= FLAT_SLOPE_PCT) continue;
    let best = all[0];
    let lastPb = 0;
    all.forEach((r, i) => {
      if (r.score > best.score) {
        best = r;
        lastPb = i;
      }
    });
    const stuck = all.length - 1 - lastPb;
    if (stuck < PLATEAU_RUNS) continue;
    const name = all[all.length - 1].scenario;
    const harder = harderScenario(s, tab, benchmarks);
    const last = median(recent.slice(-RECENT_BLOCK).map((r) => r.score));
    found.push({
      id: `plateau:${scenarioKey(name)}`,
      kind: 'plateau',
      title: `Stuck on ${name}`,
      text: harder ? `Play ${harder} (harder) for a while, then come back.` : 'Play a harder variant for a while, then come back.',
      evidence: `No PB in ${stuck} runs · best ${fmtScore(best.score)} on ${fmtDate(best.playedAt)} · last ${RECENT_BLOCK} runs median ${fmtScore(last)}`,
      scenario: name,
      why: 'A harder version forces faster, more precise movement, so the easier one feels slower when you come back.',
      recent: recent.slice(-RECENT_BLOCK).map((r) => r.score),
      stuck,
    });
  }
  return found.sort((a, b) => b.stuck - a.stuck).map(({ stuck: _s, ...a }) => a);
}

const LEVELS: [RegExp, number][] = [
  [/\b(easier|easy|novice|beginner|entry)\b/i, 0],
  [/\b(medium|intermediate|normal)\b/i, 1],
  [/\b(hard|harder|advanced|expert)\b/i, 2],
  [/\b(elite|master|insane)\b/i, 3],
];

/** Difficulty of a tab: energy sheets by their first rank's points, others by the tab title. */
function level(t: Benchmark, energy: boolean): number | null {
  if (energy) return t.rankPoints![0]!;
  const title = `${t.title} ${t.tabName ?? ''}`;
  return LEVELS.find(([re]) => re.test(title))?.[1] ?? null;
}

/** The same subcategory's scenario on the next harder tab of the same spreadsheet, if there is one. */
export function harderScenario(s: BenchmarkScenario, b: Benchmark, benchmarks: readonly Benchmark[]): string | null {
  const tabs = benchmarks.filter((t) => t.sheetId === b.sheetId);
  const energy = tabs.every((t) => typeof t.rankPoints?.[0] === 'number');
  const mine = level(b, energy);
  if (mine === null) return null;
  const next = tabs
    .map((t) => ({ t, l: level(t, energy) }))
    .filter((x): x is { t: Benchmark; l: number } => x.l !== null && x.l > mine)
    .sort((x, y) => x.l - y.l)[0]?.t;
  if (!next) return null;
  const same = (x: BenchmarkScenario) => x.subcategory.trim().toLowerCase() === s.subcategory.trim().toLowerCase();
  const mineInSub = b.scenarios.filter(same);
  const theirs = next.scenarios.filter(same);
  if (!theirs.length) return null;
  // Same position within the subcategory when the tabs line up, else the first.
  const i = mineInSub.findIndex((x) => x.name === s.name);
  return (theirs[i] ?? theirs[0]).name;
}

// ---- Speed vs accuracy -----------------------------------------------------------

function speedAccuracy(list: ScenarioRuns[], since: number): Advice[] {
  const out: Advice[] = [];
  for (const { s, all } of list) {
    if (aimType(s.category, s.subcategory) !== 'Clicking') continue;
    const recent = all.filter((r) => r.playedAt.getTime() >= since);
    if (recent.length < 2 * RECENT_BLOCK) continue;
    if (scenarioTrend(recent).slopePct >= FLAT_SLOPE_PCT) continue; // improving: leave it be
    const last = recent.slice(-RECENT_BLOCK);
    const before = recent.slice(-2 * RECENT_BLOCK, -RECENT_BLOCK);
    const accNow = median(last.map((r) => r.accuracy));
    const accBefore = median(before.map((r) => r.accuracy));
    const scoreNow = median(last.map((r) => r.score));
    const scoreBefore = median(before.map((r) => r.score));
    const name = all[all.length - 1].scenario;
    if (accBefore - accNow >= ACCURACY_DROP && scoreBefore > 0 && Math.abs(scoreNow / scoreBefore - 1) <= SCORE_FLAT) {
      out.push({
        id: `speed:${scenarioKey(name)}`,
        kind: 'speed',
        title: `Slow down on ${name}`,
        text: 'Rebuild accuracy first.',
        evidence: `Accuracy ${pct(accBefore)} → ${pct(accNow)} (median, last ${RECENT_BLOCK} runs vs the ${RECENT_BLOCK} before) · score ${fmtScore(scoreBefore)} → ${fmtScore(scoreNow)}`,
        scenario: name,
        why: 'Missed shots cost more than the time saved by rushing.',
        recent: last.map((r) => r.score),
      });
      continue;
    }
    const best = Math.max(...all.map((r) => r.score));
    const sincePb = all.length - 1 - all.findIndex((r) => r.score === best);
    if (accNow >= HIGH_ACCURACY && sincePb >= PLATEAU_RUNS)
      out.push({
        id: `speed:${scenarioKey(name)}`,
        kind: 'speed',
        title: `Push your speed on ${name}`,
        text: 'A few more misses are fine.',
        evidence: `Accuracy ${pct(accNow)} (median, last ${RECENT_BLOCK} runs) · no PB in ${sincePb} runs`,
        scenario: name,
        why: 'With accuracy this high, time per kill is what’s holding your score.',
        recent: last.map((r) => r.score),
      });
  }
  return out;
}
