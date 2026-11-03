import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import {
  fetchBenchmarks,
  parseSheetUrl,
  rankStatus,
  scenarioKey,
  type Benchmark,
  type BenchmarkScenario,
  type CellColor,
} from '../lib/benchmark';
import { db } from '../lib/db';
import { fmtDate, fmtScore } from '../lib/format';
import { href } from '../lib/router';
import { groupBy } from '../lib/stats';
import type { Run } from '../lib/types';
import { btn, primary, secondary } from './ImportBar';
import { Tile } from './ScenarioList';

// Ordinal ramp for ranks (one hue, light -> dark). Steps 250-600 keep >= 2:1
// contrast on both the light and the dark surface.
const RAMP = ['#86b6ef', '#6da7ec', '#5598e7', '#3987e5', '#2a78d6', '#256abf', '#1c5cab', '#184f95'];
const rampColor = (i: number, n: number) => RAMP[n <= 1 ? RAMP.length - 1 : Math.round((i * (RAMP.length - 1)) / (n - 1))];

/**
 * A rank name in the sheet's own colours (as a pill), or with a swatch from
 * the fallback ramp when the sheet's colours are unknown.
 */
function RankLabel({ name, index, ranks, colors }: { name: string; index: number; ranks: string[]; colors?: (CellColor | null)[] }) {
  const c = colors?.[index];
  if (c) {
    return (
      <span className="inline-block rounded px-1.5 py-0.5 font-medium leading-tight" style={{ background: c.background, color: c.text }}>
        {name}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="inline-block size-2.5 rounded-sm" style={{ background: rampColor(index, ranks.length) }} />
      {name}
    </span>
  );
}

export function Benchmarks({ runs, selectedId }: { runs: Run[]; selectedId?: string }) {
  const benchmarks = useLiveQuery(() => db.benchmarks.toArray(), []);
  const [adding, setAdding] = useState(false);
  if (!benchmarks) return null;

  const selected = benchmarks.find((b) => b.id === selectedId) ?? benchmarks[0];
  if (!selected) return <ImportCard />;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {[...groupBy(benchmarks, (b) => b.sheetTitle)].map(([sheet, tabs]) => (
          <div key={sheet} className="flex flex-wrap items-center gap-1 rounded-md border border-line bg-surface p-0.5">
            {tabs.map((b) => (
              <a
                key={b.id}
                href={href({ page: 'benchmarks', id: b.id })}
                className={`rounded px-2.5 py-1 text-sm ${b.id === selected.id ? 'bg-surface-2 font-medium text-ink' : 'text-ink-3 hover:text-ink'}`}
              >
                {b.title}
              </a>
            ))}
          </div>
        ))}
        <button className={`${btn} ml-auto text-ink-3 hover:text-ink`} onClick={() => setAdding(!adding)}>
          {adding ? 'Cancel' : '+ Add benchmark'}
        </button>
      </div>
      {adding && <ImportForm onDone={() => setAdding(false)} />}
      <BenchmarkView benchmark={selected} runs={runs} />
    </section>
  );
}

function ImportCard() {
  return (
    <div className="mt-4 rounded-lg border border-line bg-surface p-6 sm:p-8">
      <h2 className="text-xl font-semibold">Import a benchmark</h2>
      <p className="mt-2 max-w-prose text-ink-2">
        Paste the link to a public benchmark spreadsheet (for example Viscose or Voltaic). Hone reads each tab's
        scenarios and rank scores and shows where your personal bests rank.
      </p>
      <div className="mt-4">
        <ImportForm />
      </div>
    </div>
  );
}

function ImportForm({ onDone }: { onDone?: () => void }) {
  const [url, setUrl] = useState('');
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState({ busy: true });
    try {
      const imported = await fetchBenchmarks(url.trim());
      await db.benchmarks.bulkPut(imported);
      setUrl('');
      setState({ busy: false });
      // Open the tab the link pointed at, if it was imported.
      const gid = parseSheetUrl(url)?.gid;
      const shown = imported.find((b) => b.gid === gid) ?? imported[0];
      location.hash = href({ page: 'benchmarks', id: shown.id });
      onDone?.();
    } catch (err) {
      setState({ busy: false, error: err instanceof Error ? err.message : String(err) });
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <input
          type="url"
          required
          placeholder="https://docs.google.com/spreadsheets/d/…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          className="min-w-0 flex-1 rounded-md border border-line bg-surface px-3 py-1.5 text-sm outline-none focus:border-accent"
        />
        <button className={primary} disabled={state.busy}>
          {state.busy ? 'Importing…' : 'Import'}
        </button>
      </div>
      {state.error && <p className="text-sm text-bad">{state.error}</p>}
      <p className="text-xs text-ink-3">The sheet must be shared as “Anyone with the link can view”. All tabs are imported.</p>
    </form>
  );
}

interface Row {
  scenario: BenchmarkScenario;
  pb: number | null;
  /** The scenario name as played (may differ in case/spacing from the sheet). */
  playedName: string | null;
  rank: number;
  progress: number;
  toNext: number | null;
}

