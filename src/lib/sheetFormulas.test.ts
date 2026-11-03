import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  buildFormulaModel,
  evaluateRank,
  readXlsx,
  translate,
  type FormulaModel,
  type StoredCell,
  type Workbook,
} from './sheetFormulas';

/** Build an in-memory workbook: sheet -> { A1: value | "=formula" | [formula, cached] }. */
function book(sheets: Record<string, Record<string, unknown>>): Workbook {
  const wb: Workbook = new Map();
  for (const [name, cells] of Object.entries(sheets)) {
    const m = new Map<string, StoredCell>();
    for (const [ref, c] of Object.entries(cells)) {
      if (Array.isArray(c)) m.set(ref, { f: String(c[0]).replace(/^=/, ''), v: c[1] as never });
      else if (typeof c === 'string' && c.startsWith('=')) m.set(ref, { f: c.slice(1), v: null });
      else m.set(ref, { v: c as never });
    }
    wb.set(name, m);
  }
  return wb;
}

describe('translate', () => {
  it('unwraps DUMMYFUNCTION to the original formula', () => {
    expect(translate('=IFERROR(__xludf.DUMMYFUNCTION("trunc(min(E1, 2))"),0)', {})).toBe('IFERROR((HONE_TRUNC(min(E1, 2))),0)');
  });

  it('joins DUMMYFUNCTION text that Google split into concatenated pieces', () => {
    expect(translate('IFERROR(__xludf.DUMMYFUNCTION("min(E1, O$2-N"&"$2)"),0)', {})).toBe('IFERROR((min(E1, O$2-N$2)),0)');
  });

  it('falls back to the cached value for spilled ranges and drawing functions', () => {
    expect(translate('IFERROR(__xludf.DUMMYFUNCTION("""COMPUTED_VALUE"""),500.0)', {})).toBe('IFERROR(NA(),500.0)');
    expect(translate('IFERROR(__xludf.DUMMYFUNCTION("sparkline(E3, {""charttype"", ""bar""})"),"")', {})).toBe('IFERROR(NA(),"")');
  });

  it('rewrites scientific notation and bare booleans for HyperFormula', () => {
    expect(translate('choose(1, 1E+99, A1:A2)', {})).toBe(`choose(1, 1${'0'.repeat(99)}, A1:A2)`);
    expect(translate('IF(TRUE, E5, "TRUE")', {})).toBe('IF(TRUE(), E5, "TRUE")');
    expect(translate('E1+2.5e-1', {})).toBe('E1+0.25');
    expect(translate('trunc(harmean(A1:A2))+INT(B1)', {})).toBe('HONE_TRUNC(harmean(A1:A2))+HONE_INT(B1)');
  });

  it('inlines IMPORTRANGE data, or reports it as missing', () => {
    const f = 'IFERROR(__xludf.DUMMYFUNCTION("min(importrange(""u"", ""Max!A1""), 5)"),0)';
    expect(translate(f, { 'u|Max!A1': [[1200]] })).toBe('IFERROR((min(1200, 5)),0)');
    const missing = new Set<string>();
    expect(translate(f, {}, missing)).toBe('IFERROR((min(NA(), 5)),0)');
    expect([...missing]).toEqual(['u|Max!A1']);
    expect(translate('IMPORTRANGE("u", "R!A1:B2")', { 'u|R!A1:B2': [[1, 'a'], [2, null]] })).toBe('{1,"a";2,""}');
  });
});

/** Evaluate one formula cell of a small sheet (via evaluateRank on a model whose rank cell is it). */
function evalCell(formula: string, cells: Record<string, unknown>): string {
  const model: FormulaModel = {
    cells: Object.fromEntries(Object.entries({ ...cells, A9: formula }).map(([k, v]) => [`S!${k}`, typeof v === 'string' && v.startsWith('=') ? { f: v.slice(1), v: null } : { v: v as never }])),
    external: {},
    inputs: {},
    rankCell: 'S!A9',
  };
  try {
    return evaluateRank(model, ['first', 'second', 'first complete'], new Map()).text;
  } catch (e) {
    return `error: ${(e as Error).message}`;
  }
}

