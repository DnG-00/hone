import { ShieldAlert, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

/**
 * Highlighted note about what is read, kept or sent. `caution` for things the
 * user should weigh (video of the screen, anti-cheat, network requests).
 */
export function PrivacyNote({ title = 'Privacy', tone = 'info', children, className }: { title?: ReactNode; tone?: 'info' | 'caution'; children: ReactNode; className?: string }) {
  const Icon = tone === 'caution' ? ShieldAlert : ShieldCheck;
  return (
    <div
      role="note"
      className={cn(
        'flex gap-3 rounded-ui border px-3.5 py-3 text-sm',
        tone === 'caution' ? 'border-warn/40 bg-warn/10' : 'border-accent/30 bg-accent-soft',
        className,
      )}
    >
      <Icon className={cn('mt-0.5 size-4 shrink-0', tone === 'caution' ? 'text-warn' : 'text-accent')} aria-hidden />
      <div className="min-w-0">
        <p className="font-medium text-ink">{title}</p>
        <div className="mt-0.5 space-y-1 text-ink-2">{children}</div>
      </div>
    </div>
  );
}
