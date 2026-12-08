import { Tabs as T } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

/** Underlined tab look, shared by Radix tabs (data-state) and link tabs (aria-current). */
const TAB = cn(
  '-mb-px cursor-pointer border-b-2 border-transparent px-3 py-2 text-sm font-medium whitespace-nowrap text-ink-3 transition-colors hover:text-ink',
  'focus-visible:outline-2 focus-visible:outline-ring',
  'data-[state=active]:border-accent data-[state=active]:text-ink aria-[current=page]:border-accent aria-[current=page]:text-ink',
);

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
          className={TAB}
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

/**
 * Tabs that navigate (each is a link to its own route), with an optional
 * control at the right end of the tab bar.
 */
export function TabLinks({
  tabs,
  label,
  trailing,
}: {
  tabs: { href: string; label: ReactNode; active: boolean }[];
  label: string;
  trailing?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 border-b border-line">
      <nav className="flex flex-wrap gap-1" aria-label={label}>
        {tabs.map((t) => (
          <a key={t.href} href={t.href} aria-current={t.active ? 'page' : undefined} className={TAB}>
            {t.label}
          </a>
        ))}
      </nav>
      {trailing && <div className="ml-auto pb-1.5">{trailing}</div>}
    </div>
  );
}
