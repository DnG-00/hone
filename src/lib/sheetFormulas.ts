// Evaluate a benchmark sheet's own formulas.
//
// At import Hone downloads the sheet as .xlsx (which keeps the formulas),
// finds the cells where players type their high scores and the cell that shows
// the rank, and stores the formulas the rank depends on. Ranks are then
// calculated by writing the player's PBs into the score cells and evaluating
// the rank cell, so they match the sheet even if its author changes the rules.
//
// Google-only functions don't survive the .xlsx export: Google stores them as
// IFERROR(__xludf.DUMMYFUNCTION("<original formula>"), <last value>). The
// original formula is evaluated when possible (IMPORTRANGE is fetched at
// import); otherwise the last value is used (e.g. SPARKLINE, spilled ranges).
import type { CellRef, FunctionParam, RangeRef } from 'fast-formula-parser';
import FormulaParser from 'fast-formula-parser';
import operators from 'fast-formula-parser/formulas/operators';
import { unzipSync, strFromU8 } from 'fflate';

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

// ---- Evaluation ------------------------------------------------------------------

// fast-formula-parser compares and calculates only the first element of an
// array; sheets work element by element (e.g. AND(E3:E18 >= L3:L18)). Patch
// the operators once to broadcast over arrays.
let patched = false;
function patchArrayOperators() {
  if (patched) return;
  patched = true;
  const infix = operators.Infix;
  for (const name of ['compareOp', 'concatOp', 'mathOp'] as const) {
    const scalar = infix[name];
    infix[name] = (v1, op, v2, a1, a2) => {
      // Arrays returned by functions (e.g. CHOOSE picking a range) aren't flagged as arrays.
      a1 = a1 || Array.isArray(v1);
      a2 = a2 || Array.isArray(v2);
      if (!a1 && !a2) return scalar(v1, op, v2, false, false);
      const m1 = a1 ? (v1 as unknown[][]) : [[v1]];
      const m2 = a2 ? (v2 as unknown[][]) : [[v2]];
      const rows = Math.max(m1.length, m2.length);
      const cols = Math.max(m1[0]?.length ?? 1, m2[0]?.length ?? 1);
      const at = (m: unknown[][], r: number, c: number) => m[m.length === 1 ? 0 : r]?.[m[0].length === 1 ? 0 : c];
      return Array.from({ length: rows }, (_, r) =>
        Array.from({ length: cols }, (_, c) => scalar(at(m1, r, c), op, at(m2, r, c), false, false)),
      );
    };
  }
}

/** A formula error value (#N/A etc.); IFERROR catches it, other formulas propagate it. */
const sheetError = (code: string) => new FormulaParser.FormulaError(code);
const isFormulaError = (x: unknown) => x instanceof FormulaParser.FormulaError || isErr(x);

/** Values of a function parameter, flattened (ranges and arrays to a list). */
function flat(p: FunctionParam): unknown[] {
  return Array.isArray(p.value) ? (p.value as unknown[][]).flat() : [p.value];
}
const num = (x: unknown) => (typeof x === 'number' ? x : typeof x === 'boolean' ? Number(x) : Number.NaN);
const isErr = (x: unknown) => typeof x === 'object' && x !== null && '_error' in x;

/**
 * Rewrite Google-specific syntax the parser doesn't accept:
 * - array literals containing references, e.g. {0, L3:O3} -> __ARR(0, L3:O3)
 * - the export's __xludf.DUMMYFUNCTION wrapper -> __DUMMY
 */
