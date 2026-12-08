import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { InfoTip } from './hint';
import { useHintTooltips } from './hint-context';

export const controlClass =
  'h-9 rounded-ui border border-line-strong bg-surface px-2.5 text-sm text-ink shadow-xs outline-none transition-colors placeholder:text-ink-3 hover:border-ink-3 focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...props }, ref) {
  return <input ref={ref} className={cn(controlClass, className)} {...props} />;
});

/** Text input with a unit after it (e.g. "GB"). */
export const UnitInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { unit: string }>(function UnitInput(
  { unit, className, ...props },
  ref,
) {
  return (
    <span className="inline-flex items-center gap-2">
      <Input ref={ref} className={cn('w-24', className)} inputMode="decimal" {...props} />
      <span className="text-sm text-ink-3">{unit}</span>
    </span>
  );
});

/** Label above a control, with an optional hint and error below it. */
export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: (id: string) => ReactNode;
  className?: string;
}) {
  const id = useId();
  const tip = useHintTooltips() && !!hint;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <div className="flex items-center gap-1.5">
        <label htmlFor={id} className="text-sm font-medium text-ink-2">
          {label}
        </label>
        {tip && <InfoTip>{hint}</InfoTip>}
      </div>
      {children(id)}
      {hint && !tip && <p className="text-xs text-ink-3">{hint}</p>}
      {error && <p className="text-xs text-bad">{error}</p>}
    </div>
  );
}
