import { useLiveQuery } from 'dexie-react-hooks';
import { Gauge, Route, Star, Target, TrendingUp } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import { ADVICE_WINDOW_DAYS, adviceFor, type Advice } from '../lib/advice';
import { MISS_COLORS, MISS_LABELS } from '../lib/aim/analysis';
import { closestRankUps, missesByCategory, rankHistory } from '../lib/analysis';
import type { Benchmark } from '../lib/benchmark';
import { db } from '../lib/db';
import { fmtDate, fmtScore } from '../lib/format';
import { rankText, type BenchmarkRating } from '../lib/rating';
import { href } from '../lib/router';
import type { Run } from '../lib/types';
import { RankLabel } from './RankLabel';
import { Card, CardBody, CardHeader, Tooltip as Tip } from './ui';

const RANK_UP_ROWS = 8;

/** The benchmark's scenarios closest to their next rank, those that lift the overall rank first. */
export function ClosestRankUps({ b, bests, rating }: { b: Benchmark; bests: Map<string, number>; rating: BenchmarkRating }) {
  const ups = useMemo(() => closestRankUps(b, bests, rating).slice(0, RANK_UP_ROWS), [b, bests, rating]);
  return (
    <Card>
      <CardHeader
        title="Closest rank-ups"
        description={
          <>
            Smallest gaps to each scenario's next rank. <Star className="inline size-3 fill-accent text-accent" /> lifts a
            subcategory that's holding your rank back.
          </>
        }
      />
      <CardBody className="px-2 pt-0">
        {ups.length === 0 ? (
          <p className="px-3 py-4 text-sm text-ink-3">Every scenario is at the top rank.</p>
        ) : (
          <ul>
            {ups.map((u) => (
              <li key={u.scenario}>
                <a
                  href={href({ page: 'aimScenario', name: u.scenario })}
                  className="flex items-center gap-3 rounded-ui px-3 py-2 hover:bg-surface-2"
                >
                  <span className="w-4 shrink-0">
                    {u.bottleneck && (
                      <Tip label="Raising this lifts a subcategory that holds your rank back">
                        <Star aria-label="Raises your rank" className="size-3.5 fill-accent text-accent" />
                      </Tip>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{u.scenario}</span>
                    <span className="block truncate text-xs text-ink-3">
                      {u.category}
                      {u.subcategory && ` · ${u.subcategory}`}
                    </span>
                  </span>
                  <span className="num shrink-0 text-right text-sm">
                    {u.pb === null ? (
                      <span className="text-ink-3">Not played · {fmtScore(u.target)} for</span>
                    ) : (
                      <>
                        <span className="font-medium text-ink">{u.gapPct < 0.001 ? '<0.1%' : `+${(u.gapPct * 100).toFixed(1)}%`}</span>{' '}
                        <span className="text-ink-3">(+{fmtScore(Math.ceil(u.gap))}) →</span>
                      </>
                    )}
                  </span>
                  <span className="w-20 shrink-0 text-xs">
                    <RankLabel name={b.ranks[u.nextRank]} index={u.nextRank} ranks={b.ranks} colors={b.rankColors} />
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

const LINE_COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--warn)', 'var(--accent)', 'var(--ink-3)'];

/** Overall and per-category rank over time, stepping on days with a PB. */
export function RankHistory({ b, runs }: { b: Benchmark; runs: Run[] }) {
  const history = useMemo(() => rankHistory(b, runs), [b, runs]);
  const [now] = useState(() => Date.now());
  const cats = useMemo(() => [...new Set(b.scenarios.map((s) => s.category))], [b]);
  const n = b.ranks.length;
  const { data, lo, hi } = useMemo(() => {
    // Start once something is rated: a category needs all its subcategories played.
    const start = history.findIndex((p) => p.overall !== null || Object.values(p.categories).some((v) => v !== null));
    const rows = (start < 0 ? [] : history.slice(start)).map((p) => ({ t: p.date.getTime(), overall: p.overall, ...p.categories }));
    // Carry the latest state to today, so the chart doesn't end at the last PB.
    if (rows.length) rows.push({ ...rows[rows.length - 1], t: now });
    // Zoom the rank axis to the ranks actually visited, with one rank of room each side.
    const values = rows.flatMap((r) => Object.entries(r).filter(([k, v]) => k !== 't' && typeof v === 'number').map(([, v]) => v as number));
    return {
      data: rows,
      lo: values.length ? Math.max(0, Math.floor(Math.min(...values)) - 1) : 0,
      hi: values.length ? Math.min(n, Math.ceil(Math.max(...values)) + 1) : n,
    };
  }, [history, now, n]);

  return (
    <Card>
      <CardHeader
        title="Rank history"
        description="Your rank and each category over time, from your personal bests. Uses Hone's rating, which can differ slightly from the sheet's own formulas."
      />
      <CardBody>
        {data.length < 2 ? (
          <p className="py-8 text-center text-sm text-ink-3">Play this benchmark's scenarios on a few days to see your progress.</p>
        ) : (
          <>
            <ResponsiveContainer width="100%" height={280}>
              <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis
                  dataKey="t"
                  type="number"
                  scale="time"
                  domain={['dataMin', 'dataMax']}
                  tickFormatter={(t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                  tick={{ fill: 'var(--ink-3)', fontSize: 12 }}
                  stroke="var(--border)"
                />
                <YAxis
                  domain={[lo, hi]}
                  ticks={b.ranks.map((_, k) => k + 1).filter((v) => v >= lo && v <= hi)}
                  allowDataOverflow
                  tickFormatter={(v: number) => b.ranks[v - 1] ?? ''}
                  tick={{ fill: 'var(--ink-3)', fontSize: 12 }}
                  width={72}
                  stroke="var(--border)"
                />
                <Tooltip content={(p) => <HistoryTooltip active={p.active} payload={p.payload} label={p.label} ranks={b.ranks} />} />
                {cats.map((c, i) => (
                  <Line
                    key={c}
                    dataKey={c}
                    name={c}
                    type="stepAfter"
                    stroke={LINE_COLORS[i % LINE_COLORS.length]}
                    strokeWidth={1.5}
                    dot={false}
                    isAnimationActive={false}
                  />
                ))}
                <Line dataKey="overall" name="Overall" type="stepAfter" stroke="var(--ink)" strokeWidth={3} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
              <li className="flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 bg-ink" /> Overall
              </li>
              {cats.map((c, i) => (
                <li key={c} className="flex items-center gap-1.5">
                  <span className="inline-block h-0.5 w-4" style={{ background: LINE_COLORS[i % LINE_COLORS.length] }} /> {c}
                </li>
              ))}
            </ul>
          </>
        )}
      </CardBody>
    </Card>
  );
}

function HistoryTooltip({ active, payload, label, ranks }: Pick<TooltipContentProps, 'active' | 'payload' | 'label'> & { ranks: string[] }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-lg">
      <div className="mb-1 text-ink-3">{fmtDate(new Date(Number(label)))}</div>
      {[...payload].reverse().map((p) => (
        <div key={String(p.dataKey)} className="num flex justify-between gap-4">
          <span style={{ color: p.color }}>{p.name}</span>
          <span className="text-ink">{typeof p.value === 'number' ? rankText(p.value, ranks) : 'Not played'}</span>
        </div>
      ))}
    </div>
  );
}

/** Aim-capture misses per benchmark category: what goes wrong in each kind of scenario. */
export function MissesByCategory({ b }: { b: Benchmark }) {
  const recordings = useLiveQuery(() => db.aimRecordings.toArray(), []);
  const cats = useMemo(
    () => (recordings ? missesByCategory(recordings.map((r) => ({ scenario: r.scenario ?? r.label, summary: r.summary })), b) : []),
    [recordings, b],
  );
  if (!recordings) return null;

  return (
    <Card>
      <CardHeader
        title="Why you miss, by category"
        description="From aim capture recordings of this benchmark's scenarios."
      />
      <CardBody className="pt-0">
        {cats.length === 0 ? (
          <p className="text-sm text-ink-3">
            No recordings of this benchmark's scenarios yet.{' '}
            {recordings.length === 0 && (
              <a className="text-accent hover:underline" href={href({ page: 'settings', tab: 'capture' })}>
                Turn on aim capture
              </a>
            )}
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {cats.map((c) => (
              <li key={c.category} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-2.5">
                <span className="w-40 shrink-0">
                  <span className="block text-sm font-medium text-ink">{c.category}</span>
                  <span className="num text-xs text-ink-3">
                    {c.recordings} recording{c.recordings === 1 ? '' : 's'}
                  </span>
                </span>
                {c.total === 0 ? (
                  <span className="text-sm text-ink-3">No misses classified</span>
                ) : (
                  <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                    {/* Share of each kind as one stacked bar, then the top kinds named. */}
                    <span className="flex h-2 overflow-hidden rounded-full bg-surface-2">
                      {c.kinds.map((k) => (
                        <span key={k.kind} style={{ width: `${k.share * 100}%`, background: MISS_COLORS[k.kind] }} title={MISS_LABELS[k.kind]} />
                      ))}
                    </span>
                    <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-ink-2">
                      {c.kinds.slice(0, 3).map((k) => (
                        <span key={k.kind} className="num flex items-center gap-1.5">
                          <span className="inline-block size-2 rounded-full" style={{ background: MISS_COLORS[k.kind] }} />
                          {MISS_LABELS[k.kind]} {Math.round(k.share * 100)}%
                        </span>
                      ))}
                    </span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

const ADVICE_ICONS: Record<Advice['kind'], typeof Target> = {
  'habit-clicking': Target,
  'habit-tracking': Route,
  plateau: TrendingUp,
  speed: Gauge,
};

/** Short tips from the last two weeks of runs and recordings, each with the numbers behind it. */
export function AdviceCard({ b, benchmarks, runs }: { b: Benchmark; benchmarks: Benchmark[]; runs: Run[] }) {
  const recordings = useLiveQuery(() => db.aimRecordings.toArray(), []);
  const [now] = useState(() => Date.now());
  const tips = useMemo(() => (recordings ? adviceFor({ benchmark: b, benchmarks, runs, recordings, now }) : []), [recordings, b, benchmarks, runs, now]);
  if (!recordings) return null;

  return (
    <Card>
      <CardHeader
        title="Advice"
        description={`From your last ${ADVICE_WINDOW_DAYS} days of runs and aim capture recordings of this benchmark. Each tip shows the numbers it's based on.`}
      />
      <CardBody className="pt-1">
        {tips.length ? (
          <ul className="divide-y divide-line">
            {tips.map((t) => {
              const Icon = ADVICE_ICONS[t.kind];
              return (
                <li key={t.id} className="flex items-start gap-3 py-3 first:pt-1 last:pb-0">
                  <Icon className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink">{t.title}</p>
                    <p className="text-sm text-ink-2">{t.text}</p>
                    <p className="num mt-0.5 text-xs text-ink-3">{t.evidence}</p>
                  </div>
                  <a href={href({ page: 'aimScenario', name: t.scenario })} className="shrink-0 whitespace-nowrap text-xs text-accent hover:underline">
                    See data →
                  </a>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="py-2 text-sm text-ink-3">No recent data to advise on. Play and record this benchmark's scenarios.</p>
        )}
      </CardBody>
    </Card>
  );
}
