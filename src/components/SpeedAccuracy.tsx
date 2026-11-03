import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import { fmtDateTime } from '../lib/format';
import { pearson, speedAccuracyText } from '../lib/insights';
import type { Run } from '../lib/types';

interface Point {
  accuracy: number;
  ttk: number;
  run: Run;
}

const axis = { stroke: 'var(--ink-3)', fontSize: 12 };
export const SPEED_ACCURACY_MIN_RUNS = 5;

/** Accuracy vs average time-to-kill per run, for scenarios with kills. */
export function SpeedAccuracy({ runs }: { runs: Run[] }) {
  const points: Point[] = runs.filter((r) => r.avgTtk !== null).map((r) => ({ accuracy: r.accuracy * 100, ttk: r.avgTtk!, run: r }));
  if (points.length < SPEED_ACCURACY_MIN_RUNS) return null;
  const r = pearson(
    points.map((p) => p.accuracy),
    points.map((p) => p.ttk),
  );

  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <h3 className="text-sm font-medium text-ink-2">Speed vs accuracy</h3>
      <p className="mt-1 text-sm text-ink-2">
        {speedAccuracyText(r)}
        {r !== null && <span className="num text-ink-3"> (r = {r.toFixed(2)})</span>}
      </p>
      <ResponsiveContainer width="100%" height={260}>
        <ScatterChart margin={{ top: 12, right: 8, bottom: 16, left: 0 }}>
          <CartesianGrid stroke="var(--border)" />
          <XAxis
            dataKey="accuracy"
            type="number"
            name="Accuracy"
            unit="%"
            domain={['auto', 'auto']}
            tick={axis}
            tickLine={false}
            axisLine={{ stroke: 'var(--border)' }}
            label={{ value: 'Accuracy', position: 'insideBottom', offset: -8, fill: 'var(--ink-3)', fontSize: 12 }}
          />
          <YAxis
            dataKey="ttk"
            type="number"
            name="Avg TTK"
            domain={['auto', 'auto']}
            tick={axis}
            tickLine={false}
            axisLine={false}
            width={56}
            tickFormatter={(v: number) => `${v.toFixed(2)}s`}
            label={{ value: 'Avg TTK (lower is faster)', angle: -90, position: 'insideLeft', fill: 'var(--ink-3)', fontSize: 12, dy: 70 }}
          />
          <Tooltip content={(p) => <PointTooltip active={p.active} payload={p.payload} />} cursor={{ strokeDasharray: '3 3' }} />
          <Scatter data={points} fill="var(--series-1)" fillOpacity={0.6} isAnimationActive={false} />
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}

function PointTooltip({ active, payload }: Pick<TooltipContentProps, 'active' | 'payload'>) {
  const p = payload?.[0]?.payload as Point | undefined;
  if (!active || !p) return null;
  return (
    <div className="num rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-lg">
      <div className="text-ink-3">{fmtDateTime(p.run.playedAt)}</div>
      <div className="text-ink">
        {p.accuracy.toFixed(1)}% accuracy · {p.ttk.toFixed(3)}s TTK
      </div>
      <div className="text-ink-2">Score {p.run.score}</div>
    </div>
  );
}
