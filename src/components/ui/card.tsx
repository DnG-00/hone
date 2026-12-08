import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { Heading } from './heading';
import { InfoTip } from './hint';
import { useHintTooltips } from './hint-context';

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-xl border border-line bg-surface shadow-xs', className)} {...props} />;
}

/** Title, optional description and actions on the right. */
/** `emphasis="title"` for titles that are names (e.g. a scenario), shown as plain bold text instead of a label. */
export function CardHeader({ title, description, actions, className, emphasis = 'label' }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string; emphasis?: 'label' | 'title' }) {
  const tip = useHintTooltips() && !!description;
  const heading = (
    <Heading level="card" className={emphasis === 'title' ? 'text-base normal-case tracking-normal text-ink' : undefined}>
      {title}
    </Heading>
  );
  return (
    <div className={cn('flex flex-wrap items-start gap-x-4 gap-y-2 px-5 pt-4', className)}>
      <div className="min-w-0 flex-1 basis-64">
        {tip ? (
          <div className="flex items-center gap-1.5">
            {heading}
            <InfoTip>{description}</InfoTip>
          </div>
        ) : (
          heading
        )}
        {description && !tip && <p className="mt-1 text-xs text-ink-3">{description}</p>}
      </div>
      {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function CardBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-5 pb-5 pt-3', className)} {...props} />;
}
