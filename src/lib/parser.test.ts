import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeStats, parseFilename, parseKillLog, parseRun, parseStatsCsv, ParseError } from './parser';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const load = (name: string) => readFileSync(join(FIXTURES, name), 'utf8');
const fixture = (prefix: string) => readdirSync(FIXTURES).find((f) => f.startsWith(prefix))!;

describe('parseFilename', () => {
  it('extracts scenario, mode and local date', () => {
    const info = parseFilename('Whisphere Small & Slow 75% - Challenge - 2026.10.28-20.53.24 Stats.csv');
    expect(info?.scenario).toBe('Whisphere Small & Slow 75%');
    expect(info?.mode).toBe('Challenge');
    expect(info?.playedAt).toEqual(new Date(2026, 9, 28, 20, 53, 24));
  });

  it('keeps " - " inside scenario names', () => {
    const info = parseFilename('VT Pasu - Intermediate - S5 - Challenge - 2026.01.02-03.04.05 Stats.csv');
    expect(info?.scenario).toBe('VT Pasu - Intermediate - S5');
  });

  it('strips folder prefixes', () => {
    expect(parseFilename('stats/A - Challenge - 2026.01.02-03.04.05 Stats.csv')?.scenario).toBe('A');
    expect(parseFilename('C:\\stats\\A - Challenge - 2026.01.02-03.04.05 Stats.csv')?.scenario).toBe('A');
  });

  it('rejects other files', () => {
    expect(parseFilename('notes.txt')).toBeNull();
    expect(parseFilename('A - Challenge - 2026.01.02 Stats.csv')).toBeNull();
  });
});

describe('parseStatsCsv', () => {
  it('splits the three sections', () => {
    const p = parseStatsCsv(load(fixture('1w4ts')));
    expect(p.kills).toHaveLength(3);
    expect(p.kills[0]['TTK']).toBe('0.512s');
    expect(p.weapons).toEqual([
      { Weapon: 'pistol', Shots: '4', Hits: '3', 'Damage Done': '300.0', 'Damage Possible': '300.0' },
    ]);
    expect(p.values['Scenario']).toBe('1w4ts Voltaic');
    expect(p.values['Challenge Start']).toBe('18:09:05.608');
  });

  it('handles an empty kill log (tracking)', () => {
    const p = parseStatsCsv(load(fixture('Whisphere')));
    expect(p.kills).toEqual([]);
    expect(p.weapons[0]['Weapon']).toBe('LG');
  });

  it('does not need blank lines between sections', () => {
    const p = parseStatsCsv(load(fixture('1w4ts')).replace(/\n\n/g, '\n'));
    expect(p.kills).toHaveLength(3);
    expect(p.weapons).toHaveLength(1);
    expect(p.values['Score']).toBe('312.5');
    expect(p.values['Kills']).toBe('3');
  });

  it('handles mixed CRLF and LF line endings in one file', () => {
    // Real KovaaK's files end most lines with \r\n but part of the summary with \n.
    const lines = load(fixture('Whisphere')).trimEnd().split('\n');
    const start = lines.findIndex((l) => l.startsWith('Deaths:'));
    const end = lines.findIndex((l) => l.startsWith('Input Lag:'));
    const text = lines.map((l, i) => l + (i >= start - 1 && i < end - 1 ? '\n' : '\r\n')).join('');
    const p = parseStatsCsv(text);
    expect(p.values['Score']).toBe('7740.0');
    expect(p.values['Deaths']).toBe('0');
    expect(p.values['Input Lag']).toBe('0');
  });

  it('handles CRLF line endings and a BOM', () => {
    const text = '\uFEFF' + load(fixture('Whisphere')).replace(/\n/g, '\r\n');
    expect(parseStatsCsv(text).values['Score']).toBe('7740.0');
  });
});

