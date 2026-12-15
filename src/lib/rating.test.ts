import { describe, expect, it } from 'vitest';
import type { Benchmark, BenchmarkScenario } from './benchmark';
import { bestScores, currentRank, rateBenchmark, scenarioEnergy, scenarioValue, valueRank } from './rating';

const sc = (category: string, subcategory: string, name: string, thresholds: number[]): BenchmarkScenario => ({
  category,
  subcategory,
  name,
  thresholds,
  references: [],
});

const bench: Benchmark = {
  id: 'x',
  sheetId: 'x',
  gid: '0',
  title: 'Test',
  sheetTitle: 'Test',
  sourceUrl: '',
  importedAt: new Date(0),
  ranks: ['A', 'B', 'C'],
  references: [],
  scenarios: [
    sc('Clicking', 'Dynamic', 'Pasu', [100, 200, 300]),
    sc('Clicking', 'Dynamic', 'Bounce', [10, 20, 30]),
    sc('Clicking', 'Static', 'Wall', [1000, 2000, 3000]),
    sc('Tracking', 'Precise', 'Smooth', [50, 60, 70]),
  ],
};

describe('scenarioValue', () => {
  const t = [100, 200, 300];
  it('maps a score onto the rank ladder', () => {
    expect(scenarioValue(null, t)).toBe(0);
    expect(scenarioValue(50, t)).toBe(0.5); // half of the first threshold
    expect(scenarioValue(100, t)).toBe(1); // reached rank A
    expect(scenarioValue(250, t)).toBe(2.5); // B, halfway to C
    expect(scenarioValue(999, t)).toBe(3); // top rank
  });
});

describe('rateBenchmark', () => {
  const r = rateBenchmark(bench, bestScores([
    { scenario: 'Pasu', score: 150 }, // 1.5
    { scenario: 'bounce', score: 25 }, // 2.5 (best in Dynamic)
    { scenario: 'Bounce', score: 12 }, // lower run is ignored
    { scenario: 'Wall', score: 500 }, // 0.5
  ]));

  it('takes the best scenario per subcategory', () => {
    const dyn = r.subcategories.find((s) => s.subcategory === 'Dynamic')!;
    expect(dyn.value).toBe(2.5);
    expect(dyn.best?.name).toBe('Bounce');
    expect(dyn.played).toBe(2);
  });

  it('combines subcategories with the lowest-rank rule when the sheet has no energy', () => {
    expect(r.method).toBe('lowest');
    expect(r.categories.map((c) => [c.category, c.value])).toEqual([
      ['Clicking', 0.5], // lowest of Dynamic 2.5 and Static 0.5
      ['Tracking', 0], // nothing played
    ]);
    expect(r.overall).toBe(0);
    expect(r.current).toMatchObject({ rank: -1, missing: ['Precise'] });
    expect([r.played, r.total]).toEqual([3, 4]);
  });

  it('uses energy and the harmonic mean when the sheet lists energy', () => {
    const v = rateBenchmark({ ...bench, rankPoints: [500, 600, 700] }, bestScores([
      { scenario: 'Pasu', score: 250 }, // 650 energy
      { scenario: 'Wall', score: 2500 }, // 650 energy
      { scenario: 'Smooth', score: 55 }, // 550 energy
    ]));
    expect(v.method).toBe('energy');
    const clicking = v.categories.find((c) => c.category === 'Clicking')!;
    expect(clicking.energy).toBeCloseTo(650);
    expect(clicking.value).toBeCloseTo(2.5); // 650 is halfway between B (600) and C (700)
    expect(v.current.energy).toBe(Math.trunc(3 / (2 / 650 + 1 / 550)));
    expect(v.current.rank).toBe(1); // ~613 energy -> B
  });
});

describe('valueRank', () => {
  it('splits a value into rank and progress', () => {
    expect(valueRank(0.4, 3)).toEqual({ rank: -1, progress: 0.4 });
    expect(valueRank(2.25, 3)).toEqual({ rank: 1, progress: 0.25 });
    expect(valueRank(3, 3)).toEqual({ rank: 2, progress: 1 });
  });
});

