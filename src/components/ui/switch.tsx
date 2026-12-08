import { Switch as S } from 'radix-ui';
import { useId, type ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { InfoTip } from './hint';
import { useHintTooltips } from './hint-context';

const ROOT =
  'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full bg-surface-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50 data-[state=checked]:bg-accent';
const THUMB =
  'block size-4 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[18px]';

/** On/off toggle with a label and optional description. */
export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled,
  hideLabel = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  /** Label only for screen readers, so the switch sits flush (e.g. at the end of a row). */
  hideLabel?: boolean;
}) {
  const id = useId();
  const tip = useHintTooltips() && !!description;
  if (hideLabel)
    return (
      <S.Root
        aria-label={typeof label === 'string' ? label : undefined}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        className={ROOT}
      >
        <S.Thumb className={THUMB} />
      </S.Root>
    );
  return (
    <div className="flex items-start gap-3">
      <S.Root
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        className={cn(ROOT, 'mt-0.5')}
      >
        <S.Thumb className={THUMB} />
      </S.Root>
      {tip ? (
        // The icon sits outside the label, so clicking it doesn't flip the switch.
        <div className="flex items-center gap-1.5">
          <label htmlFor={id} className="cursor-pointer text-sm text-ink">
            {label}
          </label>
          <InfoTip>{description}</InfoTip>
        </div>
      ) : (
        <label htmlFor={id} className="cursor-pointer text-sm">
          <span className="text-ink">{label}</span>
          {description && <span className="mt-0.5 block text-xs text-ink-3">{description}</span>}
        </label>
      )}
    </div>
  );
}
