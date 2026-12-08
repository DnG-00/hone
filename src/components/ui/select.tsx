import { Check, ChevronDown } from 'lucide-react';
import { Select as S } from 'radix-ui';
import { cn } from '../../lib/cn';
import { controlClass } from './field';

export interface Option<V extends string | number> {
  value: V;
  label: string;
}

/** Dropdown for a fixed list of options; numbers are kept as numbers. */
export function Select<V extends string | number>({
  value,
  onChange,
  options,
  id,
  className,
  'aria-label': ariaLabel,
}: {
  value: V;
  onChange: (v: V) => void;
  options: readonly Option<V>[];
  id?: string;
  className?: string;
  'aria-label'?: string;
}) {
  return (
    <S.Root value={String(value)} onValueChange={(v) => onChange(options.find((o) => String(o.value) === v)!.value)}>
      <S.Trigger id={id} aria-label={ariaLabel} className={cn(controlClass, 'inline-flex cursor-pointer items-center justify-between gap-2', className)}>
        <S.Value />
        <S.Icon>
          <ChevronDown className="size-4 text-ink-3" />
        </S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content position="popper" sideOffset={4} className="z-50 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-ui border border-line bg-surface p-1 shadow-lg">
          <S.Viewport>
            {options.map((o) => (
              <S.Item
                key={String(o.value)}
                value={String(o.value)}
                className="relative flex cursor-pointer select-none items-center rounded-md py-1.5 pl-7 pr-2 text-sm text-ink outline-none data-[highlighted]:bg-surface-2"
              >
                <S.ItemIndicator className="absolute left-2">
                  <Check className="size-4 text-accent" />
                </S.ItemIndicator>
                <S.ItemText>{o.label}</S.ItemText>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}