describe('evaluation (HyperFormula)', () => {
  const base = { E1: 5, E2: 6, L1: 1, L2: 2, M1: 9, M2: 9 };
  it('handles CHOOSE/MATCH with Google array literals', () => {
    expect(evalCell('=choose(match(E1, {0, L1:M1}), "Unranked", "first", "second")', base)).toBe('first');
  });
  it('compares arrays element by element', () => {
    expect(evalCell('="first" & if(and(E1:E2 >= choose(2, 1E+99, L1:L2, M1:M2)), " complete", "")', base)).toBe('first complete');
    expect(evalCell('="first" & if(and(E1:E2 >= choose(3, 1E+99, L1:L2, M1:M2)), " complete", "")', base)).toBe('first');
  });
  it('truncates floating-point results the way spreadsheet users expect', () => {
    // HARMEAN(800, 800, ...) is 799.9999999999999 in floating point.
    expect(evalCell('=choose(trunc(harmean(800,800,800,800,800,800))-798, "first", "second")', base)).toBe('second');
    expect(evalCell('=choose(trunc(2.9), "first", "second")', base)).toBe('second');
  });

  it('uses cached values behind DUMMYFUNCTION when needed', () => {
    expect(evalCell('=IFERROR(__xludf.DUMMYFUNCTION("""COMPUTED_VALUE"""),"second")', base)).toBe('second');
  });
});

// A mini Voltaic-style tab: rank cell D1, energy G2 under "Energy", scores in E.
const voltaicLike = () =>
  book({
    Tab: {
      A1: 'Mini Benchmarks',
      D1: [
        '=concatenate(choose(match(G2, {0, L2:N2}), "Unranked", L1, M1, N1), if(and(E3:E6 >= choose(match(G2, {0, L2:N2}), 1E+99, L3:L6, M3:M6, N3:N6)), " Complete", ""))',
        'Unranked',
      ],
      G1: 'Energy',
      L1: 'Bronze',
      M1: 'Silver',
      N1: 'Gold',
      C2: 'Scenario',
      E2: 'High Score',
      G2: ['=iferror(trunc(harmean(G3:G6)), 0)', 0],
      L2: 100,
      M2: 200,
      N2: 300,
      B3: 'Dynamic',
      C3: ' Alpha',
      B5: 'Static',
      C5: ' Gamma',
      C4: ' Beta',
      C6: ' Delta',
      G3: '=trunc(max(iferror(choose(match(E3, {0, L3:N3}), 0, L$2, M$2, N$2), 0), iferror(choose(match(E4, {0, L4:N4}), 0, L$2, M$2, N$2), 0)))',
      G5: '=trunc(max(iferror(choose(match(E5, {0, L5:N5}), 0, L$2, M$2, N$2), 0), iferror(choose(match(E6, {0, L6:N6}), 0, L$2, M$2, N$2), 0)))',
      L3: ['=IFERROR(__xludf.DUMMYFUNCTION("""COMPUTED_VALUE"""),10)', 10],
      M3: 20,
      N3: 30,
      L4: 10,
      M4: 20,
      N4: 30,
      L5: 10,
      M5: 20,
      N5: 30,
      L6: 10,
      M6: 20,
      N6: 30,
    },
  });

const names = ['Alpha', 'Beta', 'Gamma', 'Delta'];
const ranks = ['Bronze', 'Silver', 'Gold'];
const noFetch = async () => [[null]];

