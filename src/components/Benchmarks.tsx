import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useRef, useState } from 'react';
import {
  fetchBenchmarks,
  keepLabels,
  missingTabs,
  parseSheetUrl,
  sheetName,
  tabNames,
  rankStatus,
  scenarioKey,
  type Benchmark,
  type BenchmarkScenario,
  type CellColor,
} from '../lib/benchmark';
import { db } from '../lib/db';
import { fmtDate, fmtScore } from '../lib/format';
import { href } from '../lib/router';
import { bestScores, currentRank, type CurrentRank } from '../lib/rating';
import { groupBy } from '../lib/stats';
import type { Run } from '../lib/types';
import { btn, primary, secondary } from './ImportBar';
import { RankLabel } from './RankLabel';
import { Tile } from './ScenarioList';

export function Benchmarks({ runs, selectedId }: { runs: Run[]; selectedId?: string }) {
  const benchmarks = useLiveQuery(() => db.benchmarks.toArray(), []);
  const [adding, setAdding] = useState(false);
  // Tabs a refresh/re-import no longer found in the sheet, awaiting the user's decision.
  const [missing, setMissing] = useState<Benchmark[]>([]);
  if (!benchmarks) return null;

  const selected = benchmarks.find((b) => b.id === selectedId) ?? benchmarks[0];
  if (!selected) return <ImportCard />;

  // One tab per imported spreadsheet; its sheets become sub-tabs.
  const sheets = [...groupBy(benchmarks, (b) => b.sheetId)];
  const tabs = sheets.find(([id]) => id === selected.sheetId)![1];
  const names = tabNames(tabs);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <nav className="flex flex-wrap gap-1 rounded-md border border-line bg-surface p-0.5" aria-label="Benchmarks">
          {sheets.map(([id, group]) => (
            <a
              key={id}
              href={href({ page: 'benchmarks', id: group[0].id })}
              aria-current={id === selected.sheetId ? 'page' : undefined}
              className={`rounded px-3 py-1 text-sm ${id === selected.sheetId ? 'bg-surface-2 font-medium text-ink' : 'text-ink-3 hover:text-ink'}`}
            >
              {sheetName(group[0])}
            </a>
          ))}
        </nav>
        <button className={`${btn} ml-auto text-ink-3 hover:text-ink`} onClick={() => setAdding(!adding)}>
          {adding ? 'Cancel' : '+ Add benchmark'}
        </button>
      </div>
      {adding && <ImportForm onDone={() => setAdding(false)} onMissing={setMissing} />}
      {missing.length > 0 && (
        <MissingTabsNotice
          missing={missing}
          names={tabNames(benchmarks.filter((b) => b.sheetId === missing[0].sheetId))}
          onDone={() => setMissing([])}
        />
      )}
      <BenchmarkView benchmark={selected} tabs={tabs} tabNames={names} runs={runs} onMissing={setMissing} />
    </section>
  );
}

/**
 * Store freshly imported tabs, keeping the user's renames. Returns stored tabs
 * the sheet no longer has; they are kept until the user decides.
 */
async function storeBenchmarks(imported: Benchmark[]): Promise<Benchmark[]> {
  const existing = await db.benchmarks.where('sheetId').equals(imported[0].sheetId).toArray();
  await db.benchmarks.bulkPut(keepLabels(imported, existing));
  return missingTabs(imported, existing);
}

