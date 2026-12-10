import { describe, expect, it } from 'vitest';
import { adviceFor, harderScenario, MAX_ADVICE, type AdviceRecording } from './advice';
import { findings, type AimSummary, type MissKind, type TrackingStats } from './aim/analysis';
import type { AimType } from './analysis';
import type { Benchmark, BenchmarkScenario } from './benchmark';
import { fmtDay } from './format';
import type { Run } from './types';

const NOW = new Date(2026, 0, 30, 12).getTime();
const day = (d: number) => new Date(2026, 0, 1 + d, 12);

const sc = (category: string, subcategory: string, name: string): BenchmarkScenario => ({ category, subcategory, name, thresholds: [100, 200, 300], references: [] });

const bench = (scenarios: BenchmarkScenario[], extra: Partial<Benchmark> = {}): Benchmark => ({
  id: 'x:0',
  sheetId: 'x',
  gid: '0',
  title: 'Test',
  sheetTitle: 'Test',
  sourceUrl: '',
  importedAt: new Date(0),
  ranks: ['A', 'B', 'C'],
  references: [],
  scenarios,
  ...extra,
});

const B = bench([sc('Clicking', 'Dynamic', 'Pasu'), sc('Clicking', 'Static', 'Wall'), sc('Tracking', 'Precise', 'Smooth')]);

