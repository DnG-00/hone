import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

/**
 * Headings in three levels, all in the theme's accent:
 * page  = large bold title with an accent underline,
 * section = title with an accent bar before it,
 * card  = small uppercase label in the accent colour.
 */
export function Heading({ level, children, className }: { level: 'page' | 'section' | 'card'; children: ReactNode; className?: string }) {
  if (level === 'page') {
    return (
      <h1 className={cn('text-[1.7rem] font-bold leading-tight tracking-tight text-ink', className)}>
        {children}
        <span className="mt-2 block h-1 w-10 rounded-full bg-accent" aria-hidden />
      </h1>
    );
  }
  if (level === 'section') {
    return (
      <h2 className={cn('flex items-center gap-2.5 text-lg font-semibold tracking-tight text-ink', className)}>
        <span className="h-5 w-1 shrink-0 rounded-full bg-accent" aria-hidden />
        {children}
      </h2>
    );
  }
  return <h3 className={cn('text-xs font-semibold uppercase tracking-wider text-accent', className)}>{children}</h3>;
}
