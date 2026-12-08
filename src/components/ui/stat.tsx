import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { Tooltip } from './tooltip';

/** A labelled number. */
export function Stat({ label, value, sub, hint, className }: { label: string; value: ReactNode; sub?: ReactNode; hint?: ReactNode; className?: string }) {
  const body = (
    <div className={cn('rounded-xl border border-line bg-surface px-4 py-3 shadow-xs', hint && 'cursor-help', className)}>
      <div className="text-xs font-medium text-ink-3">{label}</div>
      <div className="num mt-1 text-xl font-semibold text-ink">{value}</div>
      {sub && <div className="num mt-0.5 text-xs text-ink-3">{sub}</div>}
    </div>
  );
  return hint ? <Tooltip label={hint}>{body}</Tooltip> : body;
}

export function Badge({ children, tone = 'neutral', className }: { children: ReactNode; tone?: 'neutral' | 'accent' | 'good' | 'bad' | 'warn'; className?: string }) {
  const tones = {
    neutral: 'bg-surface-2 text-ink-2',
    accent: 'bg-accent-soft text-accent',
    good: 'bg-good/12 text-good',
    bad: 'bg-bad/12 text-bad',
    warn: 'bg-warn/15 text-warn',
  };
  return <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium', tones[tone], className)}>{children}</span>;
}
