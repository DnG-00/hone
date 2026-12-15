import { ChevronDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { AIM_TYPES, scenarioAimTypes, settingsByAimType, SETTINGS_MIN_RUNS, type AimType, type SettingsRow } from '../lib/analysis';
import type { Benchmark } from '../lib/benchmark';
import { fmtDate, plural } from '../lib/format';
import { settingsChanges, settingsPeriods } from '../lib/insights';
import { cn } from '../lib/cn';
import type { Run } from '../lib/types';
import { Badge, Button, CardBody, InfoTip, Section, Segmented, Tooltip as Tip } from './ui';

const fmtChange = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;
const tone = (x: number) => (x >= 0.01 ? 'text-good' : x <= -0.01 ? 'text-bad' : 'text-ink-2');

type Group = AimType | 'All';

type Range = '3M' | '6M' | '1Y' | 'All';
const RANGES: { value: Range; label: string; days: number | null; phrase: string }[] = [
  { value: '3M', label: '3M', days: 91, phrase: 'in the last 3 months' },
  { value: '6M', label: '6M', days: 182, phrase: 'in the last 6 months' },
  { value: '1Y', label: '1Y', days: 365, phrase: 'in the last year' },
  { value: 'All', label: 'All time', days: null, phrase: '' },
];

/**
 * Sensitivity / FOV settings compared per aim type (Clicking, Tracking,
 * Switching), mapped from every imported benchmark's categories, plus the
 * history of switches underneath.
 */
export function SettingsCard({ runs: allRuns, benchmarks }: { runs: Run[]; benchmarks: Benchmark[] }) {
  // Defaults to a year: older settings say little about how you play now.
  const [range, setRange] = useState<Range>('1Y');
  const runs = useMemo(() => {
    const days = RANGES.find((r) => r.value === range)!.days;
    if (days === null) return allRuns;
    const cutoff = Date.now() - days * 864e5;
    return allRuns.filter((r) => r.playedAt.getTime() >= cutoff);
  }, [allRuns, range]);
  const types = useMemo(() => scenarioAimTypes(benchmarks), [benchmarks]);
  const table = useMemo(() => settingsByAimType(runs, types), [runs, types]);
  const groups = (['All', ...AIM_TYPES] as Group[]).filter((g) => table.has(g) && (g === 'All' || benchmarks.length > 0));
  const [group, setGroup] = useState<Group>('All');
  const rows = table.get(groups.includes(group) ? group : 'All') ?? [];
  const [showSwitches, setShowSwitches] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const active = groups.includes(group) ? group : 'All';
  const period = RANGES.find((r) => r.value === range)!.phrase;
  const groupRuns = rows.reduce((n, r) => n + r.runs, 0);
  const rated = rows.filter((r) => r.effect !== null).length;
  // A 3% floor keeps noise-sized differences from filling the bars.
  const scale = Math.max(0.03, ...rows.map((r) => Math.abs(r.effect ?? 0)));
  // Settings with too few runs to rate stay folded away (the current one always shows).
  const visible = rows.filter((r) => r.effect !== null || r.current);
  const shown = showAll ? rows : visible;
  const hidden = rows.length - visible.length;
  const scope = active === 'All' ? '' : ` ${active}`;
  return (
    <Section
      title="Sensitivity & FOV"
      description="How you score on each setting compared with your usual level on the same scenarios, so getting better over time isn't credited to newer settings."
      actions={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {groups.length > 1 && (
            <Segmented label="Aim type" value={group} onChange={setGroup} options={groups.map((g) => ({ value: g, label: g }))} />
          )}
          <Segmented label="Time range" value={range} onChange={setRange} options={RANGES} />
        </div>
      }
    >
      <CardBody className="space-y-3 pt-0">
        {groupRuns === 0 ? (
          <p className="text-sm text-ink-2">No{scope} runs {period || 'yet'}.</p>
        ) : rows.length <= 1 ? (
          <p className="text-sm text-ink-2">
            All {plural(groupRuns, `${scope.trimStart()} run`.trimStart())} {period && `${period} `}used the same settings:{' '}
            <span className="font-medium text-ink">{rows[0]?.setting ?? '—'}</span>.
          </p>
        ) : (
          rated === 0 && (
            <p className="text-sm text-ink-2">
              Not enough{scope} runs to compare settings yet. Each needs {SETTINGS_MIN_RUNS}+ runs over 2+ scenarios.
            </p>
          )
        )}
        <SensCurve rows={rows} scale={scale} />
        {rows.length > 1 && shown.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-left text-xs text-ink-3">
              <tr className="border-b border-line">
                <th className="py-2 pr-3 font-medium">Setting</th>
                <th className="py-2 pr-3 text-right font-medium">Runs</th>
                <th className="py-2 pr-3 font-medium">Used</th>
                <th className="py-2 font-medium">
                  <span className="inline-flex items-center gap-1">
                    Vs. your usual
                    <InfoTip>
                      For each scenario with 5+ runs, a trend line through all your scores gives what you'd expect to
                      score at that point, whatever settings you used. Each run is compared with that expectation. A
                      setting's figure is the median across its runs, so +2% means you scored about 2% above your
                      trend while on it. Rated once it has {SETTINGS_MIN_RUNS}+ runs over 2+ scenarios.
                    </InfoTip>
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <SettingRow key={r.setting} r={r} scale={scale} />
              ))}
            </tbody>
          </table>
        </div>
        )}
        {rows.length > 1 && hidden > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}>
            <ChevronDown className={cn('transition-transform', showAll && 'rotate-180')} />
            {showAll ? 'Hide settings with too few runs' : `${hidden} more with too few runs`}
          </Button>
        )}
        {rows.length > 1 && (
          <p className="text-xs text-ink-3">
            Shown once a setting has {SETTINGS_MIN_RUNS}+ runs over 2+ scenarios. Fatigue and warm-up also move scores, so
            treat differences under ~1% as noise.
          </p>
        )}
        {runs.length > 0 && <Switches runs={runs} open={showSwitches} onToggle={() => setShowSwitches((v) => !v)} />}
      </CardBody>
    </Section>
  );
}

