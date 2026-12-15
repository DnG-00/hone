// Benchmarks imported from public Google Sheets (Viscose, Voltaic, ...).
//
// A benchmark tab is laid out as: category | subcategory | scenario | ... |
// one threshold column per rank | (blank column) | reference players' scores.
// Category cells are merged, so blank means "same as the row above".
import Papa from 'papaparse';
import type { FormulaModel } from './sheetFormulas';
import { errorMessage, fmtScore, plural } from './format';

export interface BenchmarkScenario {
  category: string;
  subcategory: string;
  name: string;
  /** Score needed for each rank, in rank order (null when the cell is empty). */
  thresholds: (number | null)[];
  /** Scores of the reference players named in `Benchmark.references`. */
  references: (number | null)[];
}

export interface Benchmark {
  /** `${sheetId}:${gid}` */
  id: string;
  sheetId: string;
  gid: string;
  /** Tab title, e.g. "Viscose Hard Scenarios". */
  title: string;
  /** Spreadsheet title, e.g. "Viscose Benchmarks Beta". */
  sheetTitle: string;
  /** User's name for the whole spreadsheet (shared by all its tabs). */
  sheetLabel?: string;
  /** User's name for this tab. */
  label?: string;
  sourceUrl: string;
  importedAt: Date;
  ranks: string[];
  /** Points each rank is worth, when the sheet lists them (Voltaic energy). */
  rankPoints?: (number | null)[];
  /**
   * Energy sheets only: the previous difficulty's top-rank energy (where energy
   * below this tab's first rank starts from) and the energy cap (the next
   * difficulty's first rank, or this tab's top rank on the hardest tab).
   * Worked out from the sheet's other tabs at import.
   */
  energyFloor?: number;
  energyCap?: number;
  /** The tab's name in the spreadsheet (needed to find it in the .xlsx export). */
  tabName?: string;
  /** The sheet's own rank formulas, read from its .xlsx export at import. */
  formula?: FormulaModel;
  /** Why the sheet's formulas couldn't be used, if they couldn't. */
  formulaError?: string;
  /** Each rank's colours as used in the sheet's header (null if not found). */
  rankColors?: (CellColor | null)[];
  references: string[];
  scenarios: BenchmarkScenario[];
}

export interface CellColor {
  background: string;
  text: string;
}

export type ParsedTab = Pick<Benchmark, 'ranks' | 'rankPoints' | 'references' | 'scenarios'> & { title: string | null };

// ---- Parsing -----------------------------------------------------------------

