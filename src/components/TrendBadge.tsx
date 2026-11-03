import { TREND_LABEL, type Trend } from '../lib/insights';

const STYLE: Record<Trend['status'], { icon: string; className: string }> = {
  new: { icon: '·', className: 'text-ink-3' },
  improving: { icon: '↗', className: 'text-good' },
  steady: { icon: '→', className: 'text-ink-2' },
  plateau: { icon: '→', className: 'text-ink-2' },
  declining: { icon: '↘', className: 'text-bad' },
};

/** Trend as icon + label (never colour alone), with detail in the title. */
export function TrendBadge({ trend, compact = false, iconOnly = false }: { trend: Trend; compact?: boolean; iconOnly?: boolean }) {
  const { icon, className } = STYLE[trend.status];
  const pct = `${trend.slopePct >= 0 ? '+' : ''}${trend.slopePct.toFixed(1)}% per 10 runs`;
  const detail =
    trend.status === 'new'
      ? 'Play at least 10 runs to see a trend'
      : `${pct} over the last ${trend.window} runs · ${trend.runsSincePb === 0 ? 'PB on the latest run' : `${trend.runsSincePb} run${trend.runsSincePb === 1 ? '' : 's'} since PB`}`;
  if (iconOnly) {
    return (
      <span className={`inline-block w-4 text-center ${className}`} title={`${TREND_LABEL[trend.status]} · ${detail}`}>
        <span aria-hidden>{icon}</span>
        <span className="sr-only">{TREND_LABEL[trend.status]}</span>
      </span>
    );
  }
  return (
    <span className={`inline-flex flex-wrap items-center gap-x-1 ${compact ? 'whitespace-nowrap' : ''} ${className}`} title={detail}>
      <span aria-hidden>{icon}</span>
      {TREND_LABEL[trend.status]}
      {!compact && trend.status !== 'new' && <span className="text-ink-3">· {detail}</span>}
    </span>
  );
}
