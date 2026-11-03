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
import { rankStatus, sheetName, tabNames, type Benchmark } from '../lib/benchmark';
import { db } from '../lib/db';
import { fmtScore } from '../lib/format';
import { href } from '../lib/router';
import { bestScores, mostPlayedBenchmark, rateBenchmark, valueRank, type SubcategoryRating } from '../lib/rating';
import { groupBy } from '../lib/stats';
import type { Run } from '../lib/types';
import { SettingsCard, TrendsCard } from './InsightCards';
import { rankColor } from '../lib/rankColors';
import { useCurrentRank } from '../lib/sheetRank';
import { CurrentRankTile } from './CurrentRankTile';
import { RankLabel } from './RankLabel';
import { Tile } from './ScenarioList';

export function Analysis({ runs, selectedId }: { runs: Run[]; selectedId?: string }) {
  const benchmarks = useLiveQuery(() => db.benchmarks.toArray(), []);
  const bests = useMemo(() => bestScores(runs), [runs]);
  if (!benchmarks) return null;

  // Default to the tab where the most scenarios have been played.
  const selected = benchmarks.find((b) => b.id === selectedId) ?? mostPlayedBenchmark(benchmarks, bests);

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
  const current = useCurrentRank(b, bests);
  const sheets = [...groupBy(benchmarks, (x) => x.sheetId)];

  // Only subcategories that count toward the rank (Voltaic: not Strafe).
  const counted = rating.subcategories.filter((x) => x.counted);
  const countedCats = rating.categories.filter((c) => c.subcategories.some((x) => x.counted));
  const rated = countedCats.filter((c) => c.subcategories.some((x) => x.counted && x.played));
  const strongest = [...rated].sort((x, y) => y.value - x.value)[0];
  const weakest = [...countedCats].sort((x, y) => x.value - y.value)[0];
  const focus = [...counted].sort((x, y) => x.value - y.value).slice(0, 3);
  const energy = rating.method === 'energy';
  const catText = (c: (typeof rating.categories)[number]) =>
    energy ? `${rankText(c.value, b.ranks)} · ${Math.floor(c.energy ?? 0)} energy` : rankText(c.value, b.ranks);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <div>
          <h2 className="text-2xl font-semibold">Skill analysis</h2>
          <p className="text-sm text-ink-3">
            Rated with {energy ? 'this benchmark’s energy system' : 'this benchmark’s rank rules'}.
          </p>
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
        <CurrentRankTile current={current} b={b} />
        <Tile label="Played" value={`${rating.played} / ${rating.total}`} sub="scenarios" />
        <Tile label="Strongest" value={strongest?.category ?? '—'} sub={strongest ? catText(strongest) : undefined} />
        <Tile label="Weakest" value={weakest?.category ?? '—'} sub={weakest ? catText(weakest) : undefined} />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="rounded-lg border border-line bg-surface p-4 lg:col-span-3">
          <h3 className="text-base font-medium text-ink-2">Skill radar</h3>
          {counted.length >= 3 ? (
            <SkillRadar subs={counted} b={b} />
          ) : (
            <p className="py-10 text-center text-sm text-ink-3">A radar needs at least three subcategories.</p>
          )}
        </div>

        <div className="rounded-lg border border-line bg-surface p-4 lg:col-span-2">
          <h3 className="mb-3 text-base font-medium text-ink-2">Categories</h3>
          <ul className="space-y-4">
            {rating.categories.map((c) => (
              <li key={c.category}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-base font-semibold">{c.category}</span>
                  {c.subcategories.some((x) => x.counted) ? (
                    <RatingBadge value={c.value} b={b} energy={energy ? c.energy : undefined} />
                  ) : (
                    <span className="text-sm text-ink-3">Doesn’t count toward rank</span>
                  )}
                </div>
                {c.subcategories.some((x) => x.counted) && <RatingBar value={c.value} b={b} />}
                <ul className="mt-2 space-y-1">
                  {c.subcategories.map((s) => (
                    <li key={s.subcategory} className="num flex items-center justify-between gap-2 text-sm text-ink-2">
                      <span>
                        {s.subcategory || '—'}
                        {!s.counted && <span className="ml-1 text-xs text-ink-3">(not counted)</span>}
                      </span>
                      {s.played ? (
                        <RatingBadge value={s.value} b={b} small energy={energy ? s.energy : undefined} />
                      ) : (
                        <span className="text-ink-3">Not played</span>
                      )}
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
        {energy
          ? 'Energy system (as in Voltaic): each score earns the energy of the rank it reaches plus progress towards the next. Only your best score per subcategory counts. Categories and your overall energy are the harmonic mean of their subcategories (Strafe doesn’t count), and you hold the highest rank whose energy you meet. A rank needs a score in every counted subcategory.'
          : 'Rank rules: each subcategory is the best rank you’ve reached in it, and categories and your current rank are the lowest rank across their subcategories. A rank needs a score in every subcategory.'}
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

function RatingBadge({ value, b, small = false, energy }: { value: number; b: Benchmark; small?: boolean; energy?: number }) {
  const { rank, progress } = valueRank(value, b.ranks.length);
  if (rank < 0) {
    return (
      <span className="num text-sm text-ink-3">
        {value > 0 ? 'Unranked' : 'Not played'}
        {energy !== undefined && energy > 0 && ` · ${Math.floor(energy)}`}
      </span>
    );
  }
  return (
    <span className={`num flex items-center gap-1.5 ${small ? 'text-xs' : 'text-sm'}`}>
      <RankLabel name={b.ranks[rank]} index={rank} ranks={b.ranks} colors={b.rankColors} />
      {energy !== undefined ? (
        <span className="min-w-9 text-right text-ink-3" title="Energy">
          {Math.floor(energy)}
        </span>
      ) : (
        progress < 1 && <span className="min-w-9 text-right text-ink-3">+{Math.round(progress * 100)}%</span>
      )}
    </span>
  );
}

/**
 * Progress along the rank ladder: one segment per rank, each filled in that
 * rank's sheet colour as it is reached.
 */
function RatingBar({ value, b }: { value: number; b: Benchmark }) {
  const n = b.ranks.length;
  return (
    <div className="mt-2 flex h-2 gap-0.5" role="img" aria-label={`${value.toFixed(2)} of ${n}`}>
      {b.ranks.map((r, k) => {
        const fill = Math.min(1, Math.max(0, value - k));
        return (
          <span key={r} className="relative flex-1 overflow-hidden rounded-sm bg-surface-2" title={r}>
            <span
              className="absolute inset-y-0 left-0"
              style={{ width: `${fill * 100}%`, background: rankColor(k, b.ranks, b.rankColors).background }}
            />
          </span>
        );
      })}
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

function SkillRadar({ subs, b }: { subs: SubcategoryRating[]; b: Benchmark }) {
  const { ranks, rankColors } = b;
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
  const colorAt = (v: number) => {
    const { rank } = valueRank(v, n);
    return rank < 0 ? null : rankColor(rank, ranks, rankColors);
  };

  return (
    <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <ResponsiveContainer width="100%" height={420}>
          <RadarChart data={data} outerRadius="70%" margin={{ top: 8, right: 40, bottom: 8, left: 40 }}>
            {/* Rank bands in the sheet's colours, drawn outside-in so each ring keeps its own colour. */}
            {ranks
              .map((r, k) => (
                <Radar
                  key={r}
                  dataKey={() => k + 1}
                  stroke="none"
                  fill={`color-mix(in srgb, ${rankColor(k, ranks, rankColors).background} 32%, var(--surface))`}
                  fillOpacity={1}
                  isAnimationActive={false}
                  legendType="none"
                  tooltipType="none"
                  activeDot={false}
                />
              ))
              .reverse()}
            <PolarGrid stroke="var(--border)" />
            <PolarAngleAxis dataKey="axis" tick={{ fill: 'var(--ink-2)', fontSize: 13 }} />
            <PolarRadiusAxis domain={[0, n]} tickCount={n + 1} angle={90} axisLine={false} tick={false} />
            <Radar
              dataKey="value"
              stroke="var(--ink)"
              strokeWidth={2}
              fill="var(--ink)"
              fillOpacity={0.08}
              dot={(p) => {
                const point = p.payload as RadarPoint;
                const c = colorAt(point.value);
                return (
                  <circle
                    key={p.index}
                    cx={p.cx}
                    cy={p.cy}
                    r={4.5}
                    fill={c?.background ?? 'var(--surface-2)'}
                    stroke="var(--ink)"
                    strokeWidth={1.5}
                  />
                );
              }}
              activeDot={{ r: 6, stroke: 'var(--surface)', strokeWidth: 2 }}
              isAnimationActive={false}
            />
            <Tooltip content={(p) => <RadarTooltip active={p.active} payload={p.payload} ranks={ranks} />} />
          </RadarChart>
        </ResponsiveContainer>
      </div>
      {/* Rank legend beside the chart (top rank first), matching the ring colours. */}
      <ul className="flex flex-wrap justify-center gap-1.5 text-xs sm:flex-col sm:flex-nowrap sm:justify-start" aria-label="Ranks">
        {ranks
          .map((r, k) => (
            <li key={r}>
              <RankLabel name={r} index={k} ranks={ranks} colors={rankColors} />
            </li>
          ))
          .reverse()}
      </ul>
    </div>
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
      <div className="num mt-1 text-ink-2">
        {sub.played ? rankText(sub.value, ranks) : 'Not played'}
        {sub.energy !== undefined && sub.played && ` · ${Math.floor(sub.energy)} energy`}
      </div>
      {sub.best && (
        <div className="num text-ink-3">
          Best: {sub.best.name} ({fmtScore(sub.best.pb!)})
        </div>
      )}
    </div>
  );
}
