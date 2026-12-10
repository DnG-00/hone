import { describe, expect, it } from 'vitest';
import type { AimAnalysis, Flick, Shot, TrackMiss } from './analysis';
import { CLIPS_PER_RECORDING, evidenceTimes, gatherClips, MAX_CLIPS, MOMENTS_PER_RECORDING, type Moment } from './evidence';

const shot = (t: number, o: Partial<Shot> = {}): Shot => ({
  t,
  hit: false,
  kind: 'overshoot',
  errX: 0,
  errY: 0,
  errRadii: 1,
  along: 0,
  across: 0,
  dirX: 0,
  dirY: 0,
  speed: 0,
  targetId: 1,
  ...o,
});
const flick = (t: number, reactionMs: number | null): Flick => ({ t, hit: true, reactionMs, flickMs: 100, distanceDeg: 10, peakSpeed: 200, corrections: 0, settleMs: null });
const miss = (t: number, o: Partial<TrackMiss>): TrackMiss => ({ group: 'tracking', kind: 'undershoot', t, startT: t - 100, endT: t + 100, distDeg: 1, ...o });

const analysis = (o: Partial<AimAnalysis>): AimAnalysis => ({ summary: {} as AimAnalysis['summary'], shots: [], flicks: [], track: null, shake: [], ...o });
const times = (ms: Moment[]) => ms.map((m) => m.t);

describe('evidenceTimes', () => {
  it('picks missed shots of the kind, worst first', () => {
    const s = (k: number, o: Partial<Shot>) => shot(k * 5000, o);
    const a = analysis({
      shots: [s(1, { errRadii: 1.2 }), s(2, { errRadii: 3 }), s(3, { kind: 'undershoot', errRadii: 9 }), s(4, { hit: true, kind: null, errRadii: 9 }), s(5, { errRadii: 2 })],
    });
    expect(times(evidenceTimes('miss-overshoot', a))).toEqual([10000, 25000, 5000]);
  });

  it('keeps moments far enough apart that their clips do not overlap', () => {
    const a = analysis({ shots: [shot(10_000, { errRadii: 5 }), shot(11_000, { errRadii: 4 }), shot(14_000, { errRadii: 3 })] });
    expect(times(evidenceTimes('miss-overshoot', a))).toEqual([10_000, 14_000]);
  });

  it('caps at five moments', () => {
    const a = analysis({ shots: Array.from({ length: 9 }, (_, i) => shot(i * 5000, { errRadii: i })) });
    expect(evidenceTimes('miss-overshoot', a)).toHaveLength(MOMENTS_PER_RECORDING);
  });

  it('is empty when nothing matches', () => {
    expect(evidenceTimes('miss-early', analysis({ shots: [shot(1)] }))).toEqual([]);
    expect(evidenceTimes('trails', analysis({}))).toEqual([]);
    expect(evidenceTimes('unknown', analysis({ shots: [shot(1)] }))).toEqual([]);
  });

  it('leaning right: misses with the target to the left of the crosshair', () => {
    const a = analysis({ shots: [shot(5000, { errX: -0.5 }), shot(10000, { errX: 0.8 }), shot(15000, { errX: -1.5 })] });
    expect(times(evidenceTimes('lean-right', a))).toEqual([15000, 5000]);
    expect(times(evidenceTimes('lean-left', a))).toEqual([10000]);
  });

  it('slow reaction: the slowest starts, at the time the target appeared', () => {
    const a = analysis({ flicks: [flick(5000, 200), flick(10000, 500), flick(15000, null)] });
    expect(times(evidenceTimes('slow-reaction', a))).toEqual([10000 - 100 - 500, 5000 - 100 - 200]);
  });

  it('trailing and leading use the longest tracking misses of that kind', () => {
    const track = {
      states: [],
      events: [],
      misses: [
        miss(10_000, { startT: 0, endT: 50 }),
        miss(20_000, { startT: 0, endT: 400 }),
        miss(30_000, { kind: 'overshoot' }),
        miss(40_000, { group: 'dash', kind: 'undershoot', distDeg: 3 }),
        miss(50_000, { group: 'dash', kind: 'landed', distDeg: 0 }),
      ],
    };
    expect(times(evidenceTimes('trails', analysis({ track })))).toEqual([20_000, 10_000]);
    expect(times(evidenceTimes('tracking-undershoot', analysis({ track })))).toEqual([20_000, 10_000]);
    expect(times(evidenceTimes('leads', analysis({ track })))).toEqual([30_000]);
    expect(times(evidenceTimes('dash-flicks', analysis({ track })))).toEqual([40_000]);
  });

  it('slow turns: the turns followed slowest', () => {
    const ev = (t: number, followMs: number | null, kind: 'turn' | 'dash' = 'turn') => ({ kind, targetId: 1, t, markT: t, followMs, distDeg: 1, lostMs: 0, lost: false });
    const track = { states: [], misses: [], events: [ev(5000, 150), ev(10000, 400), ev(15000, null), ev(20000, 900, 'dash')] };
    expect(times(evidenceTimes('slow-turns', analysis({ track })))).toEqual([10000, 5000]);
  });

  it('shaking: the longest stretches', () => {
    const shake = [
      { start: 1000, end: 2000, spikes: 8 },
      { start: 10_000, end: 14_000, spikes: 30 },
      { start: 20_000, end: 22_000, spikes: 15 },
    ];
    const ms = evidenceTimes('shaky-tracking', analysis({ shake }));
    expect(times(ms)).toEqual([12_000, 21_000, 1500]);
    expect(ms[0].label).toBe('Shaking for 4.0 s');
    expect(times(evidenceTimes('shaky-clicking', analysis({ shake })))).toEqual([12_000, 21_000, 1500]);
  });
});

describe('gatherClips', () => {
  const m = (t: number): Moment => ({ t, label: '', tone: 'off' });
  it('interleaves recordings, newest first', () => {
    const clips = gatherClips([
      { rec: 'a', moments: [m(1), m(2), m(3), m(4)] },
      { rec: 'b', moments: [m(5)] },
      { rec: 'c', moments: [m(6), m(7)] },
    ]);
    expect(clips.map((c) => `${c.rec}${c.moment.t}`)).toEqual(['a1', 'b5', 'c6', 'a2', 'c7', 'a3']);
  });

  it('caps per recording and in total', () => {
    const lists = Array.from({ length: 6 }, (_, i) => ({ rec: i, moments: [m(1), m(2), m(3), m(4), m(5)] }));
    const clips = gatherClips(lists);
    expect(clips).toHaveLength(MAX_CLIPS);
    expect(gatherClips(lists.slice(0, 1))).toHaveLength(CLIPS_PER_RECORDING);
  });
});
