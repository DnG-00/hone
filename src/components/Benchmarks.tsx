import { openUrl } from '@tauri-apps/plugin-opener';
import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import {
  fetchBenchmarks,
  keepLabels,
  missingTabs,
  parseSheetUrl,
  sheetName,
  tabNames,
  rankStatus,
  scenarioKey,
  summariseChanges,
  type Benchmark,
  type BenchmarkScenario,
  type CellColor,
} from '../lib/benchmark';
import { clearBenchmarkUpdate, dismissBenchmarkUpdate, usePendingUpdates, type PendingUpdate } from '../lib/benchmarkUpdates';
import { db } from '../lib/db';
import { isDesktop } from '../lib/desktop';
import { errorMessage, fmtDate, fmtScore, plural } from '../lib/format';
import { href } from '../lib/router';
import { bestScores } from '../lib/rating';
import { useCurrentRank } from '../lib/sheetRank';
import { groupBy } from '../lib/stats';
import type { Run } from '../lib/types';
import { ExternalLink, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { matchesSearch } from '../lib/search';
import { Button, Heading, Input, PageHeader, PrivacyNote, SearchInput, Select, Tooltip, useConfirm } from './ui';
import { BenchmarkPicker } from './BenchmarkPicker';
import { CurrentRankTile } from './CurrentRankTile';
import { RankLabel } from './RankLabel';

export function Benchmarks({ runs, selectedId }: { runs: Run[]; selectedId?: string }) {
  const benchmarks = useLiveQuery(() => db.benchmarks.toArray(), []);
  const [adding, setAdding] = useState(false);
  // Tabs a refresh/re-import no longer found in the sheet, awaiting the user's decision.
  const [missing, setMissing] = useState<Benchmark[]>([]);
  const pending = usePendingUpdates();
  if (!benchmarks) return null;

  const selected = benchmarks.find((b) => b.id === selectedId) ?? benchmarks[0];
  if (!selected) return <ImportCard />;

  const tabs = benchmarks.filter((x) => x.sheetId === selected.sheetId);

  return (
    <section className="space-y-4">
      <PageHeader
        title="Benchmarks"
        description="Your personal bests against each imported benchmark's rank scores."
        actions={
          <Button variant={adding ? 'ghost' : 'secondary'} icon={adding ? <X /> : <Plus />} onClick={() => setAdding(!adding)}>
            {adding ? 'Cancel' : 'Add benchmark'}
          </Button>
        }
      />
      {adding && <ImportForm onDone={() => setAdding(false)} onMissing={setMissing} />}
      {missing.length > 0 && (
        <MissingTabsNotice
          missing={missing}
          names={tabNames(benchmarks.filter((b) => b.sheetId === missing[0].sheetId))}
          onDone={() => setMissing([])}
        />
      )}
      <BenchmarkView benchmark={selected} benchmarks={benchmarks} tabs={tabs} runs={runs} onMissing={setMissing} pending={pending} />
    </section>
  );
}

/**
 * Store freshly imported tabs, keeping the user's renames. Returns stored tabs
 * the sheet no longer has; they are kept until the user decides.
 *
 * `refresh`: only update a benchmark that is still there. The download takes a
 * while; if it was removed meanwhile, storing it would bring it back.
 */
async function storeBenchmarks(imported: Benchmark[], refresh = false): Promise<Benchmark[]> {
  const missing = await db.transaction('rw', db.benchmarks, async () => {
    const existing = await db.benchmarks.where('sheetId').equals(imported[0].sheetId).toArray();
    if (refresh && existing.length === 0) return [];
    await db.benchmarks.bulkPut(keepLabels(imported, existing));
    return missingTabs(imported, existing);
  });
  // The stored copy now matches the sheet online: drop any "changed online" notice.
  await clearBenchmarkUpdate(imported[0].sheetId);
  return missing;
}

/** Tells the user the sheet changed online: what changed, Refresh to take it, or Dismiss. */
function UpdateNotice({
  update,
  busy,
  onRefresh,
  onDismiss,
}: {
  update: PendingUpdate;
  busy: boolean;
  onRefresh: () => void;
  onDismiss: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { summary, details } = summariseChanges(update.changes);
  return (
    <div role="status" className="rounded-lg border border-line border-l-4 border-l-accent bg-surface p-4">
      <p className="text-sm">
        <span className="font-medium">This sheet has changed online:</span> {summary}.
      </p>
      {details.length > 0 && (
        <>
          <button type="button" className="mt-1 text-xs font-medium text-accent hover:underline" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide changes' : 'Show changes'}
          </button>
          {open && (
            <ul className="num mt-2 max-h-48 space-y-0.5 overflow-y-auto text-xs text-ink-2">
              {details.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}
        </>
      )}
      <p className="mt-1 text-xs text-ink-3">Your ranks here still use the version you imported until you refresh.</p>
      <div className="mt-3 flex gap-2">
        <Button variant="primary" icon={<RefreshCw />} loading={busy} onClick={onRefresh}>
          Refresh
        </Button>
        <Button disabled={busy} onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </div>
  );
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
      setState({ busy: false, error: errorMessage(err) });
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
        Importing and Refresh download the sheet from Google, so Google sees that request from your PC. Hone also
        reads your imported sheets again when it starts (at most every 6 hours) to tell you when they change; turn
        that off in Settings → {isDesktop ? 'Games & folders' : 'Stats folder'}. Nothing about your runs or recordings
        is sent.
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
  benchmarks,
  tabs,
  runs,
  onMissing,
  pending,
}: {
  benchmark: Benchmark;
  benchmarks: Benchmark[];
  tabs: Benchmark[];
  runs: Run[];
  onMissing: (tabs: Benchmark[]) => void;
  /** Changes found online, by sheet id. */
  pending: Map<string, PendingUpdate>;
}) {
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();
  const [error, setError] = useState<string>();
  const names = tabNames(tabs);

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
  const categories = [...groupBy(rows, (r) => r.scenario.category)];
  const bests = useMemo(() => bestScores(runs), [runs]);
  const current = useCurrentRank(b, bests);
  // Subcategories (or categories without any) below the next rank: what holds the rank back.
  // Worked out by Hone's built-in method: hidden when the sheet's formulas rank you differently.
  const agrees = current.builtInRank === undefined || current.builtInRank === current.rank;
  const nextRank = agrees && current.rank >= 0 && current.rank + 1 < b.ranks.length ? b.ranks[current.rank + 1] : null;
  const holding = nextRank && current.belowNextSubs?.length ? { keys: new Set(current.belowNextSubs.map((s) => holdKey(s.category, s.name))), next: nextRank } : null;

  // The category shown (null: all) and whether only what holds the rank back is
  // shown, for this tab only: another tab starts unfiltered.
  const [filter, setFilter] = useState<{ tab: string; category: string | null; holding: boolean }>({ tab: b.id, category: null, holding: false });
  const mine = filter.tab === b.id;
  const category = mine && categories.some(([c]) => c === filter.category) ? filter.category : null;
  const onlyHolding = mine && filter.holding && holding !== null;
  const setCategory = (c: string | null) => setFilter({ tab: b.id, category: c, holding: onlyHolding });
  const setOnlyHolding = (on: boolean) => setFilter({ tab: b.id, category, holding: on });
  const [query, setQuery] = useState('');
  const [filterRow, filterRowWidth] = useWidth();
  // The chosen category, then what holds the rank back, then scenarios whose names match the search.
  const shown = (category === null ? categories : categories.filter(([c]) => c === category))
    .map(
      ([c, list]) =>
        [
          c,
          list.filter(
            (r) =>
              (!onlyHolding || holding.keys.has(holdKey(r.scenario.category, r.scenario.subcategory))) &&
              matchesSearch(r.scenario.name, query),
          ),
        ] as const,
    )
    .filter(([, list]) => list.length > 0);

  const update = pending.get(b.sheetId);

  async function refresh() {
    setBusy(true);
    setError(undefined);
    try {
      onMissing(await storeBenchmarks(await fetchBenchmarks(b.sourceUrl), true));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const sheetUrl = `https://docs.google.com/spreadsheets/d/${b.sheetId}/edit#gid=${b.gid}`;
  // The app's webview ignores new-window links: open it in the default browser instead.
  const openExternal = (e: MouseEvent) => {
    if (!isDesktop) return;
    e.preventDefault();
    void openUrl(sheetUrl);
  };

  async function remove() {
    if (!(await confirm({ title: `Remove “${sheetName(b)}”?`, body: 'All its tabs are removed. Your runs are not affected.', confirm: 'Remove', danger: true }))) return;
    await db.benchmarks.where('sheetId').equals(b.sheetId).delete();
    await clearBenchmarkUpdate(b.sheetId);
    location.hash = href({ page: 'benchmarks' });
  }

  return (
    <div className="space-y-4">
      <BenchmarkPicker
        benchmarks={benchmarks}
        selected={b}
        page="benchmarks"
        changed={new Set(pending.keys())}
        actions={
          <>
            <span className="num text-xs text-ink-3">
              {plural(tabs.length, 'tab')} · imported {fmtDate(b.importedAt)}
            </span>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <EditableName
                key={b.sheetId}
                value={sheetName(b)}
                original={b.sheetTitle}
                onSave={(name) => renameSheet(b.sheetId, name)}
                buttonLabel="Rename"
                showValue={false}
              />
              <Button asChild>
                <a href={sheetUrl} target="_blank" rel="noreferrer" onClick={openExternal}>
                  <ExternalLink /> Open sheet
                </a>
              </Button>
              <Button icon={<RefreshCw />} loading={busy} onClick={refresh}>
                {busy ? 'Refreshing…' : 'Refresh'}
              </Button>
              <Button variant="ghost" icon={<Trash2 />} className="hover:text-bad" onClick={remove} disabled={busy}>
                Remove
              </Button>
            </div>
          </>
        }
        tabTrailing={
          <EditableName
            key={b.id}
            value={names.get(b.id) ?? b.title}
            original={tabNames(tabs.map((t) => (t.id === b.id ? { ...t, label: undefined } : t))).get(b.id) ?? b.title}
            onSave={(name) => renameTab(b.id, name)}
            buttonLabel="Rename tab"
            showValue={tabs.length === 1}
          />
        }
      />
      {error && <p className="text-sm text-bad">{error}</p>}
      {update && <UpdateNotice key={update.hash} update={update} busy={busy} onRefresh={refresh} onDismiss={() => dismissBenchmarkUpdate(b.sheetId, update.hash)} />}

      <div className="flex flex-wrap items-center justify-between gap-x-10 gap-y-5 rounded-xl border border-line bg-surface px-6 py-5 shadow-xs">
        <CurrentRankTile current={current} b={b} hero />
        {/* Scenarios at each rank: one column per rank, count over its name, all on one row. */}
        <ul className="flex flex-wrap gap-x-2 gap-y-3 text-xs" aria-label="Scenarios at each rank">
          {b.ranks.map((r, i) => {
            const n = rows.filter((x) => x.rank === i).length;
            return (
              <li key={r} className="flex min-w-16 flex-col items-center gap-1.5">
                <span className={`num text-lg font-semibold ${n ? 'text-ink' : 'text-ink-3'}`}>{n}</span>
                <RankLabel name={r} index={i} ranks={b.ranks} colors={b.rankColors} />
              </li>
            );
          })}
        </ul>
      </div>

      <div className="space-y-2.5">
        <div ref={filterRow} className="relative flex flex-wrap items-start justify-between gap-3">
          {/* The holding toggle follows the category pills or dropdown, or stands alone with one category. */}
          {categories.length > 1 ? (
            <CategoryFilter
              categories={categories}
              value={category}
              onChange={setCategory}
              ranks={b.ranks}
              colors={b.rankColors}
              trailing={holding && <HoldingFilter count={holding.keys.size} next={holding.next} on={onlyHolding} onChange={setOnlyHolding} />}
              rowWidth={filterRowWidth}
            />
          ) : holding ? (
            <HoldingFilter count={holding.keys.size} next={holding.next} on={onlyHolding} onChange={setOnlyHolding} />
          ) : (
            <span />
          )}
          <SearchInput value={query} onChange={setQuery} placeholder="Search scenarios" className="w-64 max-w-full" />
        </div>
        {holding && (
          <p className="flex items-center gap-2 text-sm text-ink-2">
            <span className="h-5 w-[3px] rounded-full bg-warn" aria-hidden />
            Below {holding.next}: these subcategories keep you from ranking up
          </p>
        )}
      </div>
      {shown.length === 0 && (
        <div className="rounded-xl border border-dashed border-line-strong px-6 py-8 text-center text-sm text-ink-3">
          {query.trim()
            ? `No scenarios match “${query.trim()}”${
                category !== null && onlyHolding
                  ? ` among the subcategories holding you back in ${category || 'this category'}`
                  : category !== null
                    ? ` in ${category || 'this category'}`
                    : onlyHolding
                      ? ' among the subcategories holding you back'
                      : ''
              }.`
            : `Nothing in ${category || 'this category'} is holding you back from ${holding?.next ?? 'the next rank'}.`}
          {(category !== null || onlyHolding) && (
            <Button size="sm" variant="ghost" className="ml-2" onClick={() => setFilter({ tab: b.id, category: null, holding: false })}>
              Show all
            </Button>
          )}
        </div>
      )}
      {shown.map(([category, list]) => (
        <CategoryTable key={category || '—'} category={category} rows={list} ranks={b.ranks} colors={b.rankColors} holding={holding} />
      ))}
    </div>
  );
}

/**
 * Toggle: show only the subcategories below the next rank, the ones holding the
 * overall rank back. Warning-coloured, like the bar marking them in the tables.
 */
function HoldingFilter({ count, next, on, onChange }: { count: number; next: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <Tooltip label={`Show only the ${count === 1 ? 'subcategory' : 'subcategories'} below ${next}: raise ${count === 1 ? 'it' : 'them'} to rank up`}>
      <button
        type="button"
        aria-pressed={on}
        onClick={() => onChange(!on)}
        className={`flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-sm transition-colors ${
          on ? 'border-warn bg-warn/15 text-ink' : 'border-warn/40 text-warn hover:border-warn'
        }`}
      >
        Holding you back
        <span className="num rounded-full bg-warn/20 px-1.5 text-[11px] font-semibold text-warn">{count}</span>
      </button>
    </Tooltip>
  );
}

/** Search box width beside the filters (`w-64`) and the gap between them (`gap-3`). */
const SEARCH_PX = 256;
const ROW_GAP_PX = 12;
const ALL_CATEGORIES = '\u0000all';

/**
 * Show one category's table, or all of them. Pills under the benchmark's tabs,
 * each with the category's lowest rank (the one holding it back), while they
 * fit on one line beside the search box (`rowWidth`); otherwise a dropdown, so
 * many or long categories never take several lines. `trailing` (the holding
 * toggle) follows either.
 */
function CategoryFilter({
  categories,
  value,
  onChange,
  ranks,
  colors,
  trailing,
  rowWidth,
}: {
  categories: [string, Row[]][];
  value: string | null;
  onChange: (category: string | null) => void;
  ranks: string[];
  colors?: (CellColor | null)[];
  /** After the pills or dropdown, on the same line (the holding toggle). */
  trailing?: ReactNode;
  /** Width of the row the filters share with the search box (0 until measured). */
  rowWidth: number;
}) {
  const lowest = (list: Row[]) => {
    const played = list.filter((r) => r.pb !== null);
    const low = played.length ? Math.min(...played.map((r) => r.rank)) : -1;
    return low >= 0 ? low : null;
  };
  const pill = (on: boolean) =>
    `flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-sm transition-colors ${
      on ? 'border-accent bg-accent/15 text-ink' : 'border-line text-ink-2 hover:border-line-strong hover:text-ink'
    }`;
  const pills = (
    <>
      <button type="button" aria-pressed={value === null} className={pill(value === null)} onClick={() => onChange(null)}>
        All
      </button>
      {categories.map(([category, list]) => {
        const low = lowest(list);
        return (
          <button key={category || '—'} type="button" aria-pressed={value === category} className={pill(value === category)} onClick={() => onChange(category)}>
            {category || 'Scenarios'}
            {low !== null && (
              <span className="text-[11px]">
                <RankLabel name={ranks[low]} index={low} ranks={ranks} colors={colors} />
              </span>
            )}
          </button>
        );
      })}
      {trailing}
    </>
  );

  // The pills' width on one line, measured from an invisible copy (`w-max`, so the row can't squeeze it).
  const [measure, natural] = useWidth();
  // Unmeasured: pills. A row too narrow for even the search box beside them stacks it, so the full width counts.
  const room = rowWidth < SEARCH_PX * 2 ? rowWidth : rowWidth - SEARCH_PX - ROW_GAP_PX;
  const fits = !rowWidth || !natural || natural <= room;

  return (
    <>
      {/* Clipped to nothing, so the copy can't widen the page (it would add a scrollbar). */}
      <div aria-hidden inert className="pointer-events-none invisible absolute top-0 left-0 size-0 overflow-hidden">
        <div ref={measure} className="flex w-max gap-2">
          {pills}
        </div>
      </div>
      {fits ? (
        // Wraps rather than squeezing a pill, should the measurement ever be off.
        <div role="group" aria-label="Filter scenarios" className="flex flex-wrap gap-2">
          {pills}
        </div>
      ) : (
        <div role="group" aria-label="Filter scenarios" className="flex max-w-full flex-wrap items-center gap-2">
          <Select
            aria-label="Category"
            className="w-64 max-w-full"
            value={value ?? ALL_CATEGORIES}
            onChange={(v) => onChange(v === ALL_CATEGORIES ? null : v)}
            options={[
              { value: ALL_CATEGORIES, label: 'All categories' },
              ...categories.map(([category, list]) => {
                const low = lowest(list);
                return { value: category, label: `${category || 'Scenarios'}${low !== null ? ` · ${ranks[low]}` : ''}` };
              }),
            ]}
          />
          {trailing}
        </div>
      )}
    </>
  );
}

/**
 * Identifies a subcategory within its category (or a category without any):
 * sheets reuse subcategory names, e.g. "Speed" under both Reactive Tracking
 * and Flick Tech, so the name alone would mark both.
 */
const holdKey = (category: string, sub: string | undefined) => `${category}\u0000${sub || category}`;

/** Column widths (px) of the category tables: the scenario name keeps at least NAME_MIN_PX. */
const NAME_MIN_PX = 240;
const PB_PX = 96; // w-24
const RANK_PX = 176; // w-44
const THRESHOLD_PX = 80; // w-20

/** Width of an element (0 until measured). */
function useWidth() {
  const [width, setWidth] = useState(0);
  // A callback ref, not an effect run once: it follows the element whenever
  // React attaches a new one (a remount, a changed layout, a hot reload), where
  // an effect would keep watching the old, detached element and stay at 0.
  const ref = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

function CategoryTable({
  category,
  rows,
  ranks,
  colors,
  holding,
}: {
  category: string;
  rows: Row[];
  ranks: string[];
  colors?: (CellColor | null)[];
  /** Subcategories below the next rank (by `holdKey`), marked: they hold the overall rank back. */
  holding?: { keys: Set<string>; next: string } | null;
}) {
  const held = (sub: string | undefined) => !!holding?.keys.has(holdKey(category, sub));
  const tag = holding && (
    <span
      className="ml-2 inline-block whitespace-nowrap rounded bg-warn/15 px-1.5 py-0.5 align-middle text-[10px] font-semibold normal-case tracking-normal text-warn"
      title={`Below ${holding.next}: raise it to raise your rank`}
    >
      Below {holding.next}
    </span>
  );
  // Rank and progress share one column, and threshold cells are compact, so
  // tabs with 8+ ranks fit a wide page without scrolling. The threshold columns
  // only show when the table is wide enough for them and a readable scenario
  // name (measured, not the window: the sidebar takes part of it); narrower, the
  // rank column's "+N to <rank>" stands in for them. Fixed column widths (the
  // scenario column takes the rest) line up every category's table; grid lines
  // between every row and column.
  const [box, width] = useWidth();
  const thresholds = width >= NAME_MIN_PX + PB_PX + RANK_PX + ranks.length * THRESHOLD_PX;
  return (
    <div ref={box} className="overflow-x-auto rounded-xl border border-line bg-surface shadow-xs">
      <table className="w-full min-w-[32rem] table-fixed border-collapse text-sm [&_td]:border-line [&_th]:border-line [&_tr>*+*]:border-l">
        <colgroup>
          <col />
          <col className="w-24" />
          <col className="w-44" />
          {thresholds && ranks.map((r) => <col key={r} className="w-20" />)}
        </colgroup>
        <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-3">
          <tr>
            <th className="px-3 py-2 font-semibold text-ink-2">
              {category || 'Scenarios'}
              {!rows.some((r) => r.scenario.subcategory) && held(undefined) && tag}
            </th>
            <th className="px-3 py-2 text-right font-medium">PB</th>
            <th className="px-3 py-2 font-medium">Rank</th>
            {thresholds &&
              ranks.map((r, i) => (
                <th key={r} className="px-1.5 py-2 text-center text-[11px] font-medium normal-case tracking-normal">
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
              <tr key={s.name + i} className={`border-t ${newSub && i > 0 ? 'border-line-strong' : 'border-line'}`}>
                <td className={`px-3 py-2 ${held(s.subcategory) ? 'shadow-[inset_3px_0_0_var(--warn)]' : ''}`}>
                  {newSub && (
                    <div className="text-[11px] uppercase tracking-wide text-ink-3">
                      {s.subcategory}
                      {held(s.subcategory) && tag}
                    </div>
                  )}
                  {/* Aim analysis needs recordings: desktop only. */}
                  {row.playedName !== null && isDesktop ? (
                    <a href={href({ page: 'aimScenario', name: row.playedName })} className="hover:text-accent">
                      {s.name}
                    </a>
                  ) : row.playedName !== null ? (
                    s.name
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
                {thresholds &&
                  s.thresholds.map((t, j) => (
                    <td key={j} className={`px-1.5 py-2 text-center text-xs ${row.rank >= j && t !== null ? 'font-medium text-ink' : 'text-ink-3'}`}>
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
