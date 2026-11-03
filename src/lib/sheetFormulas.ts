// Evaluate a benchmark sheet's own formulas (with HyperFormula, GPL-3.0).
//
// At import Hone downloads the sheet as .xlsx (which keeps the formulas),
// finds the cells where players type their high scores and the cell that shows
// the rank, and stores the formulas the rank depends on. Ranks are then
// calculated by writing the player's PBs into the score cells and evaluating
// the rank cell, so they match the sheet even if its author changes the rules.
//
// Google-only functions don't survive the .xlsx export: Google stores them as
// IFERROR(__xludf.DUMMYFUNCTION("<original formula>"), <last value>). The
// original formula is evaluated when possible (IMPORTRANGE data is fetched at
// import and inlined); otherwise the last value is used (e.g. SPARKLINE,
// spilled ranges).
import { unzipSync, strFromU8 } from 'fflate';
import {
  FunctionArgumentType,
  FunctionPlugin,
  HyperFormula,
  type ImplementedFunctions,
  type RawCellContent,
  type SimpleCellAddress,
} from 'hyperformula';

export type CellValue = string | number | boolean | null;

export interface StoredCell {
  /** Formula without the leading "=", if any. */
  f?: string;
  /** Value the sheet last computed (or the constant). */
  v: CellValue;
}

/** Everything needed to evaluate a tab's rank, stored with the benchmark. */
export interface FormulaModel {
  /** Cells the rank depends on, keyed "Sheet!A1". */
  cells: Record<string, StoredCell>;
  /** IMPORTRANGE results fetched at import, keyed `${url}|${range}`. */
  external: Record<string, CellValue[][]>;
  /** Score input cell per scenario (cleaned name -> "Sheet!F3"). */
  inputs: Record<string, string>;
  /** Cell that shows the rank, e.g. "Intermediate!D1". */
  rankCell: string;
  /** Cell with the overall energy, if the sheet has one. */
  energyCell?: string;
}

export interface FormulaResult {
  /** Index into ranks, -1 for unranked. */
  rank: number;
  complete: boolean;
  energy?: number;
  /** The raw rank text, e.g. "Platinum Complete". */
  text: string;
}

// ---- Cell references -----------------------------------------------------------