/** Asks whether to remove tabs that are no longer in the sheet. */
function MissingTabsNotice({ missing, names, onDone }: { missing: Benchmark[]; names: Map<string, string>; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const list = missing.map((b) => `“${names.get(b.id) ?? b.title}”`).join(', ');

  async function removeTabs() {
    setBusy(true);
    await db.benchmarks.bulkDelete(missing.map((b) => b.id));
    // If the open tab was removed, go to the spreadsheet's first remaining tab.
    const current = decodeURIComponent(location.hash.split('/')[2] ?? '');
    if (missing.some((b) => b.id === current)) {
      const left = await db.benchmarks.where('sheetId').equals(missing[0].sheetId).first();
      location.hash = href({ page: 'benchmarks', id: left?.id });
    }
    onDone();
  }

  return (
    <div role="alert" className="rounded-lg border border-line border-l-4 border-l-accent bg-surface p-4">
      <p className="text-sm">
        <span className="font-medium">
          {missing.length === 1 ? 'This tab is' : `These ${missing.length} tabs are`} no longer in the sheet:
        </span>{' '}
        {list}.
      </p>
      <p className="mt-1 text-xs text-ink-3">
        The author may have deleted, replaced or reorganised {missing.length === 1 ? 'it' : 'them'}, or {missing.length === 1 ? 'it' : 'they'}{' '}
        couldn’t be read this time. Your runs aren’t affected either way.
      </p>
      <div className="mt-3 flex gap-2">
        <button className={primary} disabled={busy} onClick={removeTabs}>
          Remove {missing.length === 1 ? 'tab' : 'tabs'}
        </button>
        <button className={secondary} disabled={busy} onClick={onDone}>
          Keep {missing.length === 1 ? 'it' : 'them'}
        </button>
      </div>
    </div>
  );
}

async function renameSheet(sheetId: string, name: string) {
  await db.benchmarks.where('sheetId').equals(sheetId).modify({ sheetLabel: name || undefined });
}

async function renameTab(id: string, name: string) {
  await db.benchmarks.update(id, { label: name || undefined });
}

/**
 * Text that turns into an input when "Rename" is clicked. Enter saves,
 * Escape cancels; saving an empty name restores the original.
 */
function EditableName({
  value,
  original,
  onSave,
  className,
  buttonLabel = 'Rename',
  showValue = true,
}: {
  value: string;
  original: string;
  onSave: (name: string) => Promise<void>;
  className?: string;
  buttonLabel?: string;
  /** Show only the button until editing (when the name is visible elsewhere). */
  showValue?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function save() {
    const name = input.current?.value.trim() ?? '';
    await onSave(name === original ? '' : name);
    setEditing(false);
  }

  if (!editing) {
    return (
      <span className="group inline-flex items-baseline gap-2">
        {showValue && <span className={className}>{value}</span>}
        <button
          className="text-xs font-normal text-ink-3 hover:text-ink"
          onClick={() => setEditing(true)}
          title={value !== original ? `Original name: ${original}` : undefined}
        >
          {buttonLabel}
        </button>
      </span>
    );
  }

  return (
    <form
      className="inline-flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <input
        ref={input}
        defaultValue={value}
        autoFocus
        aria-label={buttonLabel}
        onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
        className="min-w-0 rounded-md border border-line bg-surface px-2 py-1 text-base outline-none focus:border-accent"
      />
      <button className={primary}>Save</button>
      <button type="button" className={`${btn} text-ink-3 hover:text-ink`} onClick={() => setEditing(false)}>
        Cancel
      </button>
      {value !== original && (
        <button type="button" className={`${btn} text-ink-3 hover:text-ink`} onClick={() => onSave('').then(() => setEditing(false))}>
          Reset to “{original}”
        </button>
      )}
    </form>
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

function ImportForm({ onDone, onMissing }: { onDone?: () => void; onMissing?: (tabs: Benchmark[]) => void }) {
  const [url, setUrl] = useState('');
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState({ busy: true });
    try {
      const imported = await fetchBenchmarks(url.trim());
      onMissing?.(await storeBenchmarks(imported));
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

function BenchmarkView({
  benchmark: b,
  tabs,
  tabNames: names,
  runs,
  onMissing,
}: {
  benchmark: Benchmark;
  tabs: Benchmark[];
  tabNames: Map<string, string>;
  runs: Run[];
  onMissing: (tabs: Benchmark[]) => void;
}) {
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
  const current = useMemo(() => currentRank(b, bestScores(runs)), [b, runs]);

  async function refresh() {
    setBusy(true);
    setError(undefined);
    try {
      onMissing(await storeBenchmarks(await fetchBenchmarks(b.sourceUrl)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirm(`Remove “${sheetName(b)}” and all its tabs?`)) return;
    await db.benchmarks.where('sheetId').equals(b.sheetId).delete();
    location.hash = href({ page: 'benchmarks' });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold">
            <EditableName
              key={b.sheetId}
              value={sheetName(b)}
              original={b.sheetTitle}
              onSave={(name) => renameSheet(b.sheetId, name)}
            />
          </h2>
          <p className="text-sm text-ink-3">
            {tabs.length} {tabs.length === 1 ? 'tab' : 'tabs'} · imported {fmtDate(b.importedAt)}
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

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line">
        {tabs.length > 1 && (
          <nav className="-mb-px flex flex-wrap" aria-label="Benchmark tabs">
            {tabs.map((t) => (
              <a
                key={t.id}
                href={href({ page: 'benchmarks', id: t.id })}
                aria-current={t.id === b.id ? 'page' : undefined}
                className={`border-b-2 px-3 py-2 text-sm ${t.id === b.id ? 'border-accent font-medium text-ink' : 'border-transparent text-ink-3 hover:text-ink'}`}
              >
                {names.get(t.id)}
              </a>
            ))}
          </nav>
        )}
        <span className="ml-auto pb-2 text-sm">
          <EditableName
            key={b.id}
            value={names.get(b.id) ?? b.title}
            original={tabNames(tabs.map((t) => (t.id === b.id ? { ...t, label: undefined } : t))).get(b.id) ?? b.title}
            onSave={(name) => renameTab(b.id, name)}
            buttonLabel="Rename tab"
            showValue={tabs.length === 1}
          />
        </span>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Tile label="Played" value={`${played} / ${rows.length}`} />
        <Tile label="Ranked" value={`${ranked} / ${rows.length}`} />
        <CurrentRankTile current={current} b={b} />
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
  // Rank and progress share one column, and threshold cells are compact, so
  // tabs with 8+ ranks fit the page width without scrolling.
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full text-sm">
        <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-3">
          <tr>
            <th className="px-3 py-2 font-semibold text-ink-2">{category || 'Scenarios'}</th>
            <th className="px-3 py-2 text-right font-medium">PB</th>
            <th className="px-3 py-2 font-medium">Rank</th>
            {ranks.map((r, i) => (
              <th key={r} className="hidden px-1.5 py-2 text-right text-[11px] font-medium normal-case tracking-normal lg:table-cell">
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
                <td className="w-40 px-3 py-2">
                  {row.rank >= 0 ? (
                    <RankLabel name={ranks[row.rank]} index={row.rank} ranks={ranks} colors={colors} />
                  ) : (
                    <span className="text-ink-3">{row.pb !== null ? 'Unranked' : 'Not played'}</span>
                  )}
                  {row.pb !== null && row.toNext !== null && (
                    <div className="mt-1.5">
                      <div className="h-1 overflow-hidden rounded-full bg-surface-2">
                        <div className="h-full rounded-full bg-accent" style={{ width: `${row.progress * 100}%` }} />
                      </div>
                      <div className="mt-0.5 whitespace-nowrap text-[11px] text-ink-3">
                        +{fmtScore(Math.ceil(row.toNext))} to {ranks[nextRankIndex(s.thresholds, row.rank)]}
                      </div>
                    </div>
                  )}
                  {row.pb !== null && row.toNext === null && <div className="mt-0.5 text-[11px] text-good">Top rank</div>}
                </td>
                {s.thresholds.map((t, j) => (
                  <td
                    key={j}
                    className={`hidden px-1.5 py-2 text-right text-xs lg:table-cell ${row.rank >= j && t !== null ? 'font-medium text-ink' : 'text-ink-3'}`}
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

/** The benchmark's own rank rule applied to your PBs (see `currentRank`). */
function CurrentRankTile({ current: c, b }: { current: CurrentRank; b: Benchmark }) {
  const next = c.rank + 1 < b.ranks.length ? c.rank + 1 : null;
  let detail: string;
  if (c.missing.length) {
    detail = `Needs a score in ${c.missing.length === 1 ? '' : 'each of '}${c.missing.slice(0, 3).join(', ')}${c.missing.length > 3 ? ` +${c.missing.length - 3} more` : ''}`;
  } else if (c.method === 'energy') {
    const nextPts = next !== null ? b.rankPoints?.[next] : null;
    detail = `Energy ${Math.floor(c.energy ?? 0)}${nextPts != null ? ` · ${b.ranks[next!]} at ${nextPts}` : ''}`;
  } else {
    detail =
      next === null
        ? 'Top rank in every subcategory'
        : `Lowest subcategory · ${c.belowNext} below ${b.ranks[next]}`;
  }
  return (
    <div
      className="rounded-lg border border-line bg-surface px-4 py-3"
      title={
        c.method === 'energy'
          ? 'Harmonic mean of your best energy per subcategory (Strafe excluded), as in Voltaic.'
          : 'The lowest rank you have reached across all subcategories; a rank needs a score in each.'
      }
    >
      <div className="text-xs uppercase tracking-wide text-ink-3">Current rank</div>
      <div className="mt-1 text-xl font-semibold">
        {c.rank >= 0 ? <RankLabel name={b.ranks[c.rank]} index={c.rank} ranks={b.ranks} colors={b.rankColors} /> : 'Unranked'}
      </div>
      <div className="num mt-0.5 truncate text-xs text-ink-3">{detail}</div>
    </div>
  );
}

const nextRankIndex = (thresholds: (number | null)[], rank: number) =>
  thresholds.findIndex((t, i) => i > rank && t !== null);
