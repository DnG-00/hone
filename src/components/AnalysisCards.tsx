import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import { MISS_COLORS, MISS_LABELS } from '../lib/aim/analysis';
import { missesByCategory, rankHistory } from '../lib/analysis';
import type { Benchmark } from '../lib/benchmark';
import { db } from '../lib/db';
import { fmtDate } from '../lib/format';
import { rankText } from '../lib/rating';
import { href } from '../lib/router';
import type { Run } from '../lib/types';
import { CardBody, Section } from './ui';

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
    <Section
      title="Rank history"
      description="Your rank and each category over time, from your personal bests. Uses Hone's rating, which can differ slightly from the sheet's own formulas."
    >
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
    </Section>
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
    <Section
      title="Why you miss, by category"
      description="From aim capture recordings of this benchmark's scenarios."
    >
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
    </Section>
  );
}

