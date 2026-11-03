import { useMemo, useState } from 'react';
import { fmtDate, fmtDuration, fmtPct, fmtTime } from '../lib/format';
import { groupSessions, mean, personalBestIds, sortByTime } from '../lib/stats';
import type { Run } from '../lib/types';
import { RunTable } from './ScenarioDetail';
import { WarmupCard } from './WarmupCard';

export function Sessions({ runs }: { runs: Run[] }) {
  const sessions = useMemo(() => groupSessions(runs), [runs]);
  const pbIds = useMemo(() => personalBestIds(runs), [runs]);
  // First play of a scenario is technically a PB; only count real improvements.
  const firstIds = useMemo(() => {
    const seen = new Set<string>();
    const ids = new Set<string>();
    for (const r of sortByTime(runs)) {
      if (!seen.has(r.scenario)) ids.add(r.id);
      seen.add(r.scenario);
    }
    return ids;
  }, [runs]);
  const [open, setOpen] = useState<string | null>(sessions[0]?.id ?? null);

  return (
    <section className="space-y-3">
      <WarmupCard runs={runs} sessions={sessions} />
      <p className="text-sm text-ink-3">Runs less than 30 minutes apart are grouped into one session.</p>
      {sessions.map((s) => {
        const isOpen = open === s.id;
        const pbs = s.runs.filter((r) => pbIds.has(r.id) && !firstIds.has(r.id)).length;
        const scenarios = new Set(s.runs.map((r) => r.scenario)).size;
        return (
          <div key={s.id} className="rounded-lg border border-line bg-surface">
            <button
              className="flex w-full flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-3 text-left"
              onClick={() => setOpen(isOpen ? null : s.id)}
              aria-expanded={isOpen}
            >
              <span className="font-medium">{fmtDate(s.start)}</span>
              <span className="num text-sm text-ink-3">
                {fmtTime(s.start)}–{fmtTime(s.end)} · {fmtDuration(s.end.getTime() - s.start.getTime())}
              </span>
              <span className="num ml-auto flex gap-4 text-sm text-ink-2">
                <span>{s.runs.length} runs</span>
                <span>{scenarios} scenarios</span>
                <span>{fmtPct(mean(s.runs.map((r) => r.accuracy)))} acc</span>
                {pbs > 0 && <span className="font-medium text-good">{pbs} PB{pbs > 1 ? 's' : ''}</span>}
                <span className="text-ink-3">{isOpen ? '▴' : '▾'}</span>
              </span>
            </button>
            {isOpen && (
              <div className="border-t border-line p-3">
                <RunTable runs={s.runs} pbIds={pbIds} showScenario />
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
