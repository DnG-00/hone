// Optional AI coach: summarises the player's data and asks Claude for advice.
// Runs entirely in the browser with the user's own Anthropic API key.
import type Anthropic from '@anthropic-ai/sdk';
import { sheetName, type Benchmark } from './benchmark';
import { categoryLookup } from './categories';
import { scenarioTrend, settingsChanges, settingsPeriods, warmup, TREND_LABEL } from './insights';
import { bestScores, mostPlayedBenchmark, rateBenchmark, valueRank, type CurrentRank } from './rating';
import { generateRoutine, routineText } from './routine';
import { groupSessions, summarizeScenarios } from './stats';
import type { Run } from './types';

export const COACH_MODEL = 'claude-opus-5-5';

export const COACH_SYSTEM = `You are an aim-training coach for KovaaK's FPS Aim Trainer, built into Hone, a stats tracker.
The player's data is summarised below the line. Use it to give specific, practical advice:
- Refer to their actual scenarios, scores, trends and weak areas. Don't invent numbers that aren't in the data.
- Prefer concrete actions (which scenarios, how many runs, what to focus on mentally or mechanically) over generic tips.
- Scores are only comparable within a scenario; accuracy and rank progress are comparable across scenarios.
- If aim recordings are included, they describe how the player misses (overshoot, undershoot, early/late clicks, tracking lag); use them to explain mechanical causes.
- If the data can't answer a question, say what's missing (for example "import a benchmark" or "play more runs of X").
- Keep answers focused and skimmable: short paragraphs or bullet lists, a few hundred words at most unless asked for more.`;

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const day = (d: Date) => d.toISOString().slice(0, 10);

/** A compact, plain-text summary of everything Hone knows about the player. */
export function buildCoachContext(
  runs: Run[],
  benchmarks: Benchmark[],
  now = new Date(),
  /** Current rank from the sheet's formulas for the most-played benchmark, if evaluated. */
  rankOverride?: CurrentRank,
): string {
  if (!runs.length) return 'The player has not imported any runs yet.';
  const summaries = summarizeScenarios(runs);
  const sessions = groupSessions(runs);
  const times = runs.map((r) => r.playedAt.getTime());
  const lookup = categoryLookup(benchmarks);
  const lines: string[] = [];

  lines.push(`Data as of ${day(now)}.`);
  lines.push(
    `Totals: ${runs.length} runs across ${summaries.length} scenarios and ${sessions.length} sessions, from ${day(new Date(Math.min(...times)))} to ${day(new Date(Math.max(...times)))}.`,
  );

  // Settings
  const periods = settingsPeriods(runs);
  lines.push('', `Current settings: ${periods[periods.length - 1].label}.`);
  for (const c of settingsChanges(periods)) {
    lines.push(
      `Settings change on ${day(c.at)}: ${c.from} -> ${c.to}; ` +
        (c.effect === null ? 'no scenario played on both sides.' : `median score change vs trend ${pct(c.effect)} over ${c.scenarios.length} scenarios.`),
    );
  }

  // Warm-up
  const w = warmup(runs, sessions);
  if (w.runs !== null) {
    lines.push(
      `Warm-up: reaches normal level after ${w.runs} run(s) of a session` +
        (w.firstRunDelta !== null ? `; first run averages ${pct(w.firstRunDelta)} vs settled.` : '.'),
    );
  }

  // Scenarios
  lines.push('', 'Scenarios (most played first): name | plays | PB | last-10 avg | avg accuracy | trend | category');
  const byPlays = [...summaries].sort((a, b) => b.plays - a.plays).slice(0, 30);
  const runsOf = new Map<string, Run[]>();
  for (const r of runs) runsOf.set(r.scenario, [...(runsOf.get(r.scenario) ?? []), r]);
  for (const s of byPlays) {
    const t = scenarioTrend(runsOf.get(s.scenario)!);
    const trend =
      t.status === 'new'
        ? TREND_LABEL.new
        : `${TREND_LABEL[t.status]} (${t.slopePct >= 0 ? '+' : ''}${t.slopePct.toFixed(1)}%/10 runs, ${t.runsSincePb} runs since PB)`;
    const cat = lookup(s.scenario);
    lines.push(
      `- ${s.scenario} | ${s.plays} | ${fmt(s.best.score)} | ${fmt(Math.round(s.recentAvg))} | ${pct(s.avgAccuracy)} | ${trend} | ${cat ? `${cat.category} > ${cat.subcategory}` : 'uncategorised'}`,
    );
  }
  if (summaries.length > byPlays.length) lines.push(`(${summaries.length - byPlays.length} less-played scenarios omitted)`);

  // Benchmark
  const bests = bestScores(runs);
  const b = mostPlayedBenchmark(benchmarks, bests);
  if (b) {
    const rating = rateBenchmark(b, bests);
    const energy = rating.method === 'energy';
    const rankName = (v: number) => {
      const { rank, progress } = valueRank(v, b.ranks.length);
      return rank < 0 ? (v > 0 ? 'unranked' : 'not played') : `${b.ranks[rank]} +${Math.round(progress * 100)}%`;
    };
    const withEnergy = (v: number, e?: number) => (energy && e !== undefined ? `${rankName(v)} (${Math.floor(e)} energy)` : rankName(v));
    const cur = rankOverride ?? rating.current;
    lines.push('', `Benchmark: ${sheetName(b)} - ${b.title}. Ranks low to high: ${b.ranks.join(', ')}.`);
    lines.push(
      energy
        ? `Rank method: energy (rank energy ${b.rankPoints!.map((p, i) => `${b.ranks[i]} ${p}`).join(', ')}); best score per subcategory; overall = harmonic mean of subcategory energy; Strafe doesn't count.`
        : 'Rank method: a subcategory is the best rank reached in it; the current rank is the lowest rank across subcategories.',
    );
    lines.push(
      `Current rank: ${cur.rank >= 0 ? b.ranks[cur.rank] : 'unranked'}` +
        (energy ? `, overall energy ${Math.floor(cur.energy ?? 0)}` : '') +
        (cur.missing.length ? `; needs a score in: ${cur.missing.join(', ')}` : '') +
        (cur.complete ? ' (Complete)' : '') +
        (cur.source === 'sheet' ? ' [calculated with the sheet’s own formulas]' : '') +
        `. ${rating.played}/${rating.total} benchmark scenarios played.`,
    );
    for (const c of rating.categories) {
      lines.push(
        `- ${c.category}: ${withEnergy(c.value, c.energy)} (${c.subcategories
          .map((s) => `${s.subcategory || '-'} ${s.played ? withEnergy(s.value, s.energy) : 'not played'}${s.counted ? '' : ' [not counted]'}`)
          .join(', ')})`,
      );
    }
    if (benchmarks.length > 1) lines.push(`(${benchmarks.length - 1} other benchmark tabs imported.)`);
  } else {
    lines.push('', 'No benchmark imported, so there are no skill ratings.');
  }

  // Routine
  lines.push('', 'Hone’s suggested 30-minute routine:', routineText(generateRoutine(runs, { minutes: 30, benchmark: b, now })));
  return lines.join('\n');
}

