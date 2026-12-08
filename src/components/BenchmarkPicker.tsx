import type { ReactNode } from 'react';
import { sheetName, tabNames, type Benchmark } from '../lib/benchmark';
import { href } from '../lib/router';
import { groupBy } from '../lib/stats';
import { Select, TabLinks } from './ui';

/**
 * Choose a benchmark the same way on every page: a dropdown of imported
 * spreadsheets, then that sheet's tabs (Easier / Medium / Hard…) as tabs.
 * Switching spreadsheet opens its first tab.
 */
export function BenchmarkPicker({
  benchmarks,
  selected,
  page,
  actions,
  tabTrailing,
}: {
  benchmarks: Benchmark[];
  selected: Benchmark;
  page: 'benchmarks' | 'analysis';
  /** Controls beside the dropdown (e.g. Refresh, Remove). */
  actions?: ReactNode;
  /** Control at the end of the tab bar (e.g. Rename tab). */
  tabTrailing?: ReactNode;
}) {
  const sheets = [...groupBy(benchmarks, (b) => b.sheetId)];
  const tabs = sheets.find(([id]) => id === selected.sheetId)?.[1] ?? [selected];
  const names = tabNames(tabs);
  const to = (id: string) => href(page === 'benchmarks' ? { page: 'benchmarks', id } : { page: 'analysis', id });

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label="Benchmark"
          className="w-72 max-w-full"
          value={selected.sheetId}
          onChange={(sheetId) => {
            const first = sheets.find(([id]) => id === sheetId)?.[1][0];
            if (first) location.assign(to(first.id));
          }}
          options={sheets.map(([id, group]) => ({ value: id, label: sheetName(group[0]) }))}
        />
        {actions}
      </div>
      {(tabs.length > 1 || tabTrailing) && (
        <TabLinks
          label="Benchmark tabs"
          tabs={tabs.length > 1 ? tabs.map((t) => ({ href: to(t.id), label: names.get(t.id), active: t.id === selected.id })) : []}
          trailing={tabTrailing}
        />
      )}
    </div>
  );
}
