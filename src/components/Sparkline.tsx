/**
 * Tiny line of recent scores. The last point is dotted; the area under the
 * line is lightly filled. Purely visual: the card shows the numbers.
 */
export function Sparkline({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) {
    return <div className="flex h-8 items-center text-xs text-ink-3">Play more runs to see a trend line</div>;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const w = 100;
  const h = 32;
  const pad = 3;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, pad + (1 - (v - min) / span) * (h - pad * 2)] as const);
  const line = pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
  const [lx, ly] = pts[pts.length - 1];

  // The line stretches to the card's width; the end dot is drawn on top as
  // HTML so it stays round.
  return (
    <div className="relative h-8 w-full" role="img" aria-label={label}>
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-full w-full overflow-visible" aria-hidden>
        <polygon points={`0,${h} ${line} ${w},${h}`} fill="var(--series-1)" opacity={0.12} />
        <polyline points={line} fill="none" stroke="var(--series-1)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
      <span
        className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface"
        style={{ left: `${(lx / w) * 100}%`, top: `${(ly / h) * 100}%`, background: 'var(--series-1)' }}
      />
    </div>
  );
}