/** "7,100" -> 7100; anything that is not a plain number (e.g. "0%") -> null. */
export function parseNumber(cell: string | undefined): number | null {
  const s = (cell ?? '').replace(/[,\s]/g, '');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** Header rows fetched on their own (see `parseBenchmarkRows`). */
export interface HeaderRows {
  /** The row containing "Scenario". */
  row: string[];
  /** The row above it, where some sheets (Voltaic) put the rank names. */
  above?: string[];
}

/**
 * Parse the rows of one benchmark tab. Returns null when the tab does not look
 * like a benchmark (no "Scenario" header or no rank columns).
 *
 * Rank names are read from the header row (Viscose: "Wool", "Linen", ...). When
 * a header cell is a number and the cell above it is text, the text is the rank
 * name and the number its points (Voltaic: "Platinum" over 500 energy).
 *
 * @param headers The header row(s) fetched on their own. Google's CSV export
 *   blanks text cells in mostly-numeric columns, which drops the rank names.
 */
export function parseBenchmarkRows(rows: string[][], headers?: HeaderRows): ParsedTab | null {
  const h = rows.findIndex((r) => r.some((c) => clean(c).toLowerCase() === 'scenario'));
  if (h < 0) return null;
  const scenarioCol = rows[h].findIndex((c) => clean(c).toLowerCase() === 'scenario');
  const header = (headers?.row ?? rows[h]).map(clean);
  const above = (headers?.above ?? (h > 0 ? rows[h - 1] : [])).map(clean);
  const body = rows.slice(h + 1).filter((r) => clean(r[scenarioCol]));
  if (!body.length) return null;

  const width = Math.max(...rows.map((r) => r.length), header.length);
  const isNumericCol = (c: number) => body.filter((r) => parseNumber(r[c]) !== null).length >= body.length / 2;

  // Each column's name, and its points when the header holds a number.
  const names = Array.from({ length: width }, (_, c) => {
    const own = header[c] ?? '';
    const points = parseNumber(own);
    if (points === null) return { name: own, points: null };
    const top = above[c] ?? '';
    return top && parseNumber(top) === null ? { name: top, points } : { name: '', points: null };
  });

  // Columns the player fills in themselves, not rank thresholds.
  const isPlayerCol = (name: string) =>
    /high ?score|avg ?score|average|progress|personal best|^pb$|energy|points|unranked|^\d*%?$/i.test(name);
  const usable = (c: number) => names[c].name !== '' && !isPlayerCol(names[c].name) && isNumericCol(c);

  // Ranks: the first run of usable columns after the scenario column.
  // References: usable columns after that run (past the gap).
  const rankCols: number[] = [];
  const refCols: number[] = [];
  let c = scenarioCol + 1;
  while (c < width && !usable(c)) c++;
  while (c < width && usable(c)) rankCols.push(c++);
  for (; c < width; c++) if (usable(c)) refCols.push(c);
  if (!rankCols.length) return null;

  let category = '';
  let subcategory = '';
  const scenarios: BenchmarkScenario[] = [];
  for (const r of rows.slice(h + 1)) {
    if (scenarioCol >= 2 && clean(r[0])) {
      category = clean(r[0]);
      subcategory = '';
    }
    const sub = scenarioCol >= 2 ? clean(r[1]) : scenarioCol === 1 ? clean(r[0]) : '';
    if (sub) subcategory = sub;
    const name = clean(r[scenarioCol]);
    if (!name) continue;
    const thresholds = rankCols.map((c) => parseNumber(r[c]));
    if (thresholds.every((t) => t === null)) continue;
    scenarios.push({ category, subcategory, name, thresholds, references: refCols.map((c) => parseNumber(r[c])) });
  }

  const title = h > 0 ? clean(rows[0].find((c) => clean(c))) || null : null;
  const rankPoints = rankCols.map((c) => names[c].points);
  return {
    title,
    ranks: rankCols.map((c) => names[c].name),
    rankPoints: rankPoints.some((p) => p !== null) ? rankPoints : undefined,
    references: refCols.map((c) => names[c].name),
    scenarios,
  };
}

/**
 * Find the colours of the header cells named `names` in a sheet's HTML view
 * (htmlview/sheet). Cells are styled through classes like
 * `.ritz .waffle .s7{background-color:#f1eceb;...;color:#928583;...}`.
 */
export function parseCellColors(html: string, names: string[]): (CellColor | null)[] {
  const styles = new Map<string, string>();
  for (const m of html.matchAll(/\.ritz \.waffle \.(s\d+)\{([^}]*)\}/g)) styles.set(m[1], m[2]);
  const cells: { text: string; cls: string }[] = [];
  for (const m of html.matchAll(/<td\b[^>]*class="(s\d+)"[^>]*>(.*?)<\/td>/gs)) {
    cells.push({ cls: m[1], text: clean(decodeBasicEntities(m[2].replace(/<[^>]+>/g, ''))) });
  }
  return names.map((name) => {
    const style = styles.get(cells.find((c) => c.text === clean(name))?.cls ?? '');
    const background = /background-color:\s*(#[0-9a-f]{3,8})/i.exec(style ?? '')?.[1];
    const text = /(?:^|;)\s*color:\s*(#[0-9a-f]{3,8})/i.exec(style ?? '')?.[1];
    return background && text ? { background, text } : null;
  });
}

function decodeBasicEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

// ---- Names -------------------------------------------------------------------

/** The spreadsheet's display name: the user's rename, else its title. */
export const sheetName = (b: Benchmark) => b.sheetLabel || b.sheetTitle;

/**
 * Display names for the tabs of one spreadsheet. Words shared by the start or
 * end of every tab title are dropped ("Viscose Easier Scenarios", "Viscose Hard
 * Scenarios" -> "Easier", "Hard"); a user's rename always wins.
 */
export function tabNames(tabs: Benchmark[]): Map<string, string> {
  const words = tabs.map((t) => t.title.split(/\s+/).filter(Boolean));
  let head = 0;
  let tail = 0;
  if (tabs.length > 1) {
    const min = Math.min(...words.map((w) => w.length));
    const same = (pick: (w: string[]) => string) => words.every((w) => pick(w).toLowerCase() === pick(words[0]).toLowerCase());
    while (head < min - 1 && same((w) => w[head])) head++;
    while (tail < min - 1 - head && same((w) => w[w.length - 1 - tail])) tail++;
  }
  return new Map(
    tabs.map((t, i) => [t.id, t.label || words[i].slice(head, words[i].length - tail).join(' ') || t.title]),
  );
}

/**
 * Stored tabs of the same spreadsheet that a fresh import no longer contains
 * (deleted or replaced in the sheet, or no longer readable as a benchmark).
 */
export function missingTabs(imported: Benchmark[], existing: Benchmark[]): Benchmark[] {
  const ids = new Set(imported.map((b) => b.id));
  const sheets = new Set(imported.map((b) => b.sheetId));
  return existing.filter((b) => sheets.has(b.sheetId) && !ids.has(b.id));
}

/** Keep the user's renames when a re-import replaces stored benchmarks. */
export function keepLabels(imported: Benchmark[], existing: Benchmark[]): Benchmark[] {
  const byId = new Map(existing.map((b) => [b.id, b]));
  const sheetLabels = new Map(existing.filter((b) => b.sheetLabel).map((b) => [b.sheetId, b.sheetLabel]));
  return imported.map((b) => ({
    ...b,
    sheetLabel: sheetLabels.get(b.sheetId) ?? b.sheetLabel,
    label: byId.get(b.id)?.label ?? b.label,
  }));
}

// ---- Ranking -----------------------------------------------------------------

export interface RankStatus {
  /** Index into `ranks` of the highest rank reached, or -1. */
  rank: number;
  /** Progress from the current rank to the next, 0..1 (1 at the top rank). */
  progress: number;
  /** Score still needed for the next rank, or null at the top rank. */
  toNext: number | null;
}

export function rankStatus(score: number, thresholds: (number | null)[]): RankStatus {
  let rank = -1;
  thresholds.forEach((t, i) => {
    if (t !== null && score >= t) rank = i;
  });
  const next = thresholds.slice(rank + 1).find((t): t is number => t !== null);
  if (next === undefined) return { rank, progress: 1, toNext: null };
  const prev = rank >= 0 ? (thresholds[rank] ?? 0) : 0;
  const progress = next > prev ? Math.min(1, Math.max(0, (score - prev) / (next - prev))) : 0;
  return { rank, progress, toNext: next - score };
}

/** Normalise a scenario name for matching sheet names to played scenarios. */
export const scenarioKey = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase();

// ---- Google Sheets -----------------------------------------------------------

export function parseSheetUrl(url: string): { sheetId: string; gid: string | null } | null {
  const m = /docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]+)/.exec(url);
  if (!m) return null;
  const gid = /[#?&]gid=(\d+)/.exec(url)?.[1] ?? null;
  return { sheetId: m[1], gid };
}

const sheetBase = (id: string) => `https://docs.google.com/spreadsheets/d/${id}`;

async function fetchCsv(sheetId: string, gid: string, range?: string): Promise<string[][]> {
  const url = `${sheetBase(sheetId)}/gviz/tq?tqx=out:csv&gid=${gid}${range ? `&range=${range}` : ''}`;
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    // fetch only throws when no response got through: offline, or blocked (by an extension, a firewall or CORS).
    throw new Error('Could not reach Google Sheets. Check your connection; an ad or privacy blocker may be blocking docs.google.com.');
  }
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('csv')) {
    throw new Error('Could not read the sheet. Is it shared as “Anyone with the link can view”?');
  }
  return Papa.parse<string[]>(await res.text(), { skipEmptyLines: false }).data;
}