/**
 * One bar per rated cm/360, lowest sensitivity on the left: shows at a glance
 * whether lower or higher sens suits you. Only when there are 3+ to compare.
 */
function SensCurve({ rows, scale }: { rows: SettingsRow[]; scale: number }) {
  const rated = rows.filter((r) => r.effect !== null && r.cm360 !== null);
  if (rated.length < 3) return null;
  return (
    <div className="rounded-ui bg-surface-2/50 px-3 pt-3 pb-2" role="img" aria-label="Score versus sensitivity">
      <div className="relative flex h-28 items-stretch gap-1.5">
        <span className="absolute inset-x-0 top-1/2 h-px bg-line-strong" />
        {rated.map((r) => {
          const h = (Math.abs(r.effect!) / scale) * 50;
          return (
            <Tip key={r.setting} label={`${r.setting}: ${fmtChange(r.effect!)} · ${r.runs} runs`}>
              <span className="relative flex-1 cursor-default">
                <span
                  className={cn(
                    'absolute inset-x-0 rounded-sm',
                    r.effect! >= 0 ? 'bottom-1/2 bg-good' : 'top-1/2 bg-bad',
                    r.best && 'ring-2 ring-good ring-offset-1 ring-offset-surface',
                    r.current && 'outline-2 outline-offset-2 outline-accent',
                  )}
                  style={{ height: `${Math.max(h, 1)}%` }}
                />
              </span>
            </Tip>
          );
        })}
      </div>
      <div className="mt-1 flex gap-1.5 text-center text-[11px] text-ink-3">
        {rated.map((r) => (
          <span key={r.setting} className="num flex-1 truncate">
            {Math.round(r.cm360!)}
          </span>
        ))}
      </div>
      <p className="mt-0.5 text-center text-[11px] text-ink-3">cm/360 · above the line: better than usual</p>
    </div>
  );
}

function SettingRow({ r, scale }: { r: SettingsRow; scale: number }) {
  const w = r.effect === null ? 0 : (Math.abs(r.effect) / scale) * 50;
  return (
    <tr className={cn('border-b border-line last:border-0', r.effect === null && 'text-ink-3')}>
      <td className="py-2 pr-3">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className={cn('font-medium', r.effect !== null && 'text-ink')}>{r.setting}</span>
          {r.current && <Badge tone="accent">current</Badge>}
          {r.best && <Badge tone="good">best</Badge>}
        </span>
      </td>
      <td className="num py-2 pr-3 text-right">{r.runs}</td>
      <td className="num py-2 pr-3 whitespace-nowrap text-ink-2">
        {fmtDate(r.first)}
        {r.last.getTime() - r.first.getTime() > 864e5 && ` – ${fmtDate(r.last)}`}
      </td>
      <td className="py-2">
        {r.effect === null ? (
          <span className="text-xs">too few runs</span>
        ) : (
          <span className="flex items-center gap-2">
            <span className={cn('num w-14 text-right font-medium', tone(r.effect))}>{fmtChange(r.effect)}</span>
            {/* Diverging bar: centre is your usual level. */}
            <span className="relative h-2 w-32 rounded-full bg-surface-2">
              <span className="absolute inset-y-0 left-1/2 w-px bg-line-strong" />
              <span
                className={cn('absolute inset-y-0 rounded-full', r.effect >= 0 ? 'left-1/2 bg-good' : 'right-1/2 bg-bad')}
                style={{ width: `${w}%` }}
              />
            </span>
          </span>
        )}
      </td>
    </tr>
  );
}

/** Each switch between settings and how scores moved right after it. */
function Switches({ runs, open, onToggle }: { runs: Run[]; open: boolean; onToggle: () => void }) {
  const changes = useMemo(() => settingsChanges(settingsPeriods(runs)).reverse(), [runs]);
  const [expanded, setExpanded] = useState<number | null>(null);
  return (
    <div>
      <Button size="sm" variant="ghost" onClick={onToggle} aria-expanded={open}>
        <ChevronDown className={cn('transition-transform', open && 'rotate-180')} />
        {open ? 'Hide switches' : `Show switches (${changes.length})`}
      </Button>
      {open && (
        <>
          <p className="mt-2 text-xs text-ink-3">
            Each scenario's first 10 runs after a switch, against what its last 10 runs before it (and their trend) predicted.
          </p>
          <ul className="mt-2 max-h-72 divide-y divide-line overflow-y-auto pr-1">
            {changes.map((c, i) => (
              <li key={c.at.getTime()} className="py-2">
                <button
                  className="flex w-full cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-1 text-left"
                  onClick={() => setExpanded(expanded === i ? null : i)}
                >
                  <span className="num text-sm text-ink-3">{fmtDate(c.at)}</span>
                  <span className="text-sm">
                    <span className="text-ink-3">{c.from}</span> → <span className="font-medium">{c.to}</span>
                  </span>
                  <span className="num ml-auto text-sm">
                    {c.effect === null ? (
                      <span className="text-ink-3">No scenario played on both sides</span>
                    ) : (
                      <>
                        <span className={tone(c.effect)}>{fmtChange(c.effect)}</span>{' '}
                        <span className="text-ink-3">
                          median of {plural(c.scenarios.length, 'scenario')}
                        </span>
                      </>
                    )}
                  </span>
                </button>
                {expanded === i && c.scenarios.length > 0 && (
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