/** The coach context with the most-played benchmark's rank from the sheet's own formulas. */
export async function buildCoachContextWithSheetRank(runs: Run[], benchmarks: Benchmark[]): Promise<string> {
  const b = mostPlayedBenchmark(benchmarks, bestScores(runs));
  let text = buildCoachContext(runs, benchmarks);
  if (b) {
    const { sheetCurrentRank } = await import('./sheetRank');
    text = buildCoachContext(runs, benchmarks, new Date(), await sheetCurrentRank(b, bestScores(runs)));
  }
  // Aim recordings (desktop app), if any.
  const [{ db }, { aimCoachText }] = await Promise.all([import('./db'), import('./aim/coachText')]);
  return text + aimCoachText(await db.aimRecordings.toArray());
}

export type CoachMessage = Anthropic.Beta.BetaMessageParam;

export interface CoachReply {
  /** Full assistant content to append to the history (keeps thinking blocks intact). */
  content: Anthropic.Beta.BetaContentBlock[];
  text: string;
  refused: boolean;
}

/**
 * Stream one coaching reply. `history` must end with the user's message.
 * The system prompt (instructions + stats) is cached, so follow-ups in the
 * same conversation reuse it.
 */
export async function streamCoachReply(opts: {
  apiKey: string;
  context: string;
  history: CoachMessage[];
  onText: (textSoFar: string) => void;
  signal?: AbortSignal;
}): Promise<CoachReply> {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  // The key is the user's own and stays in their browser; requests go
  // straight to api.anthropic.com.
  const client = new Anthropic({ apiKey: opts.apiKey, dangerouslyAllowBrowser: true });

  const stream = client.beta.messages.stream(
    {
      model: COACH_MODEL,
      max_tokens: 64000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      // If a safety classifier declines, the API retries on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: [
        { type: 'text', text: COACH_SYSTEM },
        { type: 'text', text: `---\n${opts.context}`, cache_control: { type: 'ephemeral' } },
      ],
      messages: opts.history,
    },
    { signal: opts.signal },
  );

  let text = '';
  for await (const event of stream) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      text += event.delta.text;
      opts.onText(text);
    }
  }
  const message = await stream.finalMessage();
  const finalText = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  return { content: message.content, text: finalText || text, refused: message.stop_reason === 'refusal' };
}

/** A readable message for errors from the API client. */
export async function describeCoachError(e: unknown): Promise<string> {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  if (e instanceof Anthropic.APIUserAbortError) return 'Stopped.';
  if (e instanceof Anthropic.AuthenticationError) return 'The API key was rejected. Check it in your Anthropic Console.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'This API key is not allowed to use the coach model.';
  if (e instanceof Anthropic.RateLimitError) return 'Rate limited by the API. Wait a moment and try again.';
  if (e instanceof Anthropic.APIConnectionError) return 'Could not reach the Anthropic API. Check your connection.';
  if (e instanceof Anthropic.APIError) return `API error ${e.status ?? ''}: ${e.message}`;
  return e instanceof Error ? e.message : String(e);
}
