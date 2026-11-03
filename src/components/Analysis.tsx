import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  type TooltipContentProps,
} from 'recharts';
import { rankStatus, scenarioKey, sheetName, tabNames, type Benchmark } from '../lib/benchmark';
import { db } from '../lib/db';
import { fmtScore } from '../lib/format';
import { href } from '../lib/router';
import { bestScores, rateBenchmark, valueRank, type SubcategoryRating } from '../lib/rating';
import { groupBy } from '../lib/stats';
import type { Run } from '../lib/types';
import { SettingsCard, TrendsCard } from './InsightCards';
import { RankLabel } from './RankLabel';
import { Tile } from './ScenarioList';

export function Analysis({ runs, selectedId }: { runs: Run[]; selectedId?: string }) {
  const benchmarks = useLiveQuery(() => db.benchmarks.toArray(), []);
  const bests = useMemo(() => bestScores(runs), [runs]);
  if (!benchmarks) return null;

  // Default to the tab where the most scenarios have been played.
  const playedIn = (b: Benchmark) => b.scenarios.filter((s) => bests.has(scenarioKey(s.name))).length;
  const selected =
    benchmarks.find((b) => b.id === selectedId) ?? [...benchmarks].sort((a, b) => playedIn(b) - playedIn(a))[0];

  return (
    <div className="space-y-6">
      {selected ? (
        <AnalysisView benchmark={selected} benchmarks={benchmarks} bests={bests} />
      ) : (
        <div className="rounded-lg border border-line bg-surface p-6">
          <h2 className="text-xl font-semibold">Skill analysis</h2>
          <p className="mt-2 max-w-prose text-ink-2">
            Skill ratings are measured against a benchmark's rank thresholds.{' '}
            <a href={href({ page: 'benchmarks' })} className="text-accent">
              Import a benchmark
            </a>{' '}
            (for example Voltaic or Viscose) to see your skill radar and weakest areas.
          </p>
        </div>
      )}
      <TrendsCard runs={runs} />
      <SettingsCard runs={runs} />
    </div>
  );
}

