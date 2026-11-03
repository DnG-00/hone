// Training routine generator: warm-up, focus on weak areas, then a PB attempt.
import { rankStatus, scenarioKey, type Benchmark } from './benchmark';
import { scenarioTrend, warmup } from './insights';
import { rateBenchmark, bestScores } from './rating';
import { groupBy } from './stats';
import type { Run } from './types';

export interface RoutineItem {
  scenario: string;
  runs: number;
  /** Short note, e.g. "+45 to Jade" or "not played yet". */
  note?: string;
}

export interface RoutineBlock {
  kind: 'warmup' | 'focus' | 'push';
  title: string;
  reason: string;
  items: RoutineItem[];
}

export interface Routine {
  blocks: RoutineBlock[];
  totalRuns: number;
  /** Estimated minutes (a challenge plus loading/results). */
  minutes: number;
}

/** A 60 s challenge plus loading and the results screen. */
export const MINUTES_PER_RUN = 1.25;

const RECENT_DAYS = 30;

/** Scenarios ordered by plays in the last month (falling back to all time). */
function familiar(runs: Run[], now: Date): string[] {
  const since = now.getTime() - RECENT_DAYS * 86_400_000;
  const recent = runs.filter((r) => r.playedAt.getTime() >= since);
  const pool = recent.length >= 10 ? recent : runs;
  return [...groupBy(pool, (r) => r.scenario)].sort((a, b) => b[1].length - a[1].length).map(([name]) => name);
}

/** Split `total` runs over `n` items, giving earlier (weaker) items more. */
function split(total: number, n: number): number[] {
  const weights = Array.from({ length: n }, (_, i) => n - i + 1);
  const sum = weights.reduce((a, b) => a + b, 0);
  const out = weights.map((w) => Math.max(2, Math.floor((total * w) / sum)));
  let left = total - out.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i = (i + 1) % n, left--) out[i]++;
  while (left < 0) {
    const i = out.indexOf(Math.max(...out));
    out[i]--;
    left++;
  }
  return out;
}