let n = 0;
function run(scenario: string, score: number, d: number, extra: Partial<Run> = {}): Run {
  return {
    id: `r${n++}`,
    scenario,
    scenarioHash: 'h',
    playedAt: new Date(day(d).getTime() + n * 60_000),
    score,
    hits: 0,
    misses: 0,
    accuracy: 0.8,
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

const NO_MISSES: Record<MissKind, number> = { overshoot: 0, undershoot: 0, early: 0, late: 0, 'off-axis': 0, static: 0 };

function summary(o: Partial<AimSummary> = {}): AimSummary {
  return {
    kind: 'clicking',
    durationMs: 60_000,
    fps: 60,
    shots: 20,
    hits: 10,
    missKinds: { ...NO_MISSES, overshoot: 2, undershoot: 3, early: 3, late: 2 },
    biasX: 0,
    biasY: 0,
    missRadii: 1,
    flicks: null,
    tracking: null,
    units: { hfov: 103, fovAssumed: false, degPerCount: 0.01, sensSource: 'settings' },
    ...o,
  } as AimSummary;
}
const overshooting = () => summary({ missKinds: { ...NO_MISSES, overshoot: 6, early: 2, late: 2 } });

function tracking(o: Partial<TrackingStats>): AimSummary {
  return summary({
    kind: 'tracking',
    shots: 0,
    hits: 0,
    missKinds: NO_MISSES,
    tracking: { onTarget: 0.5, lagDeg: 0, lagMs: 0, jitterDeg: 0.1, errX: 0.3, errY: 0.3, reversalMs: 100, frames: 3000, ...o } as TrackingStats,
  });
}

/** A tracking recording shaking 20% of the time. */
const shakyTracking = (o: Partial<TrackingStats> = {}): AimSummary => ({ ...tracking(o), shake: { shakyMs: 12_000, shakyShare: 0.2, stretches: 3 } });

let recN = 0;
const rec = (scenario: string | null, d: number, s: AimSummary): AdviceRecording => ({ id: `a${recN++}`, scenario, label: null, startedAt: day(d), summary: s });

const advise = (o: { runs?: Run[]; recordings?: AdviceRecording[]; benchmarks?: Benchmark[]; unlistedType?: AimType }) =>
  adviceFor({ benchmarks: o.benchmarks ?? [B], runs: o.runs ?? [], recordings: o.recordings ?? [], now: NOW, unlistedType: o.unlistedType });

describe('advice: habits', () => {
  it('flags a miss kind that shows up in most recent recordings, with its numbers', () => {
    const recordings = [...Array.from({ length: 6 }, (_, i) => rec('Pasu', 20 + i, overshooting())), rec('Pasu', 27, summary()), rec('Wall', 28, summary())];
    const [tip] = advise({ recordings });
    expect(tip.id).toBe('habit:miss-overshoot');
    expect(tip.title).toBe('Overshooting flicks');
    expect(tip.evidence).toBe('60% of your misses are overshoots (36 of 60) · in 6 of your last 8 recordings (14 days)');
    expect(tip.scenario).toBe('Pasu');
  });

  it('stays quiet when the problem only shows up now and then', () => {
    const recordings = [...Array.from({ length: 3 }, (_, i) => rec('Pasu', 20 + i, overshooting())), ...Array.from({ length: 5 }, (_, i) => rec('Pasu', 23 + i, summary()))];
    expect(advise({ recordings })).toEqual([]);
  });

  it('needs enough recordings', () => {
    expect(advise({ recordings: [1, 2, 3].map((i) => rec('Pasu', 20 + i, overshooting())) })).toEqual([]);
  });

  it('ignores recordings older than the window and unnamed ones', () => {
    const old = Array.from({ length: 6 }, (_, i) => rec('Pasu', 1 + i, overshooting()));
    const unnamed = Array.from({ length: 6 }, (_, i) => rec(null, 20 + i, overshooting()));
    expect(advise({ recordings: [...old, ...unnamed] })).toEqual([]);
  });

  it('counts scenarios in no benchmark toward clicking habits only', () => {
    const other = Array.from({ length: 6 }, (_, i) => rec('Not in benchmark', 20 + i, overshooting()));
    expect(advise({ recordings: other })[0].id).toBe('habit:miss-overshoot');
    const shaky = Array.from({ length: 6 }, (_, i) => rec('Not in benchmark', 20 + i, shakyTracking()));
    expect(advise({ recordings: shaky })).toEqual([]);
  });

  it("uses one scenario's own aim type when the caller passes it", () => {
    // A tracking scenario in no benchmark, on its own profile.
    const shaky = Array.from({ length: 6 }, (_, i) => rec('Not in benchmark', 20 + i, shakyTracking()));
    expect(advise({ recordings: shaky, unlistedType: 'Tracking' })[0].id).toBe('habit:shaky-tracking');
  });

  it('covers every benchmark; a scenario in two uses the first', () => {
    const T = bench([sc('Tracking', 'Smooth', 'Glide'), sc('Clicking', 'Static', 'Pasu')], { id: 'y:0', gid: '1', title: 'Other' });
    const shaky = shakyTracking();
    const glide = Array.from({ length: 5 }, (_, i) => rec('Glide', 20 + i, shaky));
    expect(advise({ benchmarks: [B, T], recordings: glide })[0].id).toBe('habit:shaky-tracking');
    // Pasu is Clicking in B (first) and in T: tracking stats from it never count.
    const pasu = Array.from({ length: 5 }, (_, i) => rec('Pasu', 20 + i, shaky));
    expect(advise({ benchmarks: [B, T], recordings: pasu })).toEqual([]);
  });

  it('gives the trend, newest examples and why', () => {
    // Week before (days 16–21): 1 of 3; this week (days 23–28): 4 of 5.
    const recordings = [
      rec('Pasu', 16, overshooting()),
      rec('Pasu', 17, summary()),
      rec('Pasu', 18, summary()),
      ...[23, 24, 25, 26].map((d) => rec('Pasu', d, overshooting())),
      rec('Pasu', 27, summary()),
    ];
    const [tip] = advise({ recordings });
    expect(tip.id).toBe('habit:miss-overshoot');
    expect(tip.group).toBe('miss-overshoot');
    expect(tip.trend).toEqual({ thisWeek: [4, 5], lastWeek: [1, 3] });
    expect(tip.examples?.map((e) => e.date)).toEqual([26, 25, 24, 23, 16].map(day)); // newest first, capped at 5
    expect(tip.examples?.[0].scenario).toBe('Pasu');
    expect(tip.examples?.[0].value).toMatch(/\d/);
    expect(tip.why.length).toBeGreaterThan(10);
  });

  it('leaves the trend out when a week has too few recordings', () => {
    const recordings = [rec('Pasu', 16, overshooting()), ...[23, 24, 25, 26].map((d) => rec('Pasu', d, overshooting()))];
    const [tip] = advise({ recordings });
    expect(tip.trend).toBeUndefined();
  });

  it('counts a tracking habit only over tracking recordings', () => {
    const behind = tracking({ states: { on: 0.5, behind: 0.34, ahead: 0.08, off: 0.08 } });
    const recordings = [...Array.from({ length: 4 }, (_, i) => rec('Smooth', 20 + i, behind)), ...Array.from({ length: 6 }, (_, i) => rec('Pasu', 20 + i, summary()))];
    const [tip] = advise({ recordings });
    expect(tip.id).toBe('habit:trails');
    expect(tip.evidence).toBe('Behind the target 34% of the time (median) · in 4 of your last 4 recordings (14 days)');
  });

  it('ignores tracking stats from clicking scenarios and recordings where no target was detected', () => {
    const shaky = (onTarget: number) => shakyTracking({ onTarget });
    // Autofire clicking scenario (no clicks recorded, analysed as tracking): not a tracking habit.
    expect(advise({ recordings: Array.from({ length: 6 }, (_, i) => rec('Pasu', 20 + i, shaky(0.4))) })).toEqual([]);
    // Tracking scenario, but detection failed (never on target): not counted.
    expect(advise({ recordings: Array.from({ length: 6 }, (_, i) => rec('Smooth', 20 + i, shaky(0))) })).toEqual([]);
    expect(advise({ recordings: Array.from({ length: 6 }, (_, i) => rec('Smooth', 20 + i, shaky(0.4))) })[0].id).toBe('habit:shaky-tracking');
  });

  it('shows at most two habits', () => {
    const many = summary({ missKinds: { ...NO_MISSES, overshoot: 6, early: 2, late: 2 }, biasY: 0.4, flicks: { count: 8, reactionMs: 350, flickMs: 200, peakSpeed: 300, corrections: 0.5, settleMs: 50 } });
    const tips = advise({ recordings: Array.from({ length: 5 }, (_, i) => rec('Pasu', 20 + i, many)) });
    expect(tips.filter((t) => t.kind === 'habit-clicking')).toHaveLength(2);
  });
});

describe('advice: plateau', () => {
  const flat = (name: string, from: number, count: number, score = 900) => Array.from({ length: count }, (_, i) => run(name, score + (i % 3) * 5, from + (i % 8)));

  it('suggests the harder tab’s scenario in the same subcategory, then coming back', () => {
    const easy = bench([sc('Clicking', 'Dynamic', 'Pasu Easy'), sc('Clicking', 'Static', 'Wall Easy')], { id: 'x:1', gid: '1', title: 'Easier' });
    const hard = bench([sc('Clicking', 'Dynamic', 'Pasu Hard'), sc('Clicking', 'Static', 'Wall Hard')], { id: 'x:2', gid: '2', title: 'Hard' });
    const runs = [run('Pasu Easy', 1000, 2), ...flat('Pasu Easy', 20, 14)];
    const [tip] = advise({ benchmarks: [hard, easy], runs });
    expect(tip.kind).toBe('plateau');
    expect(tip.title).toBe('Stuck on Pasu Easy');
    expect(tip.text).toBe('Play Pasu Hard (harder) for a while, then come back.');
    expect(tip.evidence).toMatch(new RegExp(`^No PB in 14 runs · best 1,000 on ${fmtDay(day(2))} · last 10 runs median 9\\d\\d$`));
  });

  it('stays quiet while scores still climb or when there are too few recent runs', () => {
    const climbing = Array.from({ length: 14 }, (_, i) => run('Pasu', 800 + i * 20, 20 + (i % 8)));
    expect(advise({ runs: [run('Pasu', 2000, 2), ...climbing] })).toEqual([]);
    expect(advise({ runs: [run('Pasu', 2000, 2), ...flat('Pasu', 20, 6), ...flat('Pasu', 3, 10)] })).toEqual([]);
  });

  it('finds the next harder tab', () => {
    const t = (gid: string, title: string, rankPoints?: number[]) => bench([sc('Tracking', 'Reactive', `R ${gid}`)], { id: `x:${gid}`, gid, title, rankPoints });
    const [nov, int, adv] = [t('1', 'Voltaic S5 Novice', [100, 200]), t('2', 'Voltaic S5 Intermediate', [500, 600]), t('3', 'Voltaic S5 Advanced', [900, 1000])];
    const s = nov.scenarios[0];
    expect(harderScenario(s, nov, [adv, int, nov])).toBe('R 2'); // energy order
    expect(harderScenario(int.scenarios[0], int, [adv, int, nov])).toBe('R 3');
    expect(harderScenario(adv.scenarios[0], adv, [adv, int, nov])).toBeNull(); // hardest tab
    const [easier, medium] = [t('4', 'Easier'), t('5', 'Medium')];
    expect(harderScenario(easier.scenarios[0], easier, [medium, easier])).toBe('R 5'); // keyword order
    const plain = t('6', 'Clicking');
    expect(harderScenario(plain.scenarios[0], plain, [plain, t('7', 'Tracking')])).toBeNull();
  });

  it('says "a harder variant" when there is no harder tab', () => {
    const [tip] = advise({ runs: [run('Pasu', 1000, 2), ...flat('Pasu', 20, 12)] });
    expect(tip.text).toBe('Play a harder variant for a while, then come back.');
  });
});

describe('advice: speed vs accuracy', () => {
  it('says slow down when accuracy drops and the score does not move', () => {
    const before = Array.from({ length: 10 }, (_, i) => run('Wall', 1000 + (i % 2) * 10, 18, { accuracy: 0.84 }));
    const after = Array.from({ length: 10 }, (_, i) => run('Wall', 1000 + (i % 2) * 10, 25, { accuracy: 0.77 }));
    const [tip] = advise({ runs: [run('Wall', 1010, 17, { accuracy: 0.84 }), ...before, ...after] });
    expect(tip.title).toBe('Slow down on Wall');
    expect(tip.evidence).toBe('Accuracy 84% → 77% (median, last 10 runs vs the 10 before) · score 1,005 → 1,005');
  });

  it('leaves tracking scenarios alone', () => {
    const before = Array.from({ length: 10 }, () => run('Smooth', 1000, 18, { accuracy: 0.84 }));
    const after = Array.from({ length: 10 }, () => run('Smooth', 1000, 25, { accuracy: 0.7 }));
    expect(advise({ runs: [...before, ...after] }).filter((t) => t.kind === 'speed')).toEqual([]);
  });
});

describe('advice: overall', () => {
  it('caps the list and gives every tip evidence', () => {
    const recordings = Array.from({ length: 6 }, (_, i) =>
      rec('Pasu', 20 + i, summary({ missKinds: { ...NO_MISSES, overshoot: 6, early: 2, late: 2 }, biasY: 0.4 })),
    );
    const runs = ['Pasu', 'Wall', 'Smooth'].flatMap((s) => [run(s, 2000, 2), ...Array.from({ length: 12 }, (_, i) => run(s, 900 + (i % 3) * 5, 20 + (i % 8)))]);
    const tips = advise({ recordings, runs });
    expect(tips.length).toBe(MAX_ADVICE);
    for (const t of tips) {
      expect(t.evidence).toMatch(/\d/);
      expect(t.why).toBeTruthy();
    }
    expect(tips.map((t) => t.kind)).toEqual(['habit-clicking', 'habit-clicking', 'plateau', 'plateau']);
  });
});

describe('findings wording', () => {
  it('never suggests a settings change, and treats flick corrections as normal', () => {
    const s = summary({
      missKinds: { ...NO_MISSES, overshoot: 8, early: 1, late: 1 },
      flicks: { count: 10, reactionMs: 200, flickMs: 250, peakSpeed: 300, corrections: 1.8, settleMs: 60 },
    });
    const text = findings(s).join(' ');
    expect(text).toMatch(/overshoot/);
    expect(text).not.toMatch(/sensitivity/i);
    expect(text).not.toMatch(/correction/i);
  });
});
