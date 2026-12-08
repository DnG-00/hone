import { DropdownMenu as M, Popover as P } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

const panel = 'z-50 rounded-ui border border-line bg-surface p-1 shadow-lg';

/** Dropdown of actions; the trigger must accept a ref. */
export function Menu({ trigger, children }: { trigger: ReactNode; children: ReactNode }) {
  return (
    <M.Root>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content align="end" sideOffset={4} className={cn(panel, 'min-w-44')}>
          {children}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

export function MenuItem({ icon, children, onSelect, danger }: { icon?: ReactNode; children: ReactNode; onSelect: () => void; danger?: boolean }) {
  return (
    <M.Item
      onSelect={onSelect}
      className={cn(
        'flex cursor-pointer select-none items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-surface-2 [&_svg]:size-4',
        danger ? 'text-bad' : 'text-ink',
      )}
    >
      {icon}
      {children}
    </M.Item>
  );
}

/** Floating panel opened by the trigger (which must accept a ref). */
export function Popover({ trigger, children, className, align = 'end' }: { trigger: ReactNode; children: ReactNode; className?: string; align?: 'start' | 'center' | 'end' }) {
  return (
    <P.Root>
      <P.Trigger asChild>{trigger}</P.Trigger>
      <P.Portal>
        <P.Content align={align} sideOffset={6} className={cn(panel, 'p-4', className)}>
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