/** Spreadsheet title and tabs, read from the public HTML view. */
export async function fetchSheetInfo(sheetId: string): Promise<{ title: string; tabs: { name: string; gid: string }[] }> {
  try {
    const html = await (await fetch(`${sheetBase(sheetId)}/htmlview`)).text();
    const raw = /<title>(.*?)<\/title>/.exec(html)?.[1] ?? '';
    const title = decodeEntities(raw)
      .replace(/ - Google (Drive|Sheets)$/, '')
      .replace(/\s*\([^)]*\)\s*$/, '')
      .trim();
    const tabs = [...html.matchAll(/\{name: "((?:[^"\\]|\\.)*)", pageUrl: "[^"]*", gid: "(\d+)"/g)].map((m) => ({
      name: JSON.parse(`"${m[1]}"`) as string,
      gid: m[2],
    }));
    return { title: title || 'Benchmark', tabs };
  } catch {
    return { title: 'Benchmark', tabs: [] };
  }
}

function decodeEntities(s: string): string {
  const el = document.createElement('textarea');
  el.innerHTML = s;
  return el.value;
}

/**
 * Energy sheets (Voltaic) chain their difficulties: energy below a tab's first
 * rank starts from the previous tab's top energy, and energy is capped at the
 * next tab's first rank (the hardest tab caps at its own top rank).
 */
