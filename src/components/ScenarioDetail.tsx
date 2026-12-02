import { useMemo, useState } from 'react';
import { fmtDate, fmtDateTime, fmtPct, fmtScore } from '../lib/format';
import { ScenarioAimCard } from './aim/ScenarioAimCard';
import { href } from '../lib/router';
import { scenarioTrend, settingsKey } from '../lib/insights';
import { mean, personalBestIds, rollingAverage, sortByTime } from '../lib/stats';
import type { Run } from '../lib/types';
import { Tile } from './ScenarioList';
import { ScoreChart, type ChartPoint } from './ScoreChart';
import { SpeedAccuracy } from './SpeedAccuracy';
import { TrendBadge } from './TrendBadge';

const WINDOWS = [5, 10, 20] as const;

function series(runs: Run[], pick: (r: Run) => number, window: number): ChartPoint[] {
  const values = runs.map(pick);
  const avg = rollingAverage(values, window);
  let best = -Infinity;
  return runs.map((r, i) => {
    best = Math.max(best, values[i]);
    return { n: i + 1, date: r.playedAt, value: values[i], avg: avg[i], best };
  });
}

export function ScenarioDetail({ name, runs }: { name: string; runs: Run[] }) {
  const [window, setWindow] = useState<number>(10);
  const sorted = useMemo(() => sortByTime(runs.filter((r) => r.scenario === name)), [runs, name]);
  const pbIds = useMemo(() => personalBestIds(sorted), [sorted]);
  const scoreData = useMemo(() => series(sorted, (r) => r.score, window), [sorted, window]);
  const accData = useMemo(() => series(sorted, (r) => r.accuracy, window), [sorted, window]);
  const trend = useMemo(() => scenarioTrend(sorted), [sorted]);
  // Mark runs where sensitivity/FOV changed from the previous run.
  const markers = useMemo(
    () =>
      sorted.flatMap((r, i) =>
        i > 0 && settingsKey(r) !== settingsKey(sorted[i - 1]) ? [{ n: i + 1, label: settingsKey(r).split(' · ')[0] }] : [],
      ),
    [sorted],
  );

  if (!sorted.length) {
    return (
      <p className="text-ink-2">
        No runs for “{name}”. <a href={href({ page: 'scenarios' })} className="text-accent">Back to scenarios</a>
      </p>
    );
  }

  const best = sorted.reduce((a, b) => (b.score > a.score ? b : a));
  const recent = sorted.slice(-10);
  const versions = new Set(sorted.map((r) => r.scenarioHash)).size;

  return (
    <section className="space-y-4">
      <div>
        <a href={href({ page: 'scenarios' })} className="text-sm text-ink-3 hover:text-ink">
          ← Scenarios
        </a>
        <h2 className="mt-1 text-2xl font-semibold">{name}</h2>
        <p className="mt-1 text-sm">
          <TrendBadge trend={trend} />
        </p>
        {markers.length > 0 && (
          <p className="mt-1 text-xs text-ink-3">Dashed lines on the score chart mark sensitivity/FOV changes.</p>
        )}
        {versions > 1 && (
          <p className="mt-1 text-xs text-ink-3">
            {versions} scenario versions (hashes) found. Scores may not be comparable across versions.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="Personal best" value={fmtScore(best.score)} sub={fmtDate(best.playedAt)} />
        <Tile label="Last 10 avg" value={fmtScore(Math.round(mean(recent.map((r) => r.score))))} />
        <Tile label="Avg accuracy" value={fmtPct(mean(sorted.map((r) => r.accuracy)))} />
        <Tile label="Plays" value={sorted.length.toLocaleString()} />
      </div>

      <div className="flex items-center justify-end gap-2 text-sm">
        <span className="text-ink-3">Rolling average</span>
        <div className="flex rounded-md border border-line bg-surface p-0.5">
          {WINDOWS.map((w) => (
            <button
              key={w}
              onClick={() => setWindow(w)}
              className={`rounded px-2 py-0.5 ${w === window ? 'bg-surface-2 font-medium text-ink' : 'text-ink-3 hover:text-ink'}`}
            >
              {w}
            </button>
          ))}
        </div>
      </div>

      <ChartCard title="Score">
        <ScoreChart
          data={scoreData}
          format={fmtScore}
          valueLabel="Score"
          markers={markers}
          avgLabel={`${window}-run avg`}
          bestLabel="Best so far"
        />
      </ChartCard>
      <ChartCard title="Accuracy">
        <ScoreChart
          data={accData}
          format={(v) => `${Math.round(v * 100)}%`}
          valueLabel="Accuracy"
          avgLabel={`${window}-run avg`}
          bestLabel="Best so far"
        />
      </ChartCard>

      <SpeedAccuracy runs={sorted} />
      <ScenarioAimCard scenario={name} />

      <RunTable runs={[...sorted].reverse()} pbIds={pbIds} />
    </section>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <h3 className="text-sm font-medium text-ink-2">{title}</h3>
      {children}
    </div>
  );
}

export function RunTable({ runs, pbIds, showScenario = false }: { runs: Run[]; pbIds: Set<string>; showScenario?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full text-sm">
        <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-3">
          <tr>
            <th className="px-3 py-2 font-medium">{showScenario ? 'Scenario' : 'Played'}</th>
            <th className="px-3 py-2 text-right font-medium">Score</th>
            <th className="px-3 py-2 text-right font-medium">Accuracy</th>
            <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Avg TTK</th>
            <th className="hidden px-3 py-2 text-right font-medium md:table-cell">Sens</th>
            <th className="hidden px-3 py-2 text-right font-medium md:table-cell">FOV</th>
            <th className="hidden px-3 py-2 text-right font-medium lg:table-cell">FPS</th>
          </tr>
        </thead>
        <tbody className="num">
          {runs.map((r) => (
            <tr key={r.id} className="border-b border-line last:border-0">
              <td className={`px-3 py-2 ${showScenario ? '' : 'whitespace-nowrap'}`}>
                {showScenario ? (
                  <a href={href({ page: 'scenario', name: r.scenario })} className="hover:text-accent">
                    {r.scenario}
                  </a>
                ) : (
                  fmtDateTime(r.playedAt)
                )}
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right font-semibold">
                {pbIds.has(r.id) && (
                  <span className="mr-2 rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-good">
                    PB
                  </span>
                )}
                {fmtScore(r.score)}
              </td>
              <td className="px-3 py-2 text-right text-ink-2">{fmtPct(r.accuracy)}</td>
              <td className="hidden px-3 py-2 text-right text-ink-2 sm:table-cell">
                {r.avgTtk === null ? '—' : `${r.avgTtk.toFixed(3)}s`}
              </td>
              <td className="hidden px-3 py-2 text-right text-ink-2 md:table-cell">
                {r.sensCm360 !== null ? `${r.sensCm360} cm` : `${r.horizSens} ${r.sensScale}`}
              </td>
              <td className="hidden px-3 py-2 text-right text-ink-2 md:table-cell">
                {r.fov} {r.fovScale && <span className="text-ink-3">{r.fovScale}</span>}
              </td>
              <td className="hidden px-3 py-2 text-right text-ink-2 lg:table-cell">{Math.round(r.avgFps)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