export const colToNum = (col: string) => col.toUpperCase().split('').reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0);
export function numToCol(n: number): string {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export const cellKey = (sheet: string, col: number, row: number) => `${sheet}!${numToCol(col)}${row}`;
export function parseKey(key: string): { sheet: string; col: number; row: number } {
  const i = key.lastIndexOf('!');
  const m = /^([A-Z]+)(\d+)$/.exec(key.slice(i + 1))!;
  return { sheet: key.slice(0, i), col: colToNum(m[1]), row: Number(m[2]) };
}

// ---- .xlsx reading -------------------------------------------------------------

export type Workbook = Map<string, Map<string, StoredCell>>; // sheet -> "A1" -> cell

const decode = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');

const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

/** Read formulas and cached values from an .xlsx file. Shared formulas are kept as their cached values. */
export function readXlsx(bytes: Uint8Array): Workbook {
  const files = unzipSync(bytes, { filter: (f) => f.name.startsWith('xl/') && f.name.endsWith('.xml') || f.name.endsWith('.rels') });
  const text = (name: string) => (files[name] ? strFromU8(files[name]) : '');

  const strings: string[] = [];
  for (const si of text('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    strings.push(decode([...si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  }
  const rels = new Map<string, string>();
  for (const r of text('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(r[0], 'Id');
    const target = attr(r[0], 'Target');
    if (id && target) rels.set(id, target.replace(/^\/?(xl\/)?/, 'xl/'));
  }

  const book: Workbook = new Map();
  for (const sh of text('xl/workbook.xml').matchAll(/<sheet\b[^>]*>/g)) {
    const name = decode(attr(sh[0], 'name') ?? '');
    const path = rels.get(attr(sh[0], 'r:id') ?? '');
    if (!name || !path) continue;
    const cells = new Map<string, StoredCell>();
    for (const c of text(path).matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(c[1], 'r');
      if (!ref || !c[2]) continue;
      const type = attr(c[1], 't');
      const fm = /<f\b([^>]*)(?:\/>|>([\s\S]*?)<\/f>)/.exec(c[2]);
      const vRaw = /<v>([\s\S]*?)<\/v>/.exec(c[2])?.[1];
      const inline = /<is>([\s\S]*?)<\/is>/.exec(c[2])?.[1];
      let v: CellValue = null;
      if (type === 's' && vRaw !== undefined) v = strings[Number(vRaw)] ?? '';
      else if (type === 'inlineStr' && inline) v = decode([...inline.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
      else if (type === 'str' || type === 'e') v = vRaw !== undefined ? decode(vRaw) : '';
      else if (type === 'b') v = vRaw === '1';
      else if (vRaw !== undefined) v = Number(vRaw);
      const f = fm?.[2] ? decode(fm[2]) : undefined;
      if (f !== undefined || v !== null) cells.set(ref, f !== undefined ? { f, v } : { v });
    }
    book.set(name, cells);
  }
  return book;
}

// ---- Tolerant TRUNC/INT ----------------------------------------------------------

/**
 * Floating-point results like HARMEAN(800, 800) = 799.9999999999999 would
 * truncate to 799 where spreadsheet users (and Google Sheets) see 800. These
 * versions snap values within a billionth of a whole number before truncating.
 */
const snap = (v: number) => {
  const r = Math.round(v);
  return Math.abs(v - r) < 1e-9 * Math.max(1, Math.abs(v)) ? r : v;
};

class TolerantRounding extends FunctionPlugin {
  static implementedFunctions: ImplementedFunctions = {
    HONE_TRUNC: {
      method: 'honeTrunc',
      parameters: [{ argumentType: FunctionArgumentType.NUMBER }, { argumentType: FunctionArgumentType.NUMBER, defaultValue: 0 }],
    },
    HONE_INT: { method: 'honeInt', parameters: [{ argumentType: FunctionArgumentType.NUMBER }] },
  };
  honeTrunc(ast: { args: never[] }, state: never) {
    return this.runFunction(ast.args, state, this.metadata('HONE_TRUNC'), (x: number, digits: number) => {
      const f = 10 ** Math.trunc(digits);
      return Math.trunc(snap(x * f)) / f;
    });
  }
  honeInt(ast: { args: never[] }, state: never) {
    return this.runFunction(ast.args, state, this.metadata('HONE_INT'), (x: number) => Math.floor(snap(x)));
  }
}

let registered = false;
function registerPlugins() {
  if (registered) return;
  registered = true;
  HyperFormula.registerFunctionPlugin(TolerantRounding, { enGB: { HONE_TRUNC: 'HONE_TRUNC', HONE_INT: 'HONE_INT' } });
}

// ---- Formula translation ---------------------------------------------------------

/** Read a "..." string literal starting at `i` (with "" escapes); returns text and end index. */
function readString(f: string, i: number): { text: string; end: number } | null {
  if (f[i] !== '"') return null;
  let text = '';
  for (let j = i + 1; j < f.length; j++) {
    if (f[j] === '"') {
      if (f[j + 1] === '"') {
        text += '"';
        j++;
      } else return { text, end: j };
    } else text += f[j];
  }
  return null;
}

const literal = (v: CellValue) =>
  typeof v === 'number' ? String(v) : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : `"${String(v ?? '').replace(/"/g, '""')}"`;

/** Apply `fn` to the parts of a formula outside "..." string literals. */
function outsideStrings(f: string, fn: (part: string) => string): string {
  return f
    .split(/("(?:[^"]|"")*")/)
    .map((part, i) => (i % 2 ? part : fn(part)))
    .join('');
}

/** Functions that only draw or can't be evaluated outside Google Sheets: use the cached value. */
const CACHED_ONLY = /\b(SPARKLINE|IMAGE|GOOGLEFINANCE|GOOGLETRANSLATE|DETECTLANGUAGE)\s*\(/i;

/**
 * Turn an exported formula into one HyperFormula can evaluate:
 * - __xludf.DUMMYFUNCTION("original") -> (original), or NA() so the
 *   surrounding IFERROR falls back to the sheet's last value;
 * - IMPORTRANGE("url", "range") -> the fetched data as a literal, or NA().
 * Unresolved IMPORTRANGE calls are added to `missing` as `${url}|${range}`.
 */
export function translate(formula: string, external: Record<string, CellValue[][]>, missing?: Set<string>): string {
  let f = formula.replace(/^=/, '');
  // Unwrap DUMMYFUNCTION wrappers (outside string literals).
  let out = '';
  let inString = false;
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '"') inString = !inString;
    if (!inString && /^__xludf\.DUMMYFUNCTION\(/i.test(f.slice(i, i + 22))) {
      // Google splits long formulas into concatenated pieces: "part1"&"part2"&...
      let str = readString(f, i + 22);
      let inner = str?.text ?? '';
      while (str && f[str.end + 1] === '&' && f[str.end + 2] === '"') {
        str = readString(f, str.end + 2);
        if (str) inner += str.text;
      }
      const close = str ? f.indexOf(')', str.end) : -1;
      if (str && close >= 0) {
        out += /^"?COMPUTED_VALUE"?$/.test(inner) || CACHED_ONLY.test(inner) ? 'NA()' : `(${translate(inner, external, missing)})`;
        i = close;
        continue;
      }
    }
    out += f[i];
  }
  f = outsideStrings(out, (part) =>
    part
      // HyperFormula doesn't read scientific notation (Voltaic uses 1E+99) ...
      .replace(/(^|[^A-Za-z0-9_$.])(\d+(?:\.\d+)?)[eE]([+-]?\d+)(?![A-Za-z0-9_(])/g, (_, pre: string, m: string, e: string) =>
        pre + Number(`${m}e${e}`).toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 }),
      )
      // ... or bare TRUE/FALSE (it has TRUE()/FALSE() functions).
      .replace(/(^|[^A-Za-z0-9_$.!'])(TRUE|FALSE)(?![A-Za-z0-9_(!])/gi, (_, pre: string, b: string) => `${pre}${b.toUpperCase()}()`)
      // Tolerant TRUNC/INT (see TolerantRounding).
      .replace(/(^|[^A-Za-z0-9_$.])(TRUNC|INT)\s*\(/gi, (_, pre: string, fn: string) => `${pre}HONE_${fn.toUpperCase()}(`),
  );
  // Inline IMPORTRANGE data.
  return f.replace(/IMPORTRANGE\(\s*"([^"]*)"\s*,\s*"([^"]*)"\s*\)/gi, (_, url: string, range: string) => {
    const data = external[`${url}|${range}`];
    if (!data) {
      missing?.add(`${url}|${range}`);
      return 'NA()';
    }
    if (data.length === 1 && data[0].length === 1) return literal(data[0][0]);
    return `{${data.map((row) => row.map(literal).join(',')).join(';')}}`;
  });
}

// ---- Evaluation ------------------------------------------------------------------

/** A HyperFormula workbook built from stored cells, with some cells replaced by values. */
function buildEngine(
  cells: Iterable<[string, StoredCell]>,
  overrides: Record<string, CellValue>,
  external: Record<string, CellValue[][]>,
  missing?: Set<string>,
) {
  const sheets: Record<string, RawCellContent[][]> = {};
  const put = (key: string, content: RawCellContent) => {
    const { sheet, col, row } = parseKey(key);
    const grid = (sheets[sheet] ??= []);
    for (let r = grid.length; r < row; r++) grid.push([]);
    grid[row - 1][col - 1] = content;
  };
  for (const [key, c] of cells) {
    if (key in overrides) continue;
    put(key, c.f !== undefined ? `=${translate(c.f, external, missing)}` : (c.v as RawCellContent));
  }
  for (const [key, v] of Object.entries(overrides)) put(key, v as RawCellContent);
  // Fill holes so every row is a dense array.
  for (const grid of Object.values(sheets)) for (let r = 0; r < grid.length; r++) grid[r] = Array.from(grid[r] ?? [], (x) => x ?? null);
  registerPlugins();
  const hf = HyperFormula.buildFromSheets(sheets, { licenseKey: 'gpl-v3', useArrayArithmetic: true });
  const address = (key: string): SimpleCellAddress | undefined => {
    const { sheet, col, row } = parseKey(key);
    const id = hf.getSheetId(sheet);
    return id === undefined ? undefined : { sheet: id, col: col - 1, row: row - 1 };
  };
  const value = (key: string): CellValue | Error => {
    const a = address(key);
    if (!a) return null;
    const v = hf.getCellValue(a);
    if (v !== null && typeof v === 'object') return new Error(String((v as { value?: unknown }).value ?? 'error'));
    return v as CellValue;
  };
  return { hf, address, value, sheetName: (id: number) => hf.getSheetName(id) ?? '' };
}

// ---- Discovery at import -----------------------------------------------------------

const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const scoreHeader = /high ?score/i;

/**
 * Find a tab's score inputs and rank cell and keep the cells the rank depends
 * on. Returns null when the layout isn't recognised.
 * `fetchImport(url, range)` fetches IMPORTRANGE data (public sheets only).
 */
export async function buildFormulaModel(
  book: Workbook,
  sheet: string,
  scenarioNames: string[],
  rankNames: string[],
  fetchImport: (url: string, range: string) => Promise<CellValue[][]>,
): Promise<FormulaModel | null> {
  const cells = book.get(sheet);
  if (!cells) return null;
  const at = (col: number, row: number) => cells.get(`${numToCol(col)}${row}`);

  // Header row: the row with a "Scenario" cell; the score header to its right.
  let headerRow = 0;
  let scenarioCol = 0;
  for (const [ref, c] of cells) {
    if (clean(c.v).toLowerCase() === 'scenario') {
      const { col, row } = parseKey(`x!${ref}`);
      if (!headerRow || row < headerRow) [headerRow, scenarioCol] = [row, col];
    }
  }
  if (!headerRow) return null;
  let scoreCol = 0;
  for (let c = scenarioCol + 1; c < scenarioCol + 10; c++) {
    if (scoreHeader.test(clean(at(c, headerRow)?.v))) {
      scoreCol = c;
      break;
    }
  }
  if (!scoreCol) return null;

  // Scenario rows by name.
  const wanted = new Set(scenarioNames.map((n) => clean(n).toLowerCase()));
  const rowOf = new Map<string, number>();
  for (let r = headerRow + 1; r < headerRow + 400; r++) {
    const name = clean(at(scenarioCol, r)?.v).toLowerCase();
    if (wanted.has(name) && !rowOf.has(name)) rowOf.set(name, r);
  }
  if (!rowOf.size) return null;

  // Rank cell: a formula above the header showing "Unranked" or a rank name.
  const escaped = rankNames.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const rankRe = new RegExp(`^(unranked|${escaped.join('|')})( complete)?$`, 'i');
  let rankRef: string | undefined;
  for (let r = 1; r < headerRow && !rankRef; r++) {
    for (let c = 1; c < 30; c++) {
      const cell = at(c, r);
      if (cell?.f !== undefined && rankRe.test(clean(cell.v))) {
        rankRef = `${numToCol(c)}${r}`;
        break;
      }
    }
  }
  if (!rankRef) return null;

  // Energy cell: a formula in the header row under a cell labelled "Energy".
  let energyRef: string | undefined;
  for (let c = scenarioCol + 1; c < scenarioCol + 20; c++) {
    if (/^energy$/i.test(clean(at(c, headerRow - 1)?.v)) && at(c, headerRow)?.f !== undefined) {
      energyRef = `${numToCol(c)}${headerRow}`;
      break;
    }
  }
  const outputs = [`${sheet}!${rankRef}`, ...(energyRef ? [`${sheet}!${energyRef}`] : [])];

  // Every cell of the workbook, for working out what the outputs depend on.
  const all: [string, StoredCell][] = [];
  for (const [name, sheetCells] of book) for (const [ref, c] of sheetCells) all.push([`${name}!${ref}`, c]);
  const byKey = new Map(all);

  /** Cells the outputs depend on (following precedents through the workbook). */
  const closure = (external: Record<string, CellValue[][]>) => {
    const engine = buildEngine(all, {}, external);
    const seen = new Set<string>();
    const queue = [...outputs];
    while (queue.length) {
      const key = queue.pop()!;
      if (seen.has(key)) continue;
      seen.add(key);
      const a = engine.address(key);
      if (!a || !byKey.get(key)?.f) continue;
      for (const p of engine.hf.getCellPrecedents(a)) {
        const range = 'start' in p ? p : { start: p, end: p };
        const name = engine.sheetName(range.start.sheet);
        for (let r = range.start.row; r <= range.end.row; r++) {
          for (let c = range.start.col; c <= range.end.col; c++) queue.push(cellKey(name, c + 1, r + 1));
        }
      }
    }
    engine.hf.destroy();
    return seen;
  };

  // IMPORTRANGE data the needed formulas use: fetch it, then work out the cells again.
  const external: Record<string, CellValue[][]> = {};
  let needed = closure(external);
  const missing = new Set<string>();
  for (const k of needed) {
    const f = byKey.get(k)?.f;
    if (f) translate(f, external, missing);
  }
  if (missing.size) {
    for (const k of missing) {
      const [url, range] = k.split('|');
      try {
        external[k] = await fetchImport(url, range);
      } catch {
        /* unreachable source: the sheet's last value is used */
      }
    }
    needed = closure(external);
  }

  // Score cells: the column the formulas read (the header's or one or two to
  // its right, e.g. Viscose), holding values rather than formulas.
  const firstRow = [...rowOf.values()][0];
  const inputCol = [scoreCol, scoreCol + 1, scoreCol + 2].find(
    (c) => needed.has(cellKey(sheet, c, firstRow)) && at(c, firstRow)?.f === undefined,
  );
  if (!inputCol) return null;
  const inputs: Record<string, string> = {};
  for (const [name, row] of rowOf) inputs[name] = cellKey(sheet, inputCol, row);

  const stored: Record<string, StoredCell> = {};
  for (const k of needed) {
    const c = byKey.get(k);
    if (c) stored[k] = c;
  }
  for (const k of Object.values(inputs)) delete stored[k];
  return { cells: stored, external, inputs, rankCell: outputs[0], energyCell: energyRef ? outputs[1] : undefined };
}

// ---- Rank from formulas -----------------------------------------------------------

/**
 * Calculate the rank with the sheet's formulas. `pbs` maps cleaned scenario
 * names to personal bests. Throws if the formulas can't be evaluated.
 */
export function evaluateRank(model: FormulaModel, ranks: string[], pbs: Map<string, number>): FormulaResult {
  const overrides: Record<string, CellValue> = {};
  for (const [name, key] of Object.entries(model.inputs)) overrides[key] = pbs.get(name) ?? null;
  const engine = buildEngine(Object.entries(model.cells), overrides, model.external);
  try {
    const raw = engine.value(model.rankCell);
    if (raw instanceof Error) throw new Error(`The rank formula returned ${raw.message}`);
    const text = clean(raw);
    const complete = /\bcomplete$/i.test(text);
    const name = text.replace(/\s*complete$/i, '').toLowerCase();
    const rank = ranks.findIndex((r) => r.toLowerCase() === name);
    if (rank < 0 && name !== 'unranked') throw new Error(`Unexpected rank "${text}"`);
    const e = model.energyCell ? engine.value(model.energyCell) : undefined;
    const energy = typeof e === 'number' ? e : undefined;
    return { rank, complete, energy, text };
  } finally {
    engine.hf.destroy();
  }
}
