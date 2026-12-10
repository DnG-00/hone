import { describe, expect, it } from 'vitest';
import { aimType, closestRankUps, missesByCategory, rankHistory, scenarioAimTypes, settingsByAimType, SETTINGS_MIN_RUNS } from './analysis';
import type { Benchmark, BenchmarkScenario } from './benchmark';
import { bestScores } from './rating';
import type { Run } from './types';

const sc = (category: string, subcategory: string, name: string, thresholds: number[]): BenchmarkScenario => ({
  category,
  subcategory,
  name,
  thresholds,
  references: [],
});

const bench = (scenarios: BenchmarkScenario[]): Benchmark => ({
  id: 'x',
  sheetId: 'x',
  gid: '0',
  title: 'Test',
  sheetTitle: 'Test',
  sourceUrl: '',
  importedAt: new Date(0),
  ranks: ['A', 'B', 'C'],
  references: [],
  scenarios,
});

let id = 0;
function run(scenario: string, score: number, day: number, extra: Partial<Run> = {}): Run {
  return {
    id: `r${id++}`,
    scenario,
    scenarioHash: 'h',
    playedAt: new Date(2026, 0, 1 + day, 12),
    score,
    hits: 0,
    misses: 0,
    accuracy: 0.5,
    kills: 0,
    avgTtk: null,
    sensCm360: 30,
    sensScale: 'cm/360',
    horizSens: 30,
    dpi: 800,
    fov: 103,
    fovScale: 'Overwatch',
    avgFps: 240,
    gameVersion: '1',
    mode: 'Challenge',
    challengeStart: null,
    pauseCount: 0,
    ...extra,
  };
}

describe('closestRankUps', () => {
  const b = bench([
    sc('Clicking', 'Dynamic', 'Pasu', [100, 200, 300]),
    sc('Clicking', 'Static', 'Wall', [100, 200, 300]),
    sc('Tracking', 'Precise', 'Smooth', [100, 200, 300]),
  ]);

  it('puts rank-ups in the lowest subcategories first, then by gap', () => {
    // Pasu and Smooth reached B; Wall only A, so Static holds the rank back.
    const ups = closestRankUps(b, bestScores([run('Pasu', 290, 0), run('Wall', 150, 0), run('Smooth', 210, 0)]));
    expect(ups.map((u) => [u.scenario, u.bottleneck])).toEqual([
      ['Wall', true],
      ['Pasu', false], // 290 → 300 is 3.4%
      ['Smooth', false], // 210 → 300 is 43%
    ]);
    expect(ups[0]).toMatchObject({ nextRank: 1, target: 200, gap: 50 });
    expect(ups[1].gapPct).toBeCloseTo(10 / 290);
  });

  it('lists unplayed scenarios of an unplayed subcategory as bottlenecks', () => {
    const ups = closestRankUps(b, bestScores([run('Pasu', 150, 0), run('Smooth', 150, 0)]));
    expect(ups[0]).toMatchObject({ scenario: 'Wall', pb: null, bottleneck: true, gapPct: Infinity });
  });

  it('skips scenarios at the top rank', () => {
    expect(closestRankUps(b, bestScores([run('Pasu', 999, 0)])).some((u) => u.scenario === 'Pasu')).toBe(false);
  });
});

describe('rankHistory', () => {
  const b = bench([sc('Clicking', 'Dynamic', 'Pasu', [100, 200, 300]), sc('Tracking', 'Precise', 'Smooth', [100, 200, 300])]);

  it('adds a point only on days with a PB', () => {
    const h = rankHistory(b, [
      run('Pasu', 150, 0),
      run('Pasu', 120, 1), // no PB: no point
      run('Smooth', 250, 2),
      run('Other scenario', 999, 3), // not in the benchmark
      run('Pasu', 210, 4),
      run('Pasu', 205, 4),
    ]);
    expect(h.map((p) => p.date.getDate())).toEqual([1, 3, 5]);
    expect(h[0].overall).toBeNull(); // Tracking not played yet
    expect(h[0].categories.Clicking).toBeCloseTo(1.5);
    expect(h[2].overall).not.toBeNull();
    expect(h[2].categories.Clicking).toBeCloseTo(2.1);
  });
});

describe('aim types', () => {
  it('maps different benchmarks onto the same broad types', () => {
    expect(aimType('Clicking', 'Dynamic')).toBe('Clicking');
    expect(aimType('Control Tracking', 'Arm')).toBe('Tracking');
    expect(aimType('Static Clicking')).toBe('Clicking');
    expect(aimType('Switching', 'Speed')).toBe('Switching');
    expect(aimType('Agility', 'Reactive Tracking')).toBe('Tracking');
    expect(aimType('Strafe')).toBe('Other');
  });

  it('settles disagreements by majority', () => {
    const a = bench([sc('Clicking', 'x', 'Pasu', [1])]);
    const t = bench([sc('Tracking', 'x', 'Pasu', [1])]);
    expect(scenarioAimTypes([a, t, t]).get('pasu')).toBe('Tracking');
    expect(scenarioAimTypes([a, t]).get('pasu')).toBe('Clicking'); // tie: first benchmark
  });
});

