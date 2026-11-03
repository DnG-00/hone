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
    expect(v.current.energy).toBeCloseTo(3 / (2 / 650 + 1 / 550));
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

describe('scenarioEnergy (Voltaic-style)', () => {
  const t = [100, 200, 300];
  const pts = [500, 600, 700];
  it('interpolates energy between rank thresholds', () => {
    expect(scenarioEnergy(50, t, pts)).toBe(250); // half of the first threshold
    expect(scenarioEnergy(100, t, pts)).toBe(500);
    expect(scenarioEnergy(150, t, pts)).toBe(550);
    expect(scenarioEnergy(999, t, pts)).toBe(700); // capped at the top rank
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
    // Dynamic 650 energy, Static 550: harmonic mean ~595.8 -> Platinum (needs 600 for Diamond).
    const r = currentRank(voltaic, bestScores([{ scenario: 'Pasu', score: 250 }, { scenario: 'Wall', score: 150 }]));
    expect(r.rank).toBe(0);
    expect(r.energy).toBeCloseTo(2 / (1 / 650 + 1 / 550), 5);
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
    expect(r).toMatchObject({ method: 'lowest', rank: 0, missing: [], belowNext: 1 });
    expect(currentRank(bench, bestScores([{ scenario: 'Wall', score: 1500 }])).missing).toEqual(['Dynamic', 'Precise']);
  });
});
