import { ToggleGroup as G } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

/** A small pill switcher between a few views of the same content. */
export function Segmented<V extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: V;
  onChange: (v: V) => void;
  options: { value: V; label: ReactNode }[];
  label: string;
}) {
  return (
    <G.Root
      type="single"
      aria-label={label}
      value={value}
      // Radix sends '' when the active item is clicked again; keep the current view.
      onValueChange={(v) => v && onChange(v as V)}
      className="inline-flex rounded-ui border border-line bg-surface-2 p-0.5"
    >
      {options.map((o) => (
        <G.Item
          key={o.value}
          value={o.value}
          className={cn(
            'inline-flex cursor-pointer items-center gap-1.5 rounded-[calc(var(--radius-ui)-2px)] px-3 py-1 text-sm font-medium text-ink-3 transition-colors hover:text-ink',
            'focus-visible:outline-2 focus-visible:outline-ring data-[state=on]:bg-surface data-[state=on]:text-ink data-[state=on]:shadow-xs',
            '[&_svg]:size-3.5',
          )}
        >
          {o.label}
        </G.Item>
      ))}
    </G.Root>
  );
}
