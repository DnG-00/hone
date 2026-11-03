import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import { warmup, type WarmupPoint } from '../lib/insights';
import type { Session } from '../lib/stats';
import type { Run } from '../lib/types';

const axis = { stroke: 'var(--ink-3)', fontSize: 12 };

/** How performance changes over the first runs of a session. */
export function WarmupCard({ runs, sessions }: { runs: Run[]; sessions: Session[] }) {
  const w = warmup(runs, sessions);
  if (w.curve.length < 4) {
    return (
      <div className="rounded-lg border border-line bg-surface p-4 text-sm text-ink-3">
        Warm-up analysis needs a few more sessions (it compares each run to your usual score on that scenario).
      </div>
    );
  }
  const last = w.curve[w.curve.length - 1].position;
  const data = w.curve.map((p) => ({ ...p, pct: p.relative * 100 }));

  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <h3 className="text-sm font-medium text-ink-2">Warm-up</h3>
      <p className="mt-1 text-sm text-ink-2">
        {w.runs === null
          ? 'No clear warm-up pattern yet.'
          : w.runs === 0
            ? 'You perform at your usual level from the first run.'
            : `You usually reach your normal level after ${w.runs} run${w.runs === 1 ? '' : 's'}.`}
        {w.firstRunDelta !== null && w.firstRunDelta < -0.005 && (
          <> Your first run of a session averages {Math.abs(w.firstRunDelta * 100).toFixed(1)}% below that.</>
        )}
      </p>
      <ResponsiveContainer width="100%" height={200}>
        <LineChart data={data} margin={{ top: 12, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="position"
            tick={axis}
            tickLine={false}
            axisLine={{ stroke: 'var(--border)' }}
            tickFormatter={(v: number) => (v === last && last === 10 ? '10+' : String(v))}
          />
          <YAxis tick={axis} tickLine={false} axisLine={false} width={48} domain={['auto', 'auto']} tickFormatter={(v: number) => `${Math.round(v)}%`} />
          <ReferenceLine y={100} stroke="var(--ink-3)" strokeDasharray="3 3" />
          <Tooltip content={(p) => <WarmupTooltip active={p.active} payload={p.payload} last={last} />} cursor={{ stroke: 'var(--ink-3)', strokeDasharray: '3 3' }} />
          <Line dataKey="pct" stroke="var(--series-1)" strokeWidth={2} dot={{ r: 3, fill: 'var(--series-1)', strokeWidth: 0 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
      <p className="text-xs text-ink-3">
        Score of the nth run in a session, relative to your median score on that scenario (100% = typical).
      </p>
    </div>
  );
}

function WarmupTooltip({ active, payload, last }: Pick<TooltipContentProps, 'active' | 'payload'> & { last: number }) {
  const p = payload?.[0]?.payload as (WarmupPoint & { pct: number }) | undefined;
  if (!active || !p) return null;
  return (
    <div className="num rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-lg">
      <div className="text-ink-3">
        Run {p.position === last && last === 10 ? '10+' : p.position} of a session
      </div>
      <div className="font-medium text-ink">{p.pct.toFixed(1)}% of typical</div>
      <div className="text-ink-3">{p.count} runs</div>
    </div>
  );
}
