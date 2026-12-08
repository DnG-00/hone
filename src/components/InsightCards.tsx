import { useMemo, useState } from 'react';
import { fmtDate } from '../lib/format';
import { scenarioTrend, settingsChanges, settingsPeriods, type Trend, type TrendStatus } from '../lib/insights';
import { href } from '../lib/router';
import { groupBy } from '../lib/stats';
import type { Run } from '../lib/types';

const COLUMNS: { status: TrendStatus; title: string; empty: string }[] = [
  { status: 'improving', title: 'Improving', empty: 'Nothing trending up right now.' },
  { status: 'plateau', title: 'Plateaued', empty: 'No plateaus. Every scenario had a recent PB or a clear trend.' },
  { status: 'declining', title: 'Declining', empty: 'Nothing trending down.' },
];

/** Scenarios grouped by trend (improving / plateau / declining). */
export function TrendsCard({ runs }: { runs: Run[] }) {
  const trends = useMemo(
    () =>
      [...groupBy(runs, (r) => r.scenario)]
        .map(([scenario, list]) => ({ scenario, plays: list.length, trend: scenarioTrend(list) }))
        .sort((a, b) => b.plays - a.plays),
    [runs],
  );
  const counted = trends.filter((t) => t.trend.status !== 'new');

  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <h3 className="text-sm font-medium text-ink-2">Progress trends</h3>
      <p className="mt-1 text-xs text-ink-3">
        Based on the last 20 runs of each scenario with at least 10 runs ({counted.length} of {trends.length} scenarios). A
        plateau is a flat trend with no PB in 10+ runs.
      </p>
      <div className="mt-3 grid gap-4 md:grid-cols-3">
        {COLUMNS.map((col) => {
          const list = counted.filter((t) => t.trend.status === col.status);
          return (
            <div key={col.status}>
              <div className="mb-1 text-xs uppercase tracking-wide text-ink-3">
                {col.title} ({list.length})
              </div>
              {list.length ? (
                <ul className="space-y-1.5">
                  {list.slice(0, 6).map((t) => (
                    <TrendRow key={t.scenario} scenario={t.scenario} trend={t.trend} />
                  ))}
                  {list.length > 6 && <li className="text-xs text-ink-3">+{list.length - 6} more</li>}
                </ul>
              ) : (
                <p className="text-sm text-ink-3">{col.empty}</p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TrendRow({ scenario, trend }: { scenario: string; trend: Trend }) {
  return (
    <li className="text-sm">
      <a href={href({ page: 'aimScenario', name: scenario })} className="block truncate hover:text-accent" title={scenario}>
        {scenario}
      </a>
      <span className="num text-xs text-ink-3">
        {trend.slopePct >= 0 ? '+' : ''}
        {trend.slopePct.toFixed(1)}% / 10 runs · {trend.runsSincePb === 0 ? 'PB on latest run' : `${trend.runsSincePb} run${trend.runsSincePb === 1 ? '' : 's'} since PB`}
      </span>
    </li>
  );
}

const fmtChange = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;

/** Sensitivity / FOV history and how scores changed around each switch. */
export function SettingsCard({ runs }: { runs: Run[] }) {
  const periods = useMemo(() => settingsPeriods(runs), [runs]);
  const changes = useMemo(() => settingsChanges(periods).reverse(), [periods]);
  const [open, setOpen] = useState<number | null>(null);

  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <h3 className="text-sm font-medium text-ink-2">Sensitivity & FOV changes</h3>
      {changes.length === 0 ? (
        <p className="mt-1 text-sm text-ink-2">
          All {runs.length} runs used the same settings: <span className="font-medium text-ink">{periods[0]?.label}</span>.
        </p>
      ) : (
        <>
          <p className="mt-1 text-xs text-ink-3">
            Compares each scenario's first 10 runs after a change with what its last 10 runs before it (and their
            trend) predicted. Fatigue and warm-up also affect scores, so treat small differences as noise.
          </p>
          <ul className="mt-3 max-h-72 divide-y divide-line overflow-y-auto pr-1">
            {changes.map((c, i) => (
              <li key={c.at.getTime()} className="py-2">
                <button className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-1 text-left" onClick={() => setOpen(open === i ? null : i)}>
                  <span className="num text-sm text-ink-3">{fmtDate(c.at)}</span>
                  <span className="text-sm">
                    <span className="text-ink-3">{c.from}</span> → <span className="font-medium">{c.to}</span>
                  </span>
                  <span className="num ml-auto text-sm">
                    {c.effect === null ? (
                      <span className="text-ink-3">No scenario played on both sides</span>
                    ) : (
                      <>
                        <span className={c.effect >= 0.01 ? 'text-good' : c.effect <= -0.01 ? 'text-bad' : 'text-ink-2'}>
                          {c.effect >= 0.01 ? '↗' : c.effect <= -0.01 ? '↘' : '→'} {fmtChange(c.effect)}
                        </span>{' '}
                        <span className="text-ink-3">
                          median of {c.scenarios.length} scenario{c.scenarios.length === 1 ? '' : 's'}
                        </span>
                      </>
                    )}
                  </span>
                </button>
                {open === i && c.scenarios.length > 0 && (
                  <ul className="mt-2 space-y-0.5 pl-1">
                    {c.scenarios.map((s) => (
                      <li key={s.scenario} className="num flex justify-between gap-2 text-xs text-ink-2">
                        <span className="truncate">{s.scenario}</span>
                        <span>{fmtChange(s.change)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
