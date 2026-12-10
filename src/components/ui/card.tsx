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
/** `outside`: the header of a Section, above its card, a size up from a label inside a card. */
export function CardHeader({
  title,
  description,
  actions,
  className,
  emphasis = 'label',
  outside = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  emphasis?: 'label' | 'title';
  outside?: boolean;
}) {
  const tip = useHintTooltips() && !!description;
  const heading = (
    <Heading level="card" className={cn(outside && 'text-sm', emphasis === 'title' && (outside ? 'text-lg' : 'text-base') + ' normal-case tracking-normal text-ink')}>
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
        {description && !tip && <p className={cn('mt-1 text-ink-3', outside ? 'text-sm' : 'text-xs')}>{description}</p>}
      </div>
      {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function CardBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="card-body" className={cn('px-5 pb-5 pt-3', className)} {...props} />;
}

/**
 * A section of a page: its title (with description and actions) above, its
 * content in a card below. Small tiles in a grid keep their title inside
 * (Card + CardHeader, or Stat).
 */
export function Section({
  title,
  description,
  actions,
  emphasis,
  className,
  cardClassName,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  emphasis?: 'label' | 'title';
  /** On the whole section. */
  className?: string;
  /** On the card. */
  cardClassName?: string;
  children: ReactNode;
}) {
  return (
    // In a grid, a subgrid lines up the titles and the cards of sections side by side.
    <section className={cn('grid min-w-0 grid-rows-[auto_1fr] gap-2 [.grid>&]:row-span-2 [.grid>&]:grid-rows-subgrid', className)}>
      <CardHeader title={title} description={description} actions={actions} emphasis={emphasis} className="px-1 pt-0" outside />
      {/* No header inside: a body at the top gets the same padding all round. */}
      <Card className={cn('[&>[data-slot=card-body]:first-child]:pt-5', cardClassName)}>{children}</Card>
    </section>
  );
}