function AnalysisView({
  benchmark: b,
  benchmarks,
  bests,
}: {
  benchmark: Benchmark;
  benchmarks: Benchmark[];
  bests: Map<string, number>;
}) {
  const rating = useMemo(() => rateBenchmark(b, bests), [b, bests]);
  const n = b.ranks.length;
  const sheets = [...groupBy(benchmarks, (x) => x.sheetId)];

  const rated = rating.categories.filter((c) => c.subcategories.some((s) => s.played));
  const strongest = [...rated].sort((x, y) => y.value - x.value)[0];
  const weakest = [...rating.categories].sort((x, y) => x.value - y.value)[0];
  const focus = [...rating.subcategories].sort((x, y) => x.value - y.value).slice(0, 3);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <div>
          <h2 className="text-2xl font-semibold">Skill analysis</h2>
          <p className="text-sm text-ink-3">Rated against the rank thresholds of the selected benchmark.</p>
        </div>
        <select
          className="ml-auto rounded-md border border-line bg-surface px-2 py-1.5 text-sm"
          aria-label="Benchmark"
          value={b.id}
          onChange={(e) => (location.hash = href({ page: 'analysis', id: e.target.value }))}
        >
          {sheets.map(([id, tabs]) => {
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
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Overall" value={rankText(rating.overall, b.ranks)} sub={`${rating.overall.toFixed(2)} / ${n}`} />
        <Tile label="Played" value={`${rating.played} / ${rating.total}`} sub="scenarios" />
        <Tile label="Strongest" value={strongest?.category ?? '—'} sub={strongest ? rankText(strongest.value, b.ranks) : undefined} />
        <Tile label="Weakest" value={weakest?.category ?? '—'} sub={weakest ? rankText(weakest.value, b.ranks) : undefined} />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="rounded-lg border border-line bg-surface p-4 lg:col-span-3">
          <h3 className="text-sm font-medium text-ink-2">Skill radar</h3>
          {rating.subcategories.length >= 3 ? (
            <SkillRadar subs={rating.subcategories} ranks={b.ranks} />
          ) : (
            <p className="py-10 text-center text-sm text-ink-3">A radar needs at least three subcategories.</p>
          )}
        </div>

        <div className="rounded-lg border border-line bg-surface p-4 lg:col-span-2">
          <h3 className="mb-3 text-sm font-medium text-ink-2">Categories</h3>
          <ul className="space-y-4">
            {rating.categories.map((c) => (
              <li key={c.category}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium">{c.category}</span>
                  <RatingBadge value={c.value} b={b} />
                </div>
                <RatingBar value={c.value} max={n} />
                <ul className="mt-1.5 space-y-0.5">
                  {c.subcategories.map((s) => (
                    <li key={s.subcategory} className="num flex justify-between text-xs text-ink-3">
                      <span>{s.subcategory || '—'}</span>
                      <span>{s.played ? rankText(s.value, b.ranks) : 'Not played'}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div>
        <h3 className="mb-2 text-sm font-medium text-ink-2">Focus next</h3>
        <div className="grid gap-3 md:grid-cols-3">
          {focus.map((s) => (
            <FocusCard key={`${s.category}/${s.subcategory}`} sub={s} b={b} />
          ))}
        </div>
      </div>

      <p className="text-xs text-ink-3">
        Each scenario is placed on the rank ladder (reaching the first rank = 1, the top rank = {n}, with progress in
        between). A subcategory counts its best scenario; categories and the overall rating average their
        subcategories, with unplayed ones as 0. Benchmarks with their own scoring (such as Voltaic energy) may rank you
        differently.
      </p>
    </section>
  );
}

/** "Velvet 40%" style label for a ladder value. */
function rankText(value: number, ranks: string[]): string {
  const { rank, progress } = valueRank(value, ranks.length);
  if (rank < 0) return value > 0 ? 'Unranked' : 'Not played';
  return rank === ranks.length - 1 && progress >= 1 ? ranks[rank] : `${ranks[rank]} +${Math.round(progress * 100)}%`;
}

function RatingBadge({ value, b }: { value: number; b: Benchmark }) {
  const { rank, progress } = valueRank(value, b.ranks.length);
  if (rank < 0) return <span className="text-sm text-ink-3">{value > 0 ? 'Unranked' : 'Not played'}</span>;
  return (
    <span className="num flex items-center gap-1.5 text-sm">
      <RankLabel name={b.ranks[rank]} index={rank} ranks={b.ranks} colors={b.rankColors} />
      {progress < 1 && <span className="text-xs text-ink-3">+{Math.round(progress * 100)}%</span>}
    </span>
  );
}

function RatingBar({ value, max }: { value: number; max: number }) {
  return (
    <div className="relative mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
      <div className="h-full rounded-full bg-accent" style={{ width: `${(value / max) * 100}%` }} />
      {/* rank boundaries */}
      {Array.from({ length: max - 1 }, (_, i) => (
        <span key={i} className="absolute inset-y-0 w-px bg-surface" style={{ left: `${((i + 1) / max) * 100}%` }} />
      ))}
    </div>
  );
}

function FocusCard({ sub, b }: { sub: SubcategoryRating; b: Benchmark }) {
  const scenario = b.scenarios.find((s) => s.name === sub.best?.name);
  const st = sub.best?.pb != null && scenario ? rankStatus(sub.best.pb, scenario.thresholds) : null;
  const next = st && scenario ? scenario.thresholds.findIndex((t, i) => i > st.rank && t !== null) : -1;
  const unplayed = sub.scenarios.filter((s) => s.pb === null);

  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <div className="text-xs uppercase tracking-wide text-ink-3">{sub.category}</div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-medium">{sub.subcategory || sub.category}</span>
        <RatingBadge value={sub.value} b={b} />
      </div>
      <p className="mt-2 text-sm text-ink-2">
        {sub.best && st && next >= 0 ? (
          <>
            {sub.best.name}: <span className="num font-medium text-ink">+{fmtScore(Math.ceil(st.toNext!))}</span> to{' '}
            {b.ranks[next]}
          </>
        ) : sub.best ? (
          <>{sub.best.name} is at the top rank.</>
        ) : (
          <>Not played yet. Try {unplayed[0]?.name ?? 'a scenario'}.</>
        )}
      </p>
      {sub.best && unplayed.length > 0 && (
        <p className="mt-1 text-xs text-ink-3">
          Also try: {unplayed.map((s) => s.name).join(', ')}
        </p>
      )}
    </div>
  );
}

interface RadarPoint {
  axis: string;
  value: number;
  sub: SubcategoryRating;
}

function SkillRadar({ subs, ranks }: { subs: SubcategoryRating[]; ranks: string[] }) {
  const n = ranks.length;
  // Label axes by subcategory; add the category's first word when a name
  // repeats ("Speed · Reactive", "Speed · Flick").
  const counts = new Map<string, number>();
  for (const s of subs) counts.set(s.subcategory, (counts.get(s.subcategory) ?? 0) + 1);
  const data: RadarPoint[] = subs.map((s) => ({
    axis: !s.subcategory
      ? s.category
      : counts.get(s.subcategory)! > 1
        ? `${s.subcategory} · ${s.category.split(' ')[0]}`
        : s.subcategory,
    value: s.value,
    sub: s,
  }));

  return (
    <ResponsiveContainer width="100%" height={380}>
      <RadarChart data={data} outerRadius="68%" margin={{ top: 8, right: 40, bottom: 8, left: 40 }}>
        <PolarGrid stroke="var(--border)" />
        <PolarAngleAxis dataKey="axis" tick={{ fill: 'var(--ink-2)', fontSize: 12 }} />
        <PolarRadiusAxis
          domain={[0, n]}
          tickCount={n + 1}
          angle={90}
          axisLine={false}
          tick={{ fill: 'var(--ink-3)', fontSize: 10 }}
          tickFormatter={(v: number) => (v >= 1 ? ranks[v - 1] : '')}
        />
        <Radar
          dataKey="value"
          stroke="var(--series-1)"
          strokeWidth={2}
          fill="var(--series-1)"
          fillOpacity={0.22}
          dot={{ r: 3, fill: 'var(--series-1)', strokeWidth: 0 }}
          activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2 }}
          isAnimationActive={false}
        />
        <Tooltip content={(p) => <RadarTooltip active={p.active} payload={p.payload} ranks={ranks} />} />
      </RadarChart>
    </ResponsiveContainer>
  );
}

function RadarTooltip({ active, payload, ranks }: Pick<TooltipContentProps, 'active' | 'payload'> & { ranks: string[] }) {
  const point = payload?.[0]?.payload as RadarPoint | undefined;
  if (!active || !point) return null;
  const { sub } = point;
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-lg">
      <div className="text-ink-3">{sub.category}</div>
      <div className="font-medium text-ink">{sub.subcategory || sub.category}</div>
      <div className="num mt-1 text-ink-2">{sub.played ? rankText(sub.value, ranks) : 'Not played'}</div>
      {sub.best && (
        <div className="num text-ink-3">
          Best: {sub.best.name} ({fmtScore(sub.best.pb!)})
        </div>
      )}
    </div>
  );
}
