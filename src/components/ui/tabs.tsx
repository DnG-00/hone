import { Tabs as T } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export function Tabs({ value, onChange, children }: { value: string; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <T.Root value={value} onValueChange={onChange} className="space-y-6">
      {children}
    </T.Root>
  );
}

export function TabList({ tabs }: { tabs: { value: string; label: ReactNode }[] }) {
  return (
    <T.List className="flex gap-1 border-b border-line">
      {tabs.map((t) => (
        <T.Trigger
          key={t.value}
          value={t.value}
          className={cn(
            '-mb-px cursor-pointer border-b-2 border-transparent px-3 py-2 text-sm font-medium text-ink-3 transition-colors hover:text-ink',
            'focus-visible:outline-2 focus-visible:outline-ring data-[state=active]:border-accent data-[state=active]:text-ink',
          )}
        >
          {t.label}
        </T.Trigger>
      ))}
    </T.List>
  );
}

export const TabPanel = ({ value, children }: { value: string; children: ReactNode }) => (
  <T.Content value={value} className="space-y-6 outline-none">
    {children}
  </T.Content>
);
