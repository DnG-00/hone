import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { sheetName, tabNames } from '../lib/benchmark';
import { db } from '../lib/db';
import { bestScores, mostPlayedBenchmark } from '../lib/rating';
import { href } from '../lib/router';
import { generateRoutine, routineText, type RoutineBlock } from '../lib/routine';
import { groupBy } from '../lib/stats';
import type { Run } from '../lib/types';
import { secondary } from './ImportBar';

const LENGTHS = [15, 30, 45, 60] as const;
const NONE = 'none';

/** Training routine generator (warm-up, focus on weak areas, PB attempt). */
export function Train({ runs }: { runs: Run[] }) {
  const benchmarks = useLiveQuery(() => db.benchmarks.toArray(), []);
  const bests = useMemo(() => bestScores(runs), [runs]);
  const [minutes, setMinutes] = useState<number>(30);
  const [choice, setChoice] = useState<string>();
  const [copied, setCopied] = useState(false);

  const played = useMemo(() => new Set(runs.map((r) => r.scenario.toLowerCase())), [runs]);
  const benchmarkId = choice ?? (benchmarks && mostPlayedBenchmark(benchmarks, bests)?.id) ?? NONE;
  const benchmark = benchmarks?.find((b) => b.id === benchmarkId);
  const routine = useMemo(() => generateRoutine(runs, { minutes, benchmark }), [runs, minutes, benchmark]);
  if (!benchmarks) return null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(routineText(routine));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  }

  // Running step numbers across blocks.
  const starts = routine.blocks.map((_, i) => routine.blocks.slice(0, i).reduce((a, b) => a + b.items.length, 0));
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div>
          <h2 className="text-2xl font-semibold">Training routine</h2>
          <p className="text-sm text-ink-3">
            {routine.totalRuns} runs · about {routine.minutes} minutes
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="flex rounded-md border border-line bg-surface p-0.5 text-sm" role="group" aria-label="Session length">
            {LENGTHS.map((m) => (
              <button
                key={m}
                onClick={() => setMinutes(m)}
                aria-pressed={minutes === m}
                className={`rounded px-2.5 py-1 ${minutes === m ? 'bg-surface-2 font-medium text-ink' : 'text-ink-3 hover:text-ink'}`}
              >
                {m} min
              </button>
            ))}
          </div>
          <select
            className="rounded-md border border-line bg-surface px-2 py-1.5 text-sm"
            aria-label="Focus benchmark"
            value={benchmarkId}
            onChange={(e) => setChoice(e.target.value)}
          >
            <option value={NONE}>No benchmark (trends only)</option>
            {[...groupBy(benchmarks, (b) => b.sheetId)].map(([id, tabs]) => {
              const names = tabNames(tabs);
              return (
                <optgroup key={id} label={sheetName(tabs[0])}>
                  {tabs.map((t) => (
                    <option key={t.id} value={t.id}>
                      {sheetName(t)} – {names.get(t.id)}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
          <button className={secondary} onClick={copy}>
            {copied ? 'Copied' : 'Copy as text'}
          </button>
        </div>
      </div>

      {!benchmarks.length && (
        <p className="rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink-2">
          <a href={href({ page: 'benchmarks' })} className="text-accent">
            Import a benchmark
          </a>{' '}
          to focus the routine on your weakest skills instead of just plateaus and neglected scenarios.
        </p>
      )}

      <ol className="space-y-3">
        {routine.blocks.map((b, i) => (
          <BlockCard key={b.kind} block={b} played={played} startStep={starts[i]} />
        ))}
      </ol>

      <p className="text-xs text-ink-3">
        Each run is estimated at 1¼ minutes (a 60-second challenge plus loading and results). The routine updates as you
        play: re-open this page after a session for a fresh one.
      </p>
    </section>
  );
}

const KIND_STYLE: Record<RoutineBlock['kind'], string> = {
  warmup: 'border-l-ink-3',
  focus: 'border-l-accent',
  push: 'border-l-good',
};

function BlockCard({ block, played, startStep }: { block: RoutineBlock; played: Set<string>; startStep: number }) {
  return (
    <li className={`rounded-lg border border-l-4 border-line bg-surface p-4 ${KIND_STYLE[block.kind]}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">{block.title}</h3>
        <span className="num text-sm text-ink-3">{block.items.reduce((a, i) => a + i.runs, 0)} runs</span>
      </div>
      <p className="mt-0.5 text-sm text-ink-3">{block.reason}</p>
      <ul className="mt-3 space-y-2">
        {block.items.map((item, i) => (
          <li key={item.scenario} className="flex items-baseline gap-3">
            <span className="num w-5 shrink-0 text-right text-xs text-ink-3">{startStep + i + 1}.</span>
            <span className="num w-8 shrink-0 font-semibold">{item.runs}×</span>
            <span className="min-w-0">
              {played.has(item.scenario.toLowerCase()) ? (
                <a href={href({ page: 'scenario', name: item.scenario })} className="hover:text-accent">
                  {item.scenario}
                </a>
              ) : (
                <span>{item.scenario}</span>
              )}
              {item.note && <span className="ml-2 text-xs text-ink-3">{item.note}</span>}
            </span>
          </li>
        ))}
      </ul>
    </li>
  );
}

