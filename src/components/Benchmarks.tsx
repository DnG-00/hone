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
import { bestScores } from '../lib/rating';
import { useCurrentRank } from '../lib/sheetRank';
import { groupBy } from '../lib/stats';
import type { Run } from '../lib/types';
import { ExternalLink, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { Button, Heading, Input, PrivacyNote, Stat as Tile, useConfirm } from './ui';
import { CurrentRankTile } from './CurrentRankTile';
import { RankLabel } from './RankLabel';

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
        <Button className="ml-auto" variant={adding ? 'ghost' : 'secondary'} icon={adding ? <X /> : <Plus />} onClick={() => setAdding(!adding)}>
          {adding ? 'Cancel' : 'Add benchmark'}
        </Button>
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
        <Button variant="danger" disabled={busy} onClick={removeTabs}>
          Remove {missing.length === 1 ? 'tab' : 'tabs'}
        </Button>
        <Button disabled={busy} onClick={onDone}>
          Keep {missing.length === 1 ? 'it' : 'them'}
        </Button>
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
      <Input
        ref={input}
        defaultValue={value}
        autoFocus
        aria-label={buttonLabel}
        onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
        className="min-w-0 text-base font-normal"
      />
      <Button type="submit" variant="primary">
        Save
      </Button>
      <Button variant="ghost" onClick={() => setEditing(false)}>
        Cancel
      </Button>
      {value !== original && (
        <Button variant="ghost" onClick={() => onSave('').then(() => setEditing(false))}>
          Reset to “{original}”
        </Button>
      )}
    </form>
  );
}

function ImportCard() {
  return (
    <div className="mt-4 rounded-xl border border-line bg-surface shadow-xs p-6 sm:p-8">
      <Heading level="section">Import a benchmark</Heading>
      <p className="mt-2 text-ink-2">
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
      // Store first: `onMissing?.(await …)` would skip the store when there is no onMissing.
      const missing = await storeBenchmarks(imported);
      onMissing?.(missing);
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
        <Input
          type="url"
          required
          placeholder="https://docs.google.com/spreadsheets/d/…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          className="min-w-0 flex-1"
        />
        <Button type="submit" variant="primary" loading={state.busy}>
          {state.busy ? 'Importing…' : 'Import'}
        </Button>
      </div>
      {state.error && <p className="text-sm text-bad">{state.error}</p>}
      <p className="text-xs text-ink-3">The sheet must be shared as “Anyone with the link can view”. All tabs are imported.</p>
      <PrivacyNote title="Connects to Google" tone="caution">
        Importing and Refresh download the sheet from Google, so Google sees that request from your PC. Nothing about
        your runs or recordings is sent.
      </PrivacyNote>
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
  const confirm = useConfirm();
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
  const bests = useMemo(() => bestScores(runs), [runs]);
  const current = useCurrentRank(b, bests);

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
    if (!(await confirm({ title: `Remove “${sheetName(b)}”?`, body: 'All its tabs are removed. Your runs are not affected.', confirm: 'Remove', danger: true }))) return;
    await db.benchmarks.where('sheetId').equals(b.sheetId).delete();
    location.hash = href({ page: 'benchmarks' });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <div className="min-w-0">
          <Heading level="page">
            <EditableName
              key={b.sheetId}
              value={sheetName(b)}
              original={b.sheetTitle}
              onSave={(name) => renameSheet(b.sheetId, name)}
            />
          </Heading>
          <p className="text-sm text-ink-3">
            {tabs.length} {tabs.length === 1 ? 'tab' : 'tabs'} · imported {fmtDate(b.importedAt)}
          </p>
        </div>
        <div className="ml-auto flex gap-2">
          <Button asChild>
            <a href={`https://docs.google.com/spreadsheets/d/${b.sheetId}/edit#gid=${b.gid}`} target="_blank" rel="noreferrer">
              <ExternalLink /> Open sheet
            </a>
          </Button>
          <Button icon={<RefreshCw />} loading={busy} onClick={refresh}>
            {busy ? 'Refreshing…' : 'Refresh'}
          </Button>
          <Button variant="ghost" icon={<Trash2 />} className="hover:text-bad" onClick={remove}>
            Remove
          </Button>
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
    <div className="overflow-x-auto rounded-xl border border-line bg-surface shadow-xs">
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
                    <a href={href({ page: 'aimScenario', name: row.playedName })} className="hover:text-accent">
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

const nextRankIndex = (thresholds: (number | null)[], rank: number) =>
  thresholds.findIndex((t, i) => i > rank && t !== null);