function BenchmarkView({ benchmark: b, runs }: { benchmark: Benchmark; runs: Run[] }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const best = useMemo(() => {
    const m = new Map<string, { score: number; name: string }>();
    for (const r of runs) {
      const k = scenarioKey(r.scenario);
      const cur = m.get(k);
      if (!cur || r.score > cur.score) m.set(k, { score: r.score, name: r.scenario });
    }
    return m;
  }, [runs]);

  const rows: Row[] = b.scenarios.map((s) => {
    const played = best.get(scenarioKey(s.name));
    const pb = played?.score ?? null;
    const st = pb === null ? { rank: -1, progress: 0, toNext: null } : rankStatus(pb, s.thresholds);
    return { scenario: s, pb, playedName: played?.name ?? null, ...st };
  });
  const played = rows.filter((r) => r.pb !== null).length;
  const ranked = rows.filter((r) => r.rank >= 0).length;
  const top = Math.max(-1, ...rows.map((r) => r.rank));

  async function refresh() {
    setBusy(true);
    setError(undefined);
    try {
      await db.benchmarks.bulkPut(await fetchBenchmarks(b.sourceUrl));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirm(`Remove all tabs of “${b.sheetTitle}”?`)) return;
    await db.benchmarks.where('sheetId').equals(b.sheetId).delete();
    location.hash = href({ page: 'benchmarks' });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <div>
          <h2 className="text-2xl font-semibold">{b.title}</h2>
          <p className="text-sm text-ink-3">
            {b.sheetTitle} · imported {fmtDate(b.importedAt)}
          </p>
        </div>
        <div className="ml-auto flex gap-2">
          <a className={secondary} href={`https://docs.google.com/spreadsheets/d/${b.sheetId}/edit#gid=${b.gid}`} target="_blank" rel="noreferrer">
            Open sheet
          </a>
          <button className={secondary} disabled={busy} onClick={refresh}>
            {busy ? 'Refreshing…' : 'Refresh'}
          </button>
          <button className={`${btn} text-ink-3 hover:text-bad`} onClick={remove}>
            Remove
          </button>
        </div>
      </div>
      {error && <p className="text-sm text-bad">{error}</p>}

      <div className="grid grid-cols-3 gap-3">
        <Tile label="Played" value={`${played} / ${rows.length}`} />
        <Tile label="Ranked" value={`${ranked} / ${rows.length}`} />
        <Tile label="Highest rank" value={top >= 0 ? b.ranks[top] : '—'} />
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2" aria-label="Ranks">
        {b.ranks.map((r, i) => (
          <li key={r} className="flex items-center gap-1.5">
            <RankLabel name={r} index={i} ranks={b.ranks} colors={b.rankColors} /> <span className="text-ink-3">({rows.filter((x) => x.rank === i).length})</span>
          </li>
        ))}
      </ul>

      {[...groupBy(rows, (r) => r.scenario.category)].map(([category, list]) => (
        <CategoryTable key={category || '—'} category={category} rows={list} ranks={b.ranks} colors={b.rankColors} />
      ))}
    </div>
  );
}

function CategoryTable({
  category,
  rows,
  ranks,
  colors,
}: {
  category: string;
  rows: Row[];
  ranks: string[];
  colors?: (CellColor | null)[];
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full text-sm">
        <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-3">
          <tr>
            <th className="px-3 py-2 font-semibold text-ink-2">{category || 'Scenarios'}</th>
            <th className="px-3 py-2 text-right font-medium">PB</th>
            <th className="px-3 py-2 font-medium">Rank</th>
            <th className="hidden px-3 py-2 font-medium sm:table-cell">Next rank</th>
            {ranks.map((r, i) => (
              <th key={r} className="hidden px-2 py-2 text-right font-medium normal-case tracking-normal lg:table-cell">
                <RankLabel name={r} index={i} ranks={ranks} colors={colors} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="num">
          {rows.map((row, i) => {
            const s = row.scenario;
            const newSub = s.subcategory && (i === 0 || rows[i - 1].scenario.subcategory !== s.subcategory);
            return (
              <tr key={s.name + i} className={`border-line ${newSub && i > 0 ? 'border-t' : ''}`}>
                <td className="px-3 py-2">
                  {newSub && <div className="text-[11px] uppercase tracking-wide text-ink-3">{s.subcategory}</div>}
                  {row.playedName !== null ? (
                    <a href={href({ page: 'scenario', name: row.playedName })} className="hover:text-accent">
                      {s.name}
                    </a>
                  ) : (
                    <span className="text-ink-3">{s.name}</span>
                  )}
                </td>
                <td className="px-3 py-2 text-right font-semibold">{row.pb !== null ? fmtScore(row.pb) : '—'}</td>
                <td className="whitespace-nowrap px-3 py-2">
                  {row.rank >= 0 ? (
                    <RankLabel name={ranks[row.rank]} index={row.rank} ranks={ranks} colors={colors} />
                  ) : (
                    <span className="text-ink-3">{row.pb !== null ? 'Unranked' : 'Not played'}</span>
                  )}
                </td>
                <td className="hidden min-w-40 px-3 py-2 sm:table-cell">
                  {row.pb !== null && row.toNext !== null ? (
                    <div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                        <div className="h-full rounded-full bg-accent" style={{ width: `${row.progress * 100}%` }} />
                      </div>
                      <div className="mt-1 text-xs text-ink-3">
                        +{fmtScore(Math.ceil(row.toNext))} to {ranks[nextRankIndex(s.thresholds, row.rank)]}
                      </div>
                    </div>
                  ) : row.pb !== null ? (
                    <span className="text-xs text-good">Top rank</span>
                  ) : null}
                </td>
                {s.thresholds.map((t, j) => (
                  <td
                    key={j}
                    className={`hidden px-2 py-2 text-right lg:table-cell ${row.rank >= j && t !== null ? 'font-medium text-ink' : 'text-ink-3'}`}
                  >
                    {t !== null ? fmtScore(t) : ''}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const nextRankIndex = (thresholds: (number | null)[], rank: number) =>
  thresholds.findIndex((t, i) => i > rank && t !== null);