export function generateRoutine(
  runs: Run[],
  opts: { minutes: number; benchmark?: Benchmark; now?: Date },
): Routine {
  const now = opts.now ?? new Date();
  const budget = Math.max(6, Math.round(opts.minutes / MINUTES_PER_RUN));
  const blocks: RoutineBlock[] = [];
  const fam = familiar(runs, now);
  const warmPicks = new Set<string>();

  // 1. Warm-up on familiar scenarios.
  const w = warmup(runs);
  const warmRuns = Math.min(4, Math.max(2, w.runs ?? 2));
  if (fam.length) {
    const picks = fam.slice(0, warmRuns >= 3 ? 2 : 1);
    picks.forEach((p) => warmPicks.add(p));
    blocks.push({
      kind: 'warmup',
      title: 'Warm-up',
      reason:
        w.runs === null
          ? 'Ease in with scenarios you play often.'
          : w.runs === 0
            ? 'You play at your normal level from the first run, but a short warm-up on familiar scenarios still helps.'
            : `You usually need ${w.runs} run${w.runs === 1 ? '' : 's'} to reach your normal level. Use scenarios you know well.`,
      items: split(warmRuns, picks.length).map((n, i) => ({ scenario: picks[i], runs: n })),
    });
  }

  let left = budget - warmRuns;
  const pushRuns = budget >= 20 ? 3 : 0;
  left -= pushRuns;

  // 2. Focus: weakest benchmark subcategories, or plateaued/neglected scenarios.
  const focus: RoutineItem[] = [];
  let focusReason = '';
  let push: RoutineItem | null = null;

  if (opts.benchmark) {
    const b = opts.benchmark;
    const bests = bestScores(runs);
    const rating = rateBenchmark(b, bests);
    // Weakest by the benchmark's own method; only subcategories that count toward rank.
    const weakest = rating.subcategories
      .filter((x) => x.counted)
      .sort((x, y) => x.value - y.value)
      .slice(0, 3);
    for (const sub of weakest) {
      const options = b.scenarios.filter((s) => s.category === sub.category && s.subcategory === sub.subcategory);
      // Played scenario closest (relatively) to its next rank, else an unplayed one.
      const played = options
        .map((s) => {
          const pb = bests.get(scenarioKey(s.name));
          if (pb === undefined) return null;
          const st = rankStatus(pb, s.thresholds);
          return st.toNext === null ? null : { s, st, gap: st.toNext / Math.max(1, pb) };
        })
        .filter((x) => x !== null)
        .sort((x, y) => x.gap - y.gap);
      const label = `${sub.category}${sub.subcategory ? ` › ${sub.subcategory}` : ''}`;
      if (played[0]) {
        const next = played[0].s.thresholds.findIndex((t, i) => i > played[0].st.rank && t !== null);
        focus.push({ scenario: played[0].s.name, runs: 0, note: `${label} · +${Math.ceil(played[0].st.toNext!)} to ${b.ranks[next]}` });
      } else if (options[0]) {
        focus.push({ scenario: options[0].name, runs: 0, note: `${label} · not played yet` });
      }
    }
    focusReason = `Your weakest areas on ${b.title}. Each pick is the scenario closest to its next rank, or one you haven't tried.`;

    // PB attempt: the played scenario (anywhere in the benchmark) closest to ranking up.
    const closest = b.scenarios
      .map((s) => {
        const pb = bests.get(scenarioKey(s.name));
        if (pb === undefined) return null;
        const st = rankStatus(pb, s.thresholds);
        return st.toNext === null ? null : { s, st, gap: st.toNext / Math.max(1, pb) };
      })
      .filter((x) => x !== null)
      .sort((x, y) => x.gap - y.gap)[0];
    if (pushRuns && closest) {
      const next = closest.s.thresholds.findIndex((t, i) => i > closest.st.rank && t !== null);
      push = { scenario: closest.s.name, runs: pushRuns, note: `+${Math.ceil(closest.st.toNext!)} to ${b.ranks[next]}` };
    }
  }

  if (!focus.length) {
    // No benchmark: break plateaus first, then revisit scenarios not played lately.
    const byScenario = [...groupBy(runs, (r) => r.scenario)];
    const plateaued = byScenario
      .filter(([, list]) => ['plateau', 'declining'].includes(scenarioTrend(list).status))
      .map(([name, list]) => ({ name, note: scenarioTrend(list).status === 'plateau' ? 'plateaued' : 'declining' }));
    const lastPlayed = (list: Run[]) => Math.max(...list.map((r) => r.playedAt.getTime()));
    const neglected = byScenario
      .filter(([name]) => !plateaued.some((p) => p.name === name) && !warmPicks.has(name))
      .sort((a, b) => lastPlayed(a[1]) - lastPlayed(b[1]))
      .map(([name, list]) => ({ name, note: `last played ${Math.round((now.getTime() - lastPlayed(list)) / 86_400_000)} days ago` }));
    for (const p of [...plateaued, ...neglected].slice(0, 3)) focus.push({ scenario: p.name, runs: 0, note: p.note });
    focusReason = 'Scenarios that have plateaued or declined, then ones you haven’t played in a while. Import a benchmark for focus based on your weakest skills.';
  }

  if (focus.length) {
    split(left, focus.length).forEach((n, i) => (focus[i].runs = n));
    blocks.push({ kind: 'focus', title: 'Focus', reason: focusReason, items: focus });
  }
  if (push) {
    blocks.push({ kind: 'push', title: 'PB attempt', reason: 'Finish on the scenario you are closest to ranking up on.', items: [push] });
  } else if (pushRuns && focus.length) {
    // No push target: give the runs back to the weakest focus item.
    focus[0].runs += pushRuns;
  }

  const totalRuns = blocks.flatMap((b) => b.items).reduce((a, i) => a + i.runs, 0);
  return { blocks, totalRuns, minutes: Math.round(totalRuns * MINUTES_PER_RUN) };
}

/** Plain-text version for copying into notes or Discord. */
export function routineText(r: Routine): string {
  const lines = [`Hone routine · ${r.totalRuns} runs · ~${r.minutes} min`];
  for (const b of r.blocks) {
    lines.push('', `${b.title}:`);
    for (const i of b.items) lines.push(`  ${i.runs}× ${i.scenario}${i.note ? `  (${i.note})` : ''}`);
  }
  return lines.join('\n');
}
