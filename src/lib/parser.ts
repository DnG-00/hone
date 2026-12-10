import Papa from 'papaparse';
import type { KillEvent, Run } from './types';

/**
 * "<Scenario> - Challenge - YYYY.MM.DD-HH.MM.SS Stats.csv"
 * The scenario name may itself contain " - ", so the greedy first group
 * plus the anchored tail picks the last mode/date pair.
 */
const FILENAME_RE =
  /^(.+) - ([A-Za-z][A-Za-z ]*?) - (\d{4})\.(\d{2})\.(\d{2})-(\d{2})\.(\d{2})\.(\d{2}) Stats\.csv$/;

export interface FilenameInfo {
  scenario: string;
  mode: string;
  playedAt: Date;
}

export function parseFilename(filename: string): FilenameInfo | null {
  // Strip any folder prefix (webkitRelativePath gives "stats/<file>").
  const base = filename.split(/[\\/]/).pop() ?? filename;
  const m = FILENAME_RE.exec(base);
  if (!m) return null;
  const [, scenario, mode, y, mo, d, h, mi, s] = m;
  const playedAt = new Date(+y, +mo - 1, +d, +h, +mi, +s);
  if (Number.isNaN(playedAt.getTime())) return null;
  return { scenario, mode, playedAt };
}

export function isStatsFile(filename: string): boolean {
  return parseFilename(filename) !== null;
}

export class ParseError extends Error {}

/** Raw sections of a stats CSV, before mapping to a Run. */
export interface ParsedStats {
  /** Kill-log rows keyed by header. Empty for tracking scenarios. */
  kills: Record<string, string>[];
  /** Weapon table rows keyed by header. */
  weapons: Record<string, string>[];
  /** "Key:,Value" pairs, key without the trailing colon. */
  values: Record<string, string>;
}

/**
 * Decode a stats file. KovaaK's (Unreal Engine) may write UTF-8 or UTF-16,
 * so detect the encoding from the BOM or the byte pattern instead of assuming UTF-8.
 */
export function decodeStats(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  // No BOM: ASCII text in UTF-16 has a zero in every other byte.
  const sample = bytes.subarray(0, 200);
  let oddZeros = 0;
  let evenZeros = 0;
  sample.forEach((b, i) => {
    if (b !== 0) return;
    if (i % 2) oddZeros++;
    else evenZeros++;
  });
  if (oddZeros > sample.length / 4) return new TextDecoder('utf-16le').decode(bytes);
  if (evenZeros > sample.length / 4) return new TextDecoder('utf-16be').decode(bytes);
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Split a stats CSV into its three sections.
 * Does not rely on blank lines between sections: a row whose first cell ends
 * in ":" is always a summary value (kill rows start with a number, weapon rows
 * with a weapon name).
 */
export function parseStatsCsv(text: string): ParsedStats {
  // KovaaK's mixes \r\n and \n line endings within one file, and PapaParse
  // picks a single newline style, so normalise them first.
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const { data } = Papa.parse<string[]>(normalized, {
    delimiter: ',',
    newline: '\n',
    skipEmptyLines: false,
  });

  const kills: Record<string, string>[] = [];
  const weapons: Record<string, string>[] = [];
  const values: Record<string, string> = {};

  let section: 'none' | 'kills' | 'weapons' = 'none';
  let header: string[] = [];

  for (const raw of data) {
    const row = raw.map((c) => c.trim());
    const first = row[0] ?? '';

    if (row.every((c) => c === '')) {
      section = 'none';
      continue;
    }
    if (first.endsWith(':')) {
      section = 'none';
      values[first.slice(0, -1).trim()] = row[1] ?? '';
      continue;
    }
    if (first === 'Kill #') {
      section = 'kills';
      header = row;
      continue;
    }
    if (first === 'Weapon') {
      section = 'weapons';
      header = row;
      continue;
    }
    if (section === 'kills' || section === 'weapons') {
      const rec: Record<string, string> = {};
      header.forEach((key, i) => {
        if (key) rec[key] = row[i] ?? '';
      });
      (section === 'kills' ? kills : weapons).push(rec);
    }
  }

  return { kills, weapons, values };
}

function num(v: string | undefined): number | null {
  if (v === undefined || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * The kill log with real times. Rows only give the time of day, so the date
 * comes from the filename (written when the run ended); a time later than
 * that is from the day before (a run across midnight).
 */
export function parseKillLog(kills: Record<string, string>[], endedAt: Date): KillEvent[] {
  const out: KillEvent[] = [];
  for (const k of kills) {
    const m = /^(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(k['Timestamp'] ?? '');
    const shots = num(k['Shots']);
    const hits = num(k['Hits']);
    if (!m || shots === null || hits === null) continue;
    const at = new Date(endedAt);
    at.setHours(+m[1], +m[2], +m[3], +(m[4] ?? '0').padEnd(3, '0'));
    let t = at.getTime();
    if (t > endedAt.getTime() + 60_000) t -= 86_400_000;
    out.push({ t, shots, hits });
  }
  return out;
}

/** Parse one stats file into a Run. Throws ParseError on unusable input. */
export function parseRun(filename: string, text: string): Run {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  const info = parseFilename(base);
  if (!info) throw new ParseError(`Not a KovaaK's stats filename: ${base}`);

  const { values, weapons, kills: killRows } = parseStatsCsv(text);
  const v = (k: string) => values[k];

  const score = num(v('Score'));
  if (score === null) {
    const keys = Object.keys(values);
    throw new ParseError(
      keys.length
        ? `No "Score:" line (found ${keys.slice(0, 5).join(', ')}${keys.length > 5 ? ', …' : ''})`
        : `No "Key:,Value" lines found. First line: ${JSON.stringify(text.slice(0, 80))}`,
    );
  }

  // Prefer the summary counters; fall back to summing the weapon table.
  let hits = num(v('Hit Count'));
  let misses = num(v('Miss Count'));
  if (hits === null || misses === null) {
    const shots = weapons.reduce((a, w) => a + (num(w['Shots']) ?? 0), 0);
    const wHits = weapons.reduce((a, w) => a + (num(w['Hits']) ?? 0), 0);
    hits ??= wHits;
    misses ??= Math.max(0, shots - wHits);
  }
  const total = hits + misses;

  const kills = num(v('Kills')) ?? 0;
  const avgTtkRaw = num(v('Avg TTK'));
  const sensScale = v('Sens Scale') ?? '';
  const horizSens = num(v('Horiz Sens')) ?? 0;

  return {
    id: base,
    scenario: v('Scenario') || info.scenario,
    scenarioHash: v('Hash') ?? '',
    playedAt: info.playedAt,
    score,
    hits,
    misses,
    accuracy: total > 0 ? hits / total : 0,
    kills,
    avgTtk: kills > 0 && avgTtkRaw !== null && avgTtkRaw > 0 ? avgTtkRaw : null,
    sensCm360: sensScale.toLowerCase() === 'cm/360' && horizSens > 0 ? horizSens : null,
    sensScale,
    horizSens,
    dpi: num(v('DPI')),
    fov: num(v('FOV')) ?? 0,
    fovScale: v('FOVScale') ?? '',
    avgFps: num(v('Avg FPS')) ?? 0,
    gameVersion: v('Game Version') ?? '',
    mode: info.mode,
    challengeStart: v('Challenge Start') || null,
    pauseCount: num(v('Pause Count')) ?? 0,
    killLog: parseKillLog(killRows, info.playedAt),
  };
}