describe('settingsByAimType', () => {
  const types = new Map([
    ['pasu', 'Clicking' as const],
    ['wall', 'Clicking' as const],
  ]);
  const slow = { sensCm360: 40, horizSens: 40 };

  it("doesn't credit steady improvement to the later setting", () => {
    const runs: Run[] = [];
    // Scores climb 1 point per run throughout; the sens switch at run 30 changes nothing.
    for (let i = 0; i < 60; i++) for (const s of ['Pasu', 'Wall']) runs.push(run(s, 100 + i, i, i < 30 ? slow : {}));
    const rows = settingsByAimType(runs, types).get('Clicking')!;
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(Math.abs(r.effect!)).toBeLessThan(0.01);
    expect(rows.find((r) => r.current)!.setting).toMatch(/^30 cm/);
  });

  it('finds the setting that scores better and marks it best', () => {
    const runs: Run[] = [];
    for (let i = 0; i < 60; i++) for (const s of ['Pasu', 'Wall']) runs.push(run(s, i % 2 ? 110 : 100, i, i % 2 ? slow : {}));
    const rows = settingsByAimType(runs, types).get('All')!;
    const best = rows.find((r) => r.best)!;
    expect(best.setting).toMatch(/^40 cm/);
    expect(best.effect!).toBeGreaterThan(0.03);
  });

  it('calls nothing best when the leaders are within the noise margin', () => {
    const runs: Run[] = [];
    for (let i = 0; i < 60; i++) for (const s of ['Pasu', 'Wall']) runs.push(run(s, i % 2 ? 100.5 : 100, i, i % 2 ? slow : {}));
    const rows = settingsByAimType(runs, types).get('All')!;
    expect(rows.every((r) => r.effect !== null && !r.best)).toBe(true);
    expect(rows.map((r) => r.cm360)).toEqual([30, 40]); // sorted by sensitivity
  });

  it('withholds an effect with too few runs or scenarios', () => {
    const runs: Run[] = [];
    for (let i = 0; i < 40; i++) runs.push(run('Pasu', 100, i));
    for (let i = 0; i < SETTINGS_MIN_RUNS - 1; i++) runs.push(run('Pasu', 100, 40 + i, slow));
    const rows = settingsByAimType(runs, types).get('Clicking')!;
    expect(rows.every((r) => r.effect === null)).toBe(true); // only one scenario
    expect(settingsByAimType(runs, types).has('Tracking')).toBe(false);
  });
});

describe('missesByCategory', () => {
  const b = bench([sc('Clicking', 'Dynamic', 'Pasu', [1]), sc('Tracking', 'Precise', 'Smooth', [1])]);
  const misses = (o: Partial<Record<string, number>>) => ({
    missKinds: { overshoot: 0, undershoot: 0, early: 0, late: 0, 'off-axis': 0, static: 0, ...o } as never,
  });

  it('sums misses per category, most common first, in sheet order', () => {
    const out = missesByCategory(
      [
        { scenario: 'Smooth', summary: misses({ 'off-axis': 3 }) },
        { scenario: 'Pasu', summary: misses({ overshoot: 2, early: 6 }) },
        { scenario: 'pasu', summary: misses({ overshoot: 2 }) },
        { scenario: 'Unknown', summary: misses({ overshoot: 9 }) },
        { scenario: null, summary: misses({ overshoot: 9 }) },
      ],
      [b],
    );
    expect(out.map((c) => c.category)).toEqual(['Clicking', 'Tracking']);
    expect(out[0]).toMatchObject({ recordings: 2, total: 10 });
    expect(out[0].kinds.map((k) => k.kind)).toEqual(['early', 'overshoot']);
    expect(out[0].kinds[0].share).toBeCloseTo(0.6);
    expect(out[1]).toMatchObject({ total: 3, kinds: [{ kind: 'off-axis', count: 3, share: 1 }] });
  });

  it('covers every benchmark; a scenario in two uses the first', () => {
    const other = bench([sc('Speed', 'Fast', 'Pasu', [1]), sc('Reading', 'Wide', 'Wide Wall', [1])]);
    const out = missesByCategory(
      [
        { scenario: 'Pasu', summary: misses({ overshoot: 1 }) },
        { scenario: 'Wide Wall', summary: misses({ late: 1 }) },
      ],
      [b, other],
    );
    expect(out.map((c) => c.category)).toEqual(['Clicking', 'Reading']);
  });

  it('averages tracking time by recording length, skipping ones without a target or states', () => {
    const states = (on: number, behind: number, ahead: number) => ({ on, behind, ahead, off: 1 - on - behind - ahead });
    const out = missesByCategory(
      [
        { scenario: 'Smooth', summary: { ...misses({}), durationMs: 30_000, tracking: { onTarget: 0.4, states: states(0.4, 0.5, 0.1) } } },
        { scenario: 'Smooth', summary: { ...misses({}), durationMs: 60_000, tracking: { onTarget: 0.7, states: states(0.7, 0.2, 0.1) } } },
        { scenario: 'Smooth', summary: { ...misses({}), durationMs: 60_000, tracking: { onTarget: 0, states: states(0, 0, 0) } } },
        { scenario: 'Smooth', summary: { ...misses({}), durationMs: 60_000, tracking: { onTarget: 0.5 } } },
        { scenario: 'Pasu', summary: misses({ overshoot: 1 }) },
      ],
      [b],
    );
    const tracking = out.find((c) => c.category === 'Tracking')!.tracking!;
    expect(tracking.recordings).toBe(2);
    expect(tracking.states.on).toBeCloseTo(0.6); // (0.4·30 + 0.7·60) / 90
    expect(tracking.states.behind).toBeCloseTo(0.3);
    expect(out.find((c) => c.category === 'Clicking')!.tracking).toBeNull();
  });
});
