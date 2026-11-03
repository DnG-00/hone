import { useMemo, useState } from 'react';
import { fmtPct, fmtRelative, fmtScore } from '../lib/format';
import { href } from '../lib/router';
import { summarizeScenarios, type ScenarioSummary } from '../lib/stats';
import type { Run } from '../lib/types';

type SortKey = 'recent' | 'plays' | 'name' | 'accuracy';

const sorters: Record<SortKey, (a: ScenarioSummary, b: ScenarioSummary) => number> = {
  recent: (a, b) => b.last.playedAt.getTime() - a.last.playedAt.getTime(),
  plays: (a, b) => b.plays - a.plays,
  name: (a, b) => a.scenario.localeCompare(b.scenario),
  accuracy: (a, b) => b.avgAccuracy - a.avgAccuracy,
};

export function ScenarioList({ runs }: { runs: Run[] }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('recent');
  const all = useMemo(() => summarizeScenarios(runs), [runs]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((s) => s.scenario.toLowerCase().includes(q)).sort(sorters[sort]);
  }, [all, query, sort]);

  return (
    <section>
      <div className="mb-4 grid grid-cols-3 gap-3">
        <Tile label="Runs" value={runs.length.toLocaleString()} />
        <Tile label="Scenarios" value={all.length.toLocaleString()} />
        <Tile label="Avg accuracy" value={fmtPct(runs.reduce((a, r) => a + r.accuracy, 0) / runs.length)} />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          type="search"
          placeholder="Search scenarios"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="min-w-0 flex-1 rounded-md border border-line bg-surface px-3 py-1.5 text-sm outline-none focus:border-accent"
        />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as SortKey)}
          className="rounded-md border border-line bg-surface px-2 py-1.5 text-sm"
          aria-label="Sort by"
        >
          <option value="recent">Last played</option>
          <option value="plays">Most played</option>
          <option value="accuracy">Accuracy</option>
          <option value="name">Name</option>
        </select>
      </div>

      <div className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-3">
            <tr>
              <th className="px-3 py-2 font-medium">Scenario</th>
              <th className="px-3 py-2 text-right font-medium">PB</th>
              <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Last 10 avg</th>
              <th className="hidden px-3 py-2 text-right font-medium md:table-cell">Accuracy</th>
              <th className="px-3 py-2 text-right font-medium">Plays</th>
              <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Last played</th>
            </tr>
          </thead>
          <tbody className="num">
            {shown.map((s) => (
              <tr key={s.scenario} className="border-b border-line last:border-0 hover:bg-surface-2">
                <td className="px-3 py-2">
                  <a href={href({ page: 'scenario', name: s.scenario })} className="font-medium hover:text-accent">
                    {s.scenario}
                  </a>
                </td>
                <td className="px-3 py-2 text-right font-semibold">{fmtScore(s.best.score)}</td>
                <td className="hidden px-3 py-2 text-right text-ink-2 sm:table-cell">{fmtScore(Math.round(s.recentAvg))}</td>
                <td className="hidden px-3 py-2 text-right text-ink-2 md:table-cell">{fmtPct(s.avgAccuracy)}</td>
                <td className="px-3 py-2 text-right text-ink-2">{s.plays}</td>
                <td className="hidden px-3 py-2 text-right text-ink-3 sm:table-cell">{fmtRelative(s.last.playedAt)}</td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-ink-3">
                  No scenarios match “{query}”.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-4 py-3">
      <div className="text-xs uppercase tracking-wide text-ink-3">{label}</div>
      <div className="num mt-1 text-xl font-semibold">{value}</div>
      {sub && <div className="num text-xs text-ink-3">{sub}</div>}
    </div>
  );
}
