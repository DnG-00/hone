import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import type { Benchmark } from '../lib/benchmark';
import { categoryLookup, categoryOrder, subcategoryOrder, type ScenarioCategory } from '../lib/categories';
import { db } from '../lib/db';
import { fmtPct, fmtRelative, fmtScore } from '../lib/format';
import { href } from '../lib/router';
import { scenarioTrend, type Trend } from '../lib/insights';
import { groupBy, sortByTime, summarizeScenarios, type ScenarioSummary } from '../lib/stats';
import type { Run } from '../lib/types';
import { Sparkline } from './Sparkline';
import { TrendBadge } from './TrendBadge';

type SortKey = 'recent' | 'plays' | 'name' | 'accuracy';
type GroupKey = 'none' | 'category';
type ViewKey = 'categories' | 'list';

const sorters: Record<SortKey, (a: ScenarioSummary, b: ScenarioSummary) => number> = {
  recent: (a, b) => b.last.playedAt.getTime() - a.last.playedAt.getTime(),
  plays: (a, b) => b.plays - a.plays,
  name: (a, b) => a.scenario.localeCompare(b.scenario),
  accuracy: (a, b) => b.avgAccuracy - a.avgAccuracy,
};

const UNCATEGORISED = 'Uncategorised';
const NO_BENCHMARKS: Benchmark[] = [];
const GROUP_PREF = 'hone.scenarioGroup';
const VIEW_PREF = 'hone.scenarioView';
const SPARK_RUNS = 20;

function loadPref<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return allowed.includes(v as T) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

function savePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* preference is optional */
  }
}

interface Item {
  summary: ScenarioSummary;
  category: ScenarioCategory | null;
  trend: Trend;
  /** Last scores in play order, for the sparkline. */
  recent: number[];
}