describe('scenarioEnergy (Voltaic formulas)', () => {
  // Intermediate S4, VT Pasu Rasp: thresholds 750/850/950/1050, energy 500..800,
  // Novice top 400 below, Advanced first rank 900 as the cap.
  const t = [750, 850, 950, 1050];
  const pts = [500, 600, 700, 800];
  it('interpolates between rank thresholds and past the top', () => {
    expect(scenarioEnergy(905, t, pts, 400, 900)).toBeCloseTo(655);
    expect(scenarioEnergy(1100, t, pts, 400, 900)).toBeCloseTo(850);
    expect(scenarioEnergy(1200, t, pts, 400, 900)).toBe(900); // capped at the next difficulty
  });
  it('starts below the first rank from the previous difficulty', () => {
    expect(scenarioEnergy(700, t, pts, 400, 900)).toBeCloseTo(450); // between the virtual 650 and 750
    expect(scenarioEnergy(325, t, pts, 400, 900)).toBeCloseTo(200); // half of the virtual 650 -> half of 400
  });
  it('rises from 0 on the easiest tab', () => {
    const nt = [100, 200, 300, 400];
    const np = [100, 200, 300, 400];
    expect(scenarioEnergy(50, nt, np, undefined, 500)).toBeCloseTo(50);
    expect(scenarioEnergy(450, nt, np, undefined, 500)).toBeCloseTo(450);
    expect(scenarioEnergy(600, nt, np, undefined, 500)).toBe(500);
  });
});

describe('currentRank', () => {
  const voltaic: Benchmark = {
    ...bench,
    ranks: ['Platinum', 'Diamond', 'Jade'],
    rankPoints: [500, 600, 700],
    scenarios: [
      sc('Clicking', 'Dynamic', 'Pasu', [100, 200, 300]),
      sc('Clicking', 'Static', 'Wall', [100, 200, 300]),
      sc('Clicking', 'Strafe', 'Arc', [100, 200, 300]),
    ],
  };

  it('needs a score in every counted subcategory (Strafe excluded)', () => {
    const r = currentRank(voltaic, bestScores([{ scenario: 'Pasu', score: 250 }]));
    expect(r).toMatchObject({ method: 'energy', rank: -1, missing: ['Static'] });
  });

  it('ranks by the harmonic mean of subcategory energy', () => {
    // Dynamic 650 energy, Static 550: trunc(harmonic mean 595.8) = 595 -> Platinum (needs 600 for Diamond).
    const r = currentRank(voltaic, bestScores([{ scenario: 'Pasu', score: 250 }, { scenario: 'Wall', score: 150 }]));
    expect(r.rank).toBe(0);
    expect(r.energy).toBe(595);
    expect(r.complete).toBe(false); // the Strafe scenario hasn't reached Platinum
    // Both at 250 (650 energy each) -> Diamond.
    expect(currentRank(voltaic, bestScores([{ scenario: 'Pasu', score: 250 }, { scenario: 'Wall', score: 250 }])).rank).toBe(1);
  });

  it('uses the lowest subcategory rank when there are no energy values', () => {
    // bench: Dynamic best = Bounce 25 (rank B), Static = Wall 1500 (rank A), Precise = Smooth 65 (rank B)
    const r = currentRank(bench, bestScores([
      { scenario: 'Bounce', score: 25 },
      { scenario: 'Wall', score: 1500 },
      { scenario: 'Smooth', score: 65 },
    ]));
    expect(r).toMatchObject({ method: 'lowest', rank: 0, missing: [], belowNext: 1, complete: false });
    expect(r.belowNextSubs).toEqual([{ category: 'Clicking', name: 'Static', rank: 0 }]);
    // Every scenario at rank A or above -> "Complete".
    const all = currentRank(bench, bestScores([
      { scenario: 'Pasu', score: 100 },
      { scenario: 'Bounce', score: 25 },
      { scenario: 'Wall', score: 1500 },
      { scenario: 'Smooth', score: 65 },
    ]));
    expect(all).toMatchObject({ rank: 0, complete: true });
    expect(currentRank(bench, bestScores([{ scenario: 'Wall', score: 1500 }])).missing).toEqual(['Dynamic', 'Precise']);
  });
});
