import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import type { Benchmark } from '../lib/benchmark';
import { categoryLookup, categoryOrder, type ScenarioCategory } from '../lib/categories';
import { db } from '../lib/db';
import { fmtPct, fmtRelative, fmtScore } from '../lib/format';
import { href } from '../lib/router';
import { scenarioTrend, type Trend } from '../lib/insights';
import { groupBy, summarizeScenarios, type ScenarioSummary } from '../lib/stats';
import type { Run } from '../lib/types';
import { TrendBadge } from './TrendBadge';

type SortKey = 'recent' | 'plays' | 'name' | 'accuracy';
type GroupKey = 'none' | 'category';

const sorters: Record<SortKey, (a: ScenarioSummary, b: ScenarioSummary) => number> = {
  recent: (a, b) => b.last.playedAt.getTime() - a.last.playedAt.getTime(),
  plays: (a, b) => b.plays - a.plays,
  name: (a, b) => a.scenario.localeCompare(b.scenario),
  accuracy: (a, b) => b.avgAccuracy - a.avgAccuracy,
};

const UNCATEGORISED = 'Uncategorised';
const NO_BENCHMARKS: Benchmark[] = [];
const GROUP_PREF = 'hone.scenarioGroup';

function loadGroupPref(): GroupKey {
  try {
    return localStorage.getItem(GROUP_PREF) === 'category' ? 'category' : 'none';
  } catch {
    return 'none';
  }
}

interface Item {
  summary: ScenarioSummary;
  category: ScenarioCategory | null;
  trend: Trend;
}

export function ScenarioList({ runs }: { runs: Run[] }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('recent');
  const [group, setGroup] = useState<GroupKey>(loadGroupPref);
  const benchmarks = useLiveQuery(() => db.benchmarks.toArray(), []) ?? NO_BENCHMARKS;

  const all = useMemo(() => summarizeScenarios(runs), [runs]);
  const trends = useMemo(
    () => new Map([...groupBy(runs, (r) => r.scenario)].map(([name, list]) => [name, scenarioTrend(list)])),
    [runs],
  );
  const lookup = useMemo(() => categoryLookup(benchmarks), [benchmarks]);
  const order = useMemo(() => categoryOrder(benchmarks), [benchmarks]);

  const shown: Item[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all
      .filter((s) => s.scenario.toLowerCase().includes(q))
      .sort(sorters[sort])
      .map((summary) => ({ summary, category: lookup(summary.scenario), trend: trends.get(summary.scenario)! }));
  }, [all, query, sort, lookup, trends]);

  const groups = useMemo(() => {
    if (group === 'none') return [{ name: null as string | null, items: shown }];
    const map = new Map<string, Item[]>();
    for (const it of shown) {
      const name = it.category?.category ?? UNCATEGORISED;
      map.set(name, [...(map.get(name) ?? []), it]);
    }
    const rank = (name: string) => (name === UNCATEGORISED ? Infinity : order.indexOf(name));
    return [...map].sort(([a], [b]) => rank(a) - rank(b)).map(([name, items]) => ({ name, items }));
  }, [group, shown, order]);

  const chooseGroup = (g: GroupKey) => {
    setGroup(g);
    try {
      localStorage.setItem(GROUP_PREF, g);
    } catch {
      /* preference is optional */
    }
  };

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
        <div className="flex rounded-md border border-line bg-surface p-0.5 text-sm" role="group" aria-label="Group by">
          {(['none', 'category'] as const).map((g) => (
            <button
              key={g}
              onClick={() => chooseGroup(g)}
              aria-pressed={group === g}
              className={`rounded px-2.5 py-1 ${group === g ? 'bg-surface-2 font-medium text-ink' : 'text-ink-3 hover:text-ink'}`}
            >
              {g === 'none' ? 'All' : 'By category'}
            </button>
          ))}
        </div>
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

      {group === 'category' && benchmarks.length === 0 && (
        <p className="mb-3 rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink-2">
          Categories come from benchmarks.{' '}
          <a href={href({ page: 'benchmarks' })} className="text-accent">
            Import a benchmark
          </a>{' '}
          to group your scenarios by aiming category.
        </p>
      )}

      <div className="space-y-4">
        {groups.map((g) => (
          <ScenarioTable
            key={g.name ?? 'all'}
            title={g.name}
            items={g.items}
            showType={group === 'category'}
            emptyText={`No scenarios match “${query}”.`}
          />
        ))}
      </div>
    </section>
  );
}

function ScenarioTable({
  title,
  items,
  showType,
  emptyText,
}: {
  title: string | null;
  items: Item[];
  showType: boolean;
  emptyText: string;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={`w-full text-sm ${title ? 'table-fixed' : ''}`}>
        <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-3">
          <tr>
            <th className="px-3 py-2 font-medium">
              {title ? (
                <span className="font-semibold text-ink-2">
                  {title} <span className="font-normal text-ink-3">({items.length})</span>
                </span>
              ) : (
                'Scenario'
              )}
            </th>
            {showType && <th className="hidden w-28 px-3 py-2 font-medium sm:table-cell">Type</th>}
            <th className="w-24 px-3 py-2 text-right font-medium">PB</th>
            <th className="hidden w-28 px-3 py-2 text-right font-medium sm:table-cell">Last 10 avg</th>
            <th className="hidden w-24 px-3 py-2 text-right font-medium md:table-cell">Accuracy</th>
            <th className="w-16 px-3 py-2 text-right font-medium">Plays</th>
            <th className="hidden w-32 px-3 py-2 font-medium lg:table-cell">Trend</th>
            <th className="hidden w-32 px-3 py-2 text-right font-medium sm:table-cell">Last played</th>
          </tr>
        </thead>
        <tbody className="num">
          {items.map(({ summary: s, category, trend }) => (
            <tr key={s.scenario} className="border-b border-line last:border-0 hover:bg-surface-2">
              <td className="px-3 py-2">
                <a href={href({ page: 'scenario', name: s.scenario })} className="block truncate font-medium hover:text-accent" title={s.scenario}>
                  {s.scenario}
                </a>
              </td>
              {showType && <td className="hidden px-3 py-2 text-ink-3 sm:table-cell">{category?.subcategory ?? ''}</td>}
              <td className="px-3 py-2 text-right font-semibold">{fmtScore(s.best.score)}</td>
              <td className="hidden px-3 py-2 text-right text-ink-2 sm:table-cell">{fmtScore(Math.round(s.recentAvg))}</td>
              <td className="hidden px-3 py-2 text-right text-ink-2 md:table-cell">{fmtPct(s.avgAccuracy)}</td>
              <td className="px-3 py-2 text-right text-ink-2">{s.plays}</td>
              <td className="hidden px-3 py-2 text-sm lg:table-cell">
                <TrendBadge trend={trend} compact />
              </td>
              <td className="hidden px-3 py-2 text-right text-ink-3 sm:table-cell">{fmtRelative(s.last.playedAt)}</td>
            </tr>
          ))}
          {items.length === 0 && (
            <tr>
              <td colSpan={8} className="px-3 py-6 text-center text-ink-3">
                {emptyText}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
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