export function ScenarioList({ runs }: { runs: Run[] }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('recent');
  const [group, setGroup] = useState<GroupKey>(() => loadPref(GROUP_PREF, ['none', 'category'], 'none'));
  const [view, setView] = useState<ViewKey>(() => loadPref(VIEW_PREF, ['categories', 'list'], 'categories'));
  const benchmarks = useLiveQuery(() => db.benchmarks.toArray(), []) ?? NO_BENCHMARKS;

  const all = useMemo(() => summarizeScenarios(runs), [runs]);
  const perScenario = useMemo(
    () =>
      new Map(
        [...groupBy(runs, (r) => r.scenario)].map(([name, list]) => [
          name,
          { trend: scenarioTrend(list), recent: sortByTime(list).slice(-SPARK_RUNS).map((r) => r.score) },
        ]),
      ),
    [runs],
  );
  const lookup = useMemo(() => categoryLookup(benchmarks), [benchmarks]);
  const order = useMemo(() => categoryOrder(benchmarks), [benchmarks]);
  const subOrder = useMemo(() => subcategoryOrder(benchmarks), [benchmarks]);

  const shown: Item[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all
      .filter((s) => s.scenario.toLowerCase().includes(q))
      .sort(sorters[sort])
      .map((summary) => ({ summary, category: lookup(summary.scenario), ...perScenario.get(summary.scenario)! }));
  }, [all, query, sort, lookup, perScenario]);

  const byCategory = view === 'categories' || group === 'category';
  const groups = useMemo(() => {
    if (!byCategory) return [{ name: null as string | null, items: shown }];
    const map = new Map<string, Item[]>();
    for (const it of shown) {
      const name = it.category?.category ?? UNCATEGORISED;
      map.set(name, [...(map.get(name) ?? []), it]);
    }
    const rank = (name: string) => (name === UNCATEGORISED ? Infinity : order.indexOf(name));
    return [...map].sort(([a], [b]) => rank(a) - rank(b)).map(([name, items]) => ({ name, items }));
  }, [byCategory, shown, order]);

  const chooseGroup = (g: GroupKey) => {
    setGroup(g);
    savePref(GROUP_PREF, g);
  };
  const chooseView = (v: ViewKey) => {
    setView(v);
    savePref(VIEW_PREF, v);
  };
  const emptyText = `No scenarios match “${query}”.`;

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
          className="min-w-0 flex-1 basis-full rounded-md border border-line bg-surface px-3 py-1.5 text-sm outline-none focus:border-accent sm:basis-auto"
        />
        {view === 'list' && (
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
        )}
        <div className="flex rounded-md border border-line bg-surface p-0.5 text-sm" role="group" aria-label="View">
          {(['categories', 'list'] as const).map((v) => (
            <button
              key={v}
              onClick={() => chooseView(v)}
              aria-pressed={view === v}
              className={`rounded px-2.5 py-1 ${view === v ? 'bg-surface-2 font-medium text-ink' : 'text-ink-3 hover:text-ink'}`}
            >
              {v === 'categories' ? 'Categories' : 'List'}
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

      {byCategory && benchmarks.length === 0 && (
        <p className="mb-3 rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink-2">
          Categories come from benchmarks.{' '}
          <a href={href({ page: 'benchmarks' })} className="text-accent">
            Import a benchmark
          </a>{' '}
          to group your scenarios by aiming category.
        </p>
      )}

      {view === 'categories' ? (
        shown.length === 0 ? (
          <p className="rounded-lg border border-line bg-surface px-3 py-6 text-center text-sm text-ink-3">{emptyText}</p>
        ) : (
          // Masonry-style columns so cards of different heights pack neatly.
          <div className="columns-1 gap-4 md:columns-2">
            {groups.map((g) => (
              <CategoryCard key={g.name ?? 'all'} title={g.name ?? 'All scenarios'} items={g.items} subOrder={subOrder.get(g.name ?? '') ?? []} />
            ))}
          </div>
        )
      ) : (
        <div className="space-y-6">
          {groups.map((g) => (
            <ScenarioTable key={g.name ?? 'all'} title={g.name} items={g.items} showType={group === 'category'} emptyText={emptyText} />
          ))}
        </div>
      )}
    </section>
  );
}

/** One aiming category with its scenarios listed by subcategory. */
function CategoryCard({ title, items, subOrder }: { title: string; items: Item[]; subOrder: string[] }) {
  const count = (status: Trend['status']) => items.filter((i) => i.trend.status === status).length;
  const improving = count('improving');
  const plateau = count('plateau');
  const declining = count('declining');

  // Subcategories in benchmark order; unknown ones after, alphabetically.
  const subs = [...groupBy(items, (i) => i.category?.subcategory ?? '')].sort(([a], [b]) => {
    const ia = subOrder.indexOf(a);
    const ib = subOrder.indexOf(b);
    return (ia < 0 ? Infinity : ia) - (ib < 0 ? Infinity : ib) || a.localeCompare(b);
  });

  return (
    <div className="mb-4 break-inside-avoid rounded-lg border border-line bg-surface">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-3">
        <h3 className="font-semibold">{title}</h3>
        <span className="num text-xs text-ink-3">
          {items.length} scenario{items.length === 1 ? '' : 's'}
          {improving > 0 && <span className="text-good"> · ↗ {improving} improving</span>}
          {plateau > 0 && <span> · → {plateau} plateau</span>}
          {declining > 0 && <span className="text-bad"> · ↘ {declining} declining</span>}
        </span>
      </div>
      <div className="divide-y divide-line">
        {subs.map(([sub, list]) => (
          <div key={sub || '-'} className="px-4 py-2">
            {sub && <div className="pt-1 text-[11px] uppercase tracking-wide text-ink-3">{sub}</div>}
            <ul>
              {list.map((it) => (
                <li key={it.summary.scenario}>
                  <ScenarioRow item={it} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

function ScenarioRow({ item }: { item: Item }) {
  const { summary: s, trend, recent } = item;
  return (
    <a
      href={href({ page: 'scenario', name: s.scenario })}
      className="group -mx-2 grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-3 rounded px-2 py-1.5 hover:bg-surface-2"
    >
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium group-hover:text-accent" title={s.scenario}>
          {s.scenario}
        </span>
        <span className="num block text-[11px] text-ink-3">
          {s.plays} play{s.plays === 1 ? '' : 's'} · {fmtPct(s.avgAccuracy)} acc · {fmtRelative(s.last.playedAt)}
        </span>
      </span>
      <Sparkline values={recent} label={`Last ${recent.length} scores`} className="hidden h-6 w-16 sm:block" />
      <span className="num w-16 text-right text-sm font-semibold" title="Personal best">
        {fmtScore(s.best.score)}
      </span>
      <span className="text-sm">
        <TrendBadge trend={trend} iconOnly />
      </span>
    </a>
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