export function preprocess(formula: string): string {
  let f = formula.replace(/^=/, '').replace(/__xludf\.DUMMYFUNCTION/gi, '__DUMMY');
  let out = '';
  let inString = false;
  for (let i = 0; i < f.length; i++) {
    const ch = f[i];
    if (ch === '"') inString = !inString;
    // Function names are case-insensitive in sheets; the parser's custom ones aren't.
    if (!inString && /[A-Za-z_]/.test(ch) && (i === 0 || !/[A-Za-z0-9_.$!']/.test(f[i - 1]))) {
      const m = /^[A-Za-z_][A-Za-z0-9_.]*(?=\s*\()/.exec(f.slice(i));
      if (m) {
        out += m[0].toUpperCase();
        i += m[0].length - 1;
        continue;
      }
    }
    if (!inString && ch === '{') {
      const end = f.indexOf('}', i);
      const body = f.slice(i + 1, end);
      if (/[A-Za-z]+\$?\d/.test(body) && !body.includes(';')) {
        out += `__ARR(${body})`;
        i = end;
        continue;
      }
    }
    out += ch;
  }
  f = out;
  return f;
}

export interface Evaluator {
  value(key: string): CellValue;
  /** Cells read during evaluation (for working out which cells to store). */
  touched: Set<string>;
  /** IMPORTRANGE calls that had no data (to fetch at import). */
  missingImports: Set<string>;
}

/**
 * Evaluate cells of `cellOf` on demand. `overrides` replace cell values (the
 * player's scores); `external` provides IMPORTRANGE data.
 */
export function createEvaluator(
  cellOf: (key: string) => StoredCell | undefined,
  overrides: Record<string, CellValue>,
  external: Record<string, CellValue[][]>,
): Evaluator {
  patchArrayOperators();
  const memo = new Map<string, CellValue>();
  const active = new Set<string>();
  const touched = new Set<string>();
  const missingImports = new Set<string>();
  // Sheet of the cell being evaluated, for references inside DUMMYFUNCTION text.
  let dummySheet = '';

  // The parser passes itself as the first argument to names it reserves for
  // context-aware functions (CHOOSE among them); drop it.
  const fns = (map: Record<string, (...p: FunctionParam[]) => unknown>) =>
    Object.fromEntries(
      Object.entries(map).map(([k, fn]) => [
        k,
        (...a: unknown[]) => fn(...((a[0] instanceof FormulaParser ? a.slice(1) : a) as FunctionParam[])),
      ]),
    );

  // A parser can't be re-entered while it is mid-parse, and evaluating a cell
  // can evaluate the cells it references; so keep one parser per depth.
  const parsers: FormulaParser[] = [];
  let depth = 0;
  const parse = (formula: string, pos: CellRef): unknown => {
    const p = (parsers[depth] ??= makeParser());
    depth++;
    try {
      return p.parse(formula, pos, true);
    } finally {
      depth--;
    }
  };

  const makeParser = (): FormulaParser => new FormulaParser({
    onCell: (ref: CellRef) => value(cellKey(ref.sheet, ref.col, ref.row)),
    onRange: (ref: RangeRef) => {
      const rows: unknown[][] = [];
      for (let r = ref.from.row; r <= ref.to.row; r++) {
        const row: unknown[] = [];
        for (let c = ref.from.col; c <= ref.to.col; c++) row.push(value(cellKey(ref.sheet, c, r)));
        rows.push(row);
      }
      return rows;
    },
    functions: fns({
      CHOOSE: (index, ...options) => {
        const i = Math.trunc(num(index.value));
        if (!(i >= 1 && i <= options.length)) throw sheetError('#VALUE!');
        return options[i - 1].value;
      },
      MATCH: (needle, haystack, type) => {
        const list = flat(haystack);
        const t = type ? num(type.value) : 1;
        const x = needle.value as unknown;
        if (t === 0) {
          const i = list.findIndex((v) => (typeof v === 'string' && typeof x === 'string' ? v.toLowerCase() === x.toLowerCase() : v === x));
          if (i < 0) throw sheetError('#N/A');
          return i + 1;
        }
        // Approximate match on ascending data: the last value <= x (blank needle counts as 0).
        const xn = x === null || x === '' ? 0 : num(x);
        let found = -1;
        list.forEach((v, i) => {
          const vn = num(v);
          if (v !== null && v !== '' && !Number.isNaN(vn) && (t === 1 ? vn <= xn : vn >= xn)) found = i;
        });
        if (found < 0) throw sheetError('#N/A');
        return found + 1;
      },
      MAX: (...ps) => {
        const vs = ps.flatMap(flat);
        if (vs.some(isFormulaError)) throw sheetError('#N/A'); // errors propagate, as in sheets
        const ns = vs.filter((v) => v !== null && v !== '').map(num).filter((n) => !Number.isNaN(n));
        return ns.length ? Math.max(...ns) : 0;
      },
      MIN: (...ps) => {
        const vs = ps.flatMap(flat);
        if (vs.some(isFormulaError)) throw sheetError('#N/A');
        const ns = vs.filter((v) => v !== null && v !== '').map(num).filter((n) => !Number.isNaN(n));
        return ns.length ? Math.min(...ns) : 0;
      },
      __ARR: (...ps) => [ps.flatMap(flat)],
      __DUMMY: (inner) => {
        const text = String(inner.value);
        if (/^"?COMPUTED_VALUE"?$/.test(text)) throw sheetError('#N/A'); // spilled value: use the cache
        let r: unknown;
        try {
          r = parse(preprocess(text), { sheet: dummySheet, row: 1, col: 1 });
        } catch {
          throw sheetError('#N/A'); // unsupported Google function: IFERROR falls back to the cache
        }
        if (isFormulaError(r)) throw sheetError('#N/A');
        return r;
      },
      IMPORTRANGE: (url, range) => {
        const k = `${String(url.value)}|${String(range.value)}`;
        if (!external[k]) {
          missingImports.add(k);
          throw sheetError('#REF!');
        }
        const data = external[k];
        return data.length === 1 && data[0].length === 1 ? data[0][0] : data;
      },
      SPARKLINE: () => {
        throw sheetError('#N/A'); // cosmetic only
      },
    }),
  });

  function value(key: string): CellValue {
    if (key in overrides) return overrides[key];
    touched.add(key);
    if (memo.has(key)) return memo.get(key)!;
    const cell = cellOf(key);
    if (!cell) return null;
    if (cell.f === undefined) return cell.v;
    if (active.has(key)) return cell.v; // circular: fall back to the cached value
    active.add(key);
    const { sheet, row, col } = parseKey(key);
    const outerSheet = dummySheet;
    dummySheet = sheet;
    let result: CellValue;
    try {
      const r = parse(preprocess(cell.f), { sheet, row, col });
      const scalar = Array.isArray(r) ? (r as unknown[][])[0]?.[0] : r;
      // Errors are kept as error values so dependent formulas (and IFERROR) see them.
      result = (isFormulaError(scalar) ? sheetError(String((scalar as { _error?: string })._error ?? '#VALUE!')) : (scalar ?? null)) as CellValue;
    } finally {
      active.delete(key);
      dummySheet = outerSheet;
    }
    memo.set(key, result);
    return result;
  }

  return { value, touched, missingImports };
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
  for (let c = scenarioCol + 1; c < scenarioCol + 10; c++) if (scoreHeader.test(clean(at(c, headerRow)?.v))) {
    scoreCol = c;
    break;
  }
  if (!scoreCol) return null;

  // Scenario rows by name.
  const wanted = new Map(scenarioNames.map((n) => [clean(n).toLowerCase(), n]));
  const rowOf = new Map<string, number>();
  for (let r = headerRow + 1; r < headerRow + 400; r++) {
    const name = clean(at(scenarioCol, r)?.v).toLowerCase();
    if (wanted.has(name) && !rowOf.has(name)) rowOf.set(name, r);
  }
  if (!rowOf.size) return null;

  // Rank cell: above the header, showing "Unranked" or a rank name (leftmost, topmost).
  const rankRe = new RegExp(`^(unranked|${rankNames.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})( complete)?$`, 'i');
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

  // Which column the formulas actually read the score from: the header's column
  // or the next couple (merged headers, e.g. Viscose reads the column after).
  const lookup = (key: string): StoredCell | undefined => {
    const { sheet: s, col, row } = parseKey(key);
    return book.get(s)?.get(`${numToCol(col)}${row}`);
  };
  const outputs = [`${sheet}!${rankRef}`, ...(energyRef ? [`${sheet}!${energyRef}`] : [])];
  const external: Record<string, CellValue[][]> = {};
  const run = (overrides: Record<string, CellValue>) => {
    const ev = createEvaluator(lookup, overrides, external);
    for (const o of outputs) {
      try {
        ev.value(o);
      } catch {
        /* errors are fine while discovering */
      }
    }
    return ev;
  };

  let ev = run({});
  // Fetch IMPORTRANGE data the formulas need, then evaluate again.
  if (ev.missingImports.size) {
    for (const k of ev.missingImports) {
      const [url, range] = k.split('|');
      try {
        external[k] = await fetchImport(url, range);
      } catch {
        /* unreachable source: the cached value is used */
      }
    }
    ev = run({});
  }

  const firstRow = [...rowOf.values()][0];
  // Score cells hold values, not formulas.
  const inputCol = [scoreCol, scoreCol + 1, scoreCol + 2].find(
    (c) => ev.touched.has(cellKey(sheet, c, firstRow)) && at(c, firstRow)?.f === undefined,
  );
  if (!inputCol) return null;
  const inputs: Record<string, string> = {};
  for (const [name, row] of rowOf) inputs[name] = cellKey(sheet, inputCol, row);

  // Store only the cells the outputs read (score inputs are supplied at run time).
  const stored: Record<string, StoredCell> = {};
  for (const k of ev.touched) {
    const c = lookup(k);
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
  const ev = createEvaluator((k) => model.cells[k], overrides, model.external);
  const raw = ev.value(model.rankCell);
  if (isFormulaError(raw)) throw new Error('The rank formula returned an error');
  const text = clean(raw);
  const complete = /\bcomplete$/i.test(text);
  const name = text.replace(/\s*complete$/i, '').toLowerCase();
  const rank = ranks.findIndex((r) => r.toLowerCase() === name);
  if (rank < 0 && name !== 'unranked') throw new Error(`Unexpected rank "${text}"`);
  const energy = model.energyCell ? num(ev.value(model.energyCell)) : undefined;
  return { rank, complete, energy: energy !== undefined && !Number.isNaN(energy) ? energy : undefined, text };
}