describe('buildFormulaModel + evaluateRank', () => {
  it('finds the score column, rank cell and energy cell', async () => {
    const m = (await buildFormulaModel(voltaicLike(), 'Tab', names, ranks, noFetch))!;
    expect(m.rankCell).toBe('Tab!D1');
    expect(m.energyCell).toBe('Tab!G2');
    expect(m.inputs).toEqual({ alpha: 'Tab!E3', beta: 'Tab!E4', gamma: 'Tab!E5', delta: 'Tab!E6' });
    expect(m.cells['Tab!E3']).toBeUndefined(); // inputs are supplied at run time
  });

  it('calculates the rank with the sheet formulas', async () => {
    const m = (await buildFormulaModel(voltaicLike(), 'Tab', names, ranks, noFetch))!;
    const pbs = (a: number, b: number, c: number, d: number) => new Map([['alpha', a], ['beta', b], ['gamma', c], ['delta', d]]);
    expect(evaluateRank(m, ranks, new Map())).toEqual({ rank: -1, complete: false, energy: 0, text: 'Unranked' });
    // Dynamic 200 (Silver), Static 100 (Bronze): harmean 133 -> Bronze; Gamma below Bronze so not complete.
    expect(evaluateRank(m, ranks, pbs(25, 0, 15, 0))).toMatchObject({ rank: 0, complete: false, energy: 133 });
    // Everything at Silver -> Silver Complete.
    expect(evaluateRank(m, ranks, pbs(20, 20, 20, 20))).toMatchObject({ rank: 1, complete: true, energy: 200, text: 'Silver Complete' });
  });

  it('reads scores from the column the formulas use (Viscose: one right of the header)', async () => {
    const wb = book({
      T: {
        E1: ['=iferror(choose(min(B9, B10), H2, I2), "Unranked")', 'Unranked'],
        C2: 'Scenario',
        E2: ' High Score',
        H2: 'Wool',
        I2: 'Linen',
        C3: 'One',
        H3: 10,
        I3: 20,
        C4: 'Two',
        H4: 10,
        I4: 20,
        B9: '=iferror(match(F3, H3:I3), 0)',
        B10: '=iferror(match(F4, H4:I4), 0)',
      },
    });
    const m = (await buildFormulaModel(wb, 'T', ['One', 'Two'], ['Wool', 'Linen'], noFetch))!;
    expect(m.inputs).toEqual({ one: 'T!F3', two: 'T!F4' });
    expect(evaluateRank(m, ['Wool', 'Linen'], new Map([['one', 25], ['two', 12]]))).toMatchObject({ rank: 0, text: 'Wool' });
  });

  it('fetches IMPORTRANGE data during discovery', async () => {
    const wb = voltaicLike();
    wb.get('Tab')!.set('N2', { f: 'IFERROR(__xludf.DUMMYFUNCTION("importrange(""u"", ""R!A1"")"),300)', v: 300 });
    const calls: string[] = [];
    const m = (await buildFormulaModel(wb, 'Tab', names, ranks, async (u, r) => (calls.push(`${u}|${r}`), [[250]])))!;
    expect(calls).toEqual(['u|R!A1']);
    expect(m.external['u|R!A1']).toEqual([[250]]);
  });

  it('returns null when the layout is not recognised', async () => {
    expect(await buildFormulaModel(book({ X: { A1: 'hello' } }), 'X', names, ranks, noFetch)).toBeNull();
  });
});

describe('readXlsx', () => {
  it('reads formulas, cached values and shared strings', () => {
    const files = {
      'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="My &amp; Tab" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/sharedStrings.xml': strToU8('<sst><si><t>Scenario</t></si><si><r><t>High </t></r><r><t>Score</t></r></si></sst>'),
      'xl/worksheets/sheet1.xml': strToU8(
        '<worksheet><sheetData><row r="1">' +
          '<c r="A1" t="s"><v>0</v></c>' +
          '<c r="B1" t="s"><v>1</v></c>' +
          '<c r="C1"><v>42.5</v></c>' +
          '<c r="D1" t="str"><f t="array" ref="D1">concatenate(&quot;a&quot;, &quot;b&quot;)</f><v>ab</v></c>' +
          '<c r="E1"><f>SUM(C1, 1)</f><v>43.5</v></c>' +
          '<c r="F1" s="3"/>' +
          '</row></sheetData></worksheet>',
      ),
    };
    const wb = readXlsx(zipSync(files));
    const tab = wb.get('My & Tab')!;
    expect(tab.get('A1')).toEqual({ v: 'Scenario' });
    expect(tab.get('B1')).toEqual({ v: 'High Score' });
    expect(tab.get('C1')).toEqual({ v: 42.5 });
    expect(tab.get('D1')).toEqual({ f: 'concatenate("a", "b")', v: 'ab' });
    expect(tab.get('E1')).toEqual({ f: 'SUM(C1, 1)', v: 43.5 });
    expect(tab.has('F1')).toBe(false);
  });
});
