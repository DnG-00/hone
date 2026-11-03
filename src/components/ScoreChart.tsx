import {
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import { fmtDateTime } from '../lib/format';

export interface ChartPoint {
  /** 1-based run number within the scenario. */
  n: number;
  date: Date;
  value: number;
  avg: number;
  best: number;
}

interface Props {
  data: ChartPoint[];
  format: (v: number) => string;
  valueLabel: string;
  avgLabel: string;
  bestLabel: string;
  /** Vertical markers, e.g. where settings changed (n = run number). */
  markers?: { n: number; label: string }[];
}

const axis = { stroke: 'var(--ink-3)', fontSize: 12 };

/** Per-run values as dots, a rolling-average line and a running-best step line. */
export function ScoreChart({ data, format, valueLabel, avgLabel, bestLabel, markers = [] }: Props) {
  const legend: [string, string, boolean][] = [
    [valueLabel, 'var(--series-1)', false],
    [avgLabel, 'var(--series-2)', false],
    [bestLabel, 'var(--series-3)', true],
  ];
  return (
    <>
    <ul className="mb-2 flex flex-wrap justify-end gap-x-4 gap-y-1 text-xs text-ink-2">
      {legend.map(([label, color, dashed], i) => (
        <li key={label} className="flex items-center gap-1.5">
          {i === 0 ? (
            <span className="inline-block size-2 rounded-full" style={{ background: color }} />
          ) : (
            <span className="inline-block w-4 border-t-2" style={{ borderColor: color, borderStyle: dashed ? 'dashed' : 'solid' }} />
          )}
          {label}
        </li>
      ))}
    </ul>
    <ResponsiveContainer width="100%" height={300}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke="var(--border)" vertical={false} />
        <XAxis
          dataKey="n"
          type="number"
          domain={[1, Math.max(2, data.length)]}
          allowDecimals={false}
          tick={axis}
          tickLine={false}
          axisLine={{ stroke: 'var(--border)' }}
        />
        <YAxis
          tick={axis}
          tickLine={false}
          axisLine={false}
          width={56}
          domain={['auto', 'auto']}
          tickFormatter={format}
        />
        <Tooltip
          content={(p) => <ChartTooltip active={p.active} payload={p.payload} format={format} labels={[valueLabel, avgLabel, bestLabel]} />}
          cursor={{ stroke: 'var(--ink-3)', strokeDasharray: '3 3' }}
        />
        {markers.map((m) => (
          <ReferenceLine
            key={m.n}
            x={m.n - 0.5}
            stroke="var(--ink-3)"
            strokeDasharray="2 3"
            label={{ value: m.label, position: 'insideTopLeft', fill: 'var(--ink-3)', fontSize: 10 }}
          />
        ))}
        <Scatter
          name={valueLabel}
          dataKey="value"
          fill="var(--series-1)"
          fillOpacity={0.55}
          shape="circle"
          isAnimationActive={false}
        />
        <Line
          name={avgLabel}
          dataKey="avg"
          stroke="var(--series-2)"
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4, stroke: 'var(--surface)', strokeWidth: 2 }}
          isAnimationActive={false}
        />
        <Line
          name={bestLabel}
          dataKey="best"
          type="stepAfter"
          stroke="var(--series-3)"
          strokeWidth={2}
          strokeDasharray="5 4"
          dot={false}
          activeDot={false}
          isAnimationActive={false}
        />
      </ComposedChart>
    </ResponsiveContainer>
    </>
  );
}

function ChartTooltip({
  active,
  payload,
  format,
  labels,
}: Pick<TooltipContentProps, 'active' | 'payload'> & { format: (v: number) => string; labels: string[] }) {
  const point = payload?.[0]?.payload as ChartPoint | undefined;
  if (!active || !point) return null;
  const rows: [string, number, string][] = [
    [labels[0], point.value, 'var(--series-1)'],
    [labels[1], point.avg, 'var(--series-2)'],
    [labels[2], point.best, 'var(--series-3)'],
  ];
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-lg">
      <div className="mb-1 text-ink-3">
        Run {point.n} · {fmtDateTime(point.date)}
      </div>
      {rows.map(([label, v, color]) => (
        <div key={label} className="num flex items-center gap-2">
          <span className="inline-block size-2 rounded-full" style={{ background: color }} />
          <span className="text-ink-2">{label}</span>
          <span className="ml-auto pl-3 font-semibold text-ink">{format(v)}</span>
        </div>
      ))}
    </div>
  );
}