export function linkEnergyTabs(tabs: Benchmark[]): void {
  const energy = tabs
    .filter((t) => t.rankPoints?.length && t.rankPoints.every((p) => p !== null))
    .sort((a, b) => a.rankPoints![0]! - b.rankPoints![0]!);
  energy.forEach((t, i) => {
    const pts = t.rankPoints as number[];
    const prev = energy[i - 1]?.rankPoints as number[] | undefined;
    const next = energy[i + 1]?.rankPoints as number[] | undefined;
    t.energyFloor = prev ? prev[prev.length - 1] : undefined;
    t.energyCap = next ? next[0] : pts[pts.length - 1];
  });
}

/** Values of a range in a public sheet, for IMPORTRANGE (numbers parsed, blanks as null). */
async function fetchRange(url: string, range: string): Promise<(string | number | null)[][]> {
  const id = /\/d\/([A-Za-z0-9_-]+)/.exec(url)?.[1];
  if (!id) throw new Error('Not a Google Sheets link');
  const [sheet, a1] = range.includes('!') ? range.split('!') : ['', range];
  const q = `${sheetBase(id)}/gviz/tq?tqx=out:csv&headers=0${sheet ? `&sheet=${encodeURIComponent(sheet.replace(/^'|'$/g, ''))}` : ''}&range=${a1}`;
  const res = await fetch(q);
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('csv')) throw new Error('Range not readable');
  return Papa.parse<string[]>((await res.text()).trim()).data.map((row) =>
    row.map((c) => (c === '' ? null : parseNumber(c) ?? c)),
  );
}

/**
 * Read the sheet's own formulas from its .xlsx export and attach, per tab, the
 * cells its rank depends on. Failures are recorded, not thrown: ranks then use
 * Hone's built-in method for that benchmark.
 */
async function attachFormulas(sheetId: string, tabs: Benchmark[]): Promise<void> {
  try {
    const { readXlsx, buildFormulaModel } = await import('./sheetFormulas');
    const res = await fetch(`${sheetBase(sheetId)}/export?format=xlsx`);
    if (!res.ok) throw new Error(`download failed (${res.status})`);
    const book = readXlsx(new Uint8Array(await res.arrayBuffer()));
    for (const t of tabs) {
      if (!t.tabName) {
        t.formulaError = 'tab name unknown';
        continue;
      }
      try {
        const model = await buildFormulaModel(book, t.tabName, t.scenarios.map((s) => s.name), t.ranks, fetchRange);
        if (model) t.formula = model;
        else t.formulaError = 'couldn’t find the score column or rank cell';
      } catch (e) {
        t.formulaError = errorMessage(e);
      }
    }
  } catch (e) {
    const msg = `couldn’t read the sheet’s formulas: ${errorMessage(e)}`;
    for (const t of tabs) t.formulaError = msg;
  }
}

