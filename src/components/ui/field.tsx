import { Search, X } from 'lucide-react';
import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { InfoTip } from './hint';
import { useHintTooltips } from './hint-context';

export const controlClass =
  'h-9 rounded-ui border border-line-strong bg-surface px-2.5 text-sm text-ink shadow-xs outline-none transition-colors placeholder:text-ink-3 hover:border-ink-3 focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...props }, ref) {
  return <input ref={ref} className={cn(controlClass, className)} {...props} />;
});

/** Search box: a magnifier, and a button (or Escape) to clear it. */
export function SearchInput({
  value,
  onChange,
  placeholder = 'Search',
  label,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Accessible name (defaults to the placeholder). */
  label?: string;
  className?: string;
}) {
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
      <Input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.preventDefault();
            onChange('');
          }
        }}
        placeholder={placeholder}
        aria-label={label ?? placeholder}
        className="w-full pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onChange('')}
          className="absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 items-center justify-center rounded text-ink-3 hover:bg-surface-2 hover:text-ink"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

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
