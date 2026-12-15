import type { ReactNode } from 'react';
import { sheetName, tabNames, type Benchmark } from '../lib/benchmark';
import { href } from '../lib/router';
import { groupBy } from '../lib/stats';
import { Select, TabLinks } from './ui';

/** Analysis's extra dropdown choice: recorded scenarios that are in no benchmark. */
export const NOT_IN_BENCHMARK = 'not-in-benchmark';

/**
 * Choose a benchmark the same way on every page: a dropdown of imported
 * spreadsheets, then that sheet's tabs (Easier / Medium / Hard…) as tabs.
 * Switching spreadsheet opens its first tab. On Analysis the dropdown also
 * offers "Not in a benchmark" (selected = null).
 */
export function BenchmarkPicker({
  benchmarks,
  selected,
  page,
  actions,
  tabTrailing,
  changed,
}: {
  benchmarks: Benchmark[];
  selected: Benchmark | null;
  page: 'benchmarks' | 'analysis';
  /** Controls beside the dropdown (e.g. Refresh, Remove). */
  actions?: ReactNode;
  /** Control at the end of the tab bar (e.g. Rename tab). */
  tabTrailing?: ReactNode;
  /** Sheet ids that have changed online (marked with a dot in the dropdown, like the sidebar). */
  changed?: ReadonlySet<string>;
}) {
  const sheets = [...groupBy(benchmarks, (b) => b.sheetId)];
  const tabs = selected ? (sheets.find(([id]) => id === selected.sheetId)?.[1] ?? [selected]) : [];
  const names = tabNames(tabs);
  const to = (id: string) => href(page === 'benchmarks' ? { page: 'benchmarks', id } : { page: 'analysis', id });

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label="Benchmark"
          className="w-72 max-w-full"
          value={selected?.sheetId ?? NOT_IN_BENCHMARK}
          onChange={(sheetId) => {
            if (sheetId === NOT_IN_BENCHMARK) return location.assign(href({ page: 'analysis', id: NOT_IN_BENCHMARK }));
            const first = sheets.find(([id]) => id === sheetId)?.[1][0];
            if (first) location.assign(to(first.id));
          }}
          options={[
            ...sheets.map(([id, group]) => ({ value: id, label: changed?.has(id) ? `${sheetName(group[0])} •` : sheetName(group[0]) })),
            ...(page === 'analysis' ? [{ value: NOT_IN_BENCHMARK, label: 'Not in a benchmark' }] : []),
          ]}
        />
        {actions}
      </div>
      {(tabs.length > 1 || tabTrailing) && (
        <TabLinks
          label="Benchmark tabs"
          tabs={tabs.length > 1 ? tabs.map((t) => ({ href: to(t.id), label: names.get(t.id), active: t.id === selected?.id })) : []}
          trailing={tabTrailing}
        />
      )}
    </div>
  );
}