/**
 * One tab's benchmark data from its CSV export, ranks named as stored
 * (`Rank 2` for an unnamed column); null when the tab isn't a benchmark.
 * Throws when the tab can't be downloaded.
 */
export async function fetchTabData(sheetId: string, gid: string): Promise<ParsedTab | null> {
  const rows = await fetchCsv(sheetId, gid);
  const h = rows.findIndex((r) => r.some((c) => clean(c).toLowerCase() === 'scenario'));
  if (h < 0) return null;
  // Fetch the header row (and the one above it) on their own so text cells
  // aren't blanked. Gviz rows normally match sheet rows; only trust the
  // result if the "Scenario" row lines up.
  let headers: HeaderRows | undefined;
  try {
    const fetched = await fetchCsv(sheetId, gid, h > 0 ? `${h}:${h + 1}` : '1:1');
    const row = fetched[h > 0 ? 1 : 0];
    if (row?.some((c) => clean(c).toLowerCase() === 'scenario')) headers = { row, above: h > 0 ? fetched[0] : undefined };
  } catch {
    /* fall back to the header as exported */
  }
  const tabData = parseBenchmarkRows(rows, headers);
  return tabData && { ...tabData, ranks: tabData.ranks.map((r, i) => r || `Rank ${i + 1}`) };
}

/**
 * Import every benchmark tab of a public Google Sheet. When the sheet's tabs
 * can't be listed, only the tab in the URL (or the first tab) is imported.
 */
export async function fetchBenchmarks(url: string): Promise<Benchmark[]> {
  const parsed = parseSheetUrl(url);
  if (!parsed) throw new Error('That is not a Google Sheets link.');
  const { sheetId } = parsed;
  const info = await fetchSheetInfo(sheetId);
  const tabs = info.tabs.length ? info.tabs : [{ name: '', gid: parsed.gid ?? '0' }];

  const out: Benchmark[] = [];
  let firstError: unknown;
  for (const tab of tabs) {
    let tabData: ParsedTab | null;
    try {
      tabData = await fetchTabData(sheetId, tab.gid);
    } catch (e) {
      firstError ??= e; // one unreadable tab should not block the others
      continue;
    }
    if (!tabData) continue;
    const { ranks } = tabData;
    let rankColors: (CellColor | null)[] | undefined;
    try {
      const html = await (await fetch(`${sheetBase(sheetId)}/htmlview/sheet?headers=false&gid=${tab.gid}`)).text();
      rankColors = parseCellColors(html, ranks);
    } catch {
      /* colours are optional */
    }
    out.push({
      id: `${sheetId}:${tab.gid}`,
      sheetId,
      gid: tab.gid,
      title: tabData.title || tab.name || info.title,
      sheetTitle: info.title,
      sourceUrl: url,
      importedAt: new Date(),
      ranks,
      rankPoints: tabData.rankPoints,
      rankColors,
      references: tabData.references,
      scenarios: tabData.scenarios,
      tabName: tab.name || undefined,
    });
  }
  linkEnergyTabs(out);
  await attachFormulas(sheetId, out);
  if (!out.length && firstError) throw firstError;
  if (!out.length) throw new Error('No benchmark tabs found (looked for a “Scenario” column with rank scores).');
  return out;
}

// ---- Changes online ------------------------------------------------------------

/** One rank score (the score a scenario needs for a rank) that differs online. */
export interface ThresholdChange {
  tab: string;
  scenario: string;
  rank: string;
  from: number | null;
  to: number | null;
}

/** What differs between a stored spreadsheet and the same sheet online now. */
export interface SheetChanges {
  /** Names of tabs that are new online. */
  tabsAdded: string[];
  /** Names of stored tabs that are gone online (or no longer read as a benchmark). */
  tabsRemoved: string[];
  /** Names of tabs whose ranks were renamed, added or removed. */
  ranksChanged: string[];
  scenariosAdded: { tab: string; name: string }[];
  scenariosRemoved: { tab: string; name: string }[];
  thresholds: ThresholdChange[];
}