describe('parseRun', () => {
  it('parses Whisphere (score = hits)', () => {
    const name = fixture('Whisphere');
    const run = parseRun(name, load(name));
    expect(run).toMatchObject({
      id: name,
      scenario: 'Whisphere Small & Slow 75%',
      score: 7740,
      hits: 7740,
      misses: 15270,
      kills: 0,
      avgTtk: null,
      sensCm360: 27,
      dpi: 1600,
      fov: 103,
      fovScale: 'Overwatch',
      avgFps: 237.4,
      gameVersion: expect.stringMatching(/^3\.9\.3/),
    });
    expect(run.accuracy).toBeCloseTo(0.336, 3);
  });

  it('parses Controlsphere (score != hits)', () => {
    const name = fixture('Controlsphere');
    const run = parseRun(name, load(name));
    expect(run.score).toBe(8775);
    expect(run.hits).toBe(2925);
    expect(run.accuracy).toBeCloseTo(0.49, 3);
  });

  it('keeps avg TTK for clicking scenarios', () => {
    const name = fixture('1w4ts');
    const run = parseRun(name, load(name));
    expect(run.kills).toBe(3);
    expect(run.avgTtk).toBeCloseTo(0.514);
    expect(run.accuracy).toBe(0.75);
  });

  it('falls back to the weapon table when counters are missing', () => {
    const name = fixture('Whisphere');
    const text = load(name).replace(/^(Hit|Miss) Count:.*$/gm, '');
    const run = parseRun(name, text);
    expect(run.hits).toBe(7740);
    expect(run.misses).toBe(23010 - 7740);
  });

  it('sets sensCm360 to null for other sens scales', () => {
    const name = fixture('Whisphere');
    const run = parseRun(name, load(name).replace('Sens Scale:,cm/360', 'Sens Scale:,Valorant'));
    expect(run.sensCm360).toBeNull();
    expect(run.sensScale).toBe('Valorant');
    expect(run.horizSens).toBe(27);
  });

  it('explains what it found when there is no score', () => {
    expect(() => parseRun(fixture('Whisphere'), 'Kills:,0\nDeaths:,0')).toThrow(/found Kills, Deaths/);
    expect(() => parseRun(fixture('Whisphere'), 'garbage')).toThrow(/First line: "garbage"/);
  });

  it('throws on bad input', () => {
    expect(() => parseRun('x.csv', '')).toThrow(ParseError);
    expect(() => parseRun(fixture('Whisphere'), 'Kills:,0')).toThrow(/No "Score:" line/);
  });
});

describe('decodeStats', () => {
  const text = load(fixture('Whisphere')).replace(/\n/g, '\r\n');
  const utf16 = (le: boolean, bom: boolean) => {
    const out = new Uint8Array((text.length + (bom ? 1 : 0)) * 2);
    const view = new DataView(out.buffer);
    let o = 0;
    if (bom) view.setUint16((o += 2) - 2, 0xfeff, le);
    for (let i = 0; i < text.length; i++) view.setUint16((o += 2) - 2, text.charCodeAt(i), le);
    return out;
  };

  it('decodes UTF-8, with or without BOM', () => {
    const bytes = new TextEncoder().encode(text);
    expect(decodeStats(bytes)).toBe(text);
    expect(decodeStats(new Uint8Array([0xef, 0xbb, 0xbf, ...bytes]))).toBe(text);
  });

  it('decodes UTF-16 LE/BE, with or without BOM', () => {
    expect(decodeStats(utf16(true, true))).toBe(text);
    expect(decodeStats(utf16(false, true))).toBe(text);
    expect(decodeStats(utf16(true, false))).toBe(text);
  });

  it('parses a UTF-16 file end to end', () => {
    const name = fixture('Whisphere');
    expect(parseRun(name, decodeStats(utf16(true, true))).score).toBe(7740);
  });
});

describe('parseKillLog', () => {
  const row = (Timestamp: string, Shots: string, Hits: string) => ({ Timestamp, Shots, Hits });
  it('gives each kill a real time from the run date', () => {
    const ended = new Date(2026, 11, 10, 12, 39, 12);
    const log = parseKillLog([row('12:38:14.593', '2', '1'), row('12:38:18.022', '3', '1'), row('bad', '1', '1')], ended);
    expect(log).toEqual([
      { t: new Date(2026, 11, 10, 12, 38, 14, 593).getTime(), shots: 2, hits: 1 },
      { t: new Date(2026, 11, 10, 12, 38, 18, 22).getTime(), shots: 3, hits: 1 },
    ]);
  });
  it('puts kills before midnight on the day before', () => {
    const log = parseKillLog([row('23:59:58.5', '1', '1')], new Date(2026, 11, 11, 0, 0, 30));
    expect(log[0].t).toBe(new Date(2026, 11, 10, 23, 59, 58, 500).getTime());
  });
  it('reads the kill log of a whole file', () => {
    const name = fixture('1w4ts');
    expect(parseRun(name, load(name)).killLog).toHaveLength(3);
  });
});