/** A tab as read online for a check: null `data` when it isn't a benchmark, undefined when it couldn't be read. */
export interface OnlineTab {
  gid: string;
  name: string;
  data: ParsedTab | null | undefined;
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Compare a spreadsheet's stored tabs with the same tabs read online. Only
 * what changes ranks counts: rank names, rank scores, scenarios and tabs, not
 * reference players' scores. A tab that couldn't be read online is left out
 * (never reported as removed). Null when nothing that counts changed.
 *
 * @param online Every tab of the sheet online; empty when the tab list couldn't be read.
 */
export function diffBenchmarks(stored: readonly Benchmark[], online: readonly OnlineTab[]): SheetChanges | null {
  const names = tabNames([...stored]);
  const byGid = new Map(online.map((t) => [t.gid, t]));
  const storedGids = new Set(stored.map((b) => b.gid));
  const c: SheetChanges = { tabsAdded: [], tabsRemoved: [], ranksChanged: [], scenariosAdded: [], scenariosRemoved: [], thresholds: [] };

  for (const t of online) {
    if (!storedGids.has(t.gid) && t.data) c.tabsAdded.push(t.data.title || t.name);
  }
  for (const b of stored) {
    const name = names.get(b.id) ?? b.title;
    const t = byGid.get(b.gid);
    if (!t) {
      if (online.length) c.tabsRemoved.push(name);
      continue;
    }
    if (t.data === undefined) continue;
    if (t.data === null) {
      c.tabsRemoved.push(name);
      continue;
    }
    const fresh = t.data;
    if (!sameList(b.ranks, fresh.ranks)) c.ranksChanged.push(name);
    const freshByKey = new Map(fresh.scenarios.map((s) => [scenarioKey(s.name), s]));
    const storedKeys = new Set(b.scenarios.map((s) => scenarioKey(s.name)));
    for (const s of fresh.scenarios) if (!storedKeys.has(scenarioKey(s.name))) c.scenariosAdded.push({ tab: name, name: s.name });
    for (const s of b.scenarios) {
      const f = freshByKey.get(scenarioKey(s.name));
      if (!f) {
        c.scenariosRemoved.push({ tab: name, name: s.name });
        continue;
      }
      // Compared by rank name, so a renamed or inserted rank isn't read as every score changing.
      b.ranks.forEach((rank, i) => {
        const j = fresh.ranks.indexOf(rank);
        if (j < 0) return;
        const from = s.thresholds[i] ?? null;
        const to = f.thresholds[j] ?? null;
        if (from !== to) c.thresholds.push({ tab: name, scenario: s.name, rank, from, to });
      });
    }
  }

  const any = Object.values(c).some((list: unknown[]) => list.length > 0);
  return any ? c : null;
}

/** Banner text for a sheet's changes; `details` lists every rank score change when there are too many to name inline. */
export function summariseChanges(c: SheetChanges): { summary: string; details: string[] } {
  const manyTabs = new Set(c.thresholds.map((t) => t.tab)).size > 1;
  const score = (n: number | null) => (n === null ? 'blank' : fmtScore(n));
  const lines = c.thresholds.map((t) => `${manyTabs ? `${t.tab} · ` : ''}${t.scenario} · ${t.rank}: ${score(t.from)} → ${score(t.to)}`);
  const quoted = (xs: string[]) => (xs.length <= 3 ? ` (${xs.map((x) => `“${x}”`).join(', ')})` : '');
  const parts: string[] = [];
  if (lines.length) parts.push(lines.length <= 3 ? lines.join('; ') : `${plural(lines.length, 'rank score')} changed`);
  if (c.scenariosAdded.length) parts.push(`${plural(c.scenariosAdded.length, 'scenario')} added${quoted(c.scenariosAdded.map((s) => s.name))}`);
  if (c.scenariosRemoved.length) parts.push(`${plural(c.scenariosRemoved.length, 'scenario')} removed${quoted(c.scenariosRemoved.map((s) => s.name))}`);
  for (const t of c.ranksChanged) parts.push(`ranks changed on “${t}”`);
  for (const t of c.tabsAdded) parts.push(`new tab “${t}”`);
  for (const t of c.tabsRemoved) parts.push(`tab “${t}” removed`);
  return { summary: parts.join(' · '), details: lines.length > 3 ? lines : [] };
}
