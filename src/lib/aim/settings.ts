// Aim capture settings, stored in the meta table.
import { getMeta, setMeta } from '../db';

/** HSV range as the Rust side uses it (hue in degrees, may wrap). */
export interface ColorRange {
  h_min: number;
  h_max: number;
  s_min: number;
  v_min: number;
  /** Most saturation allowed (low = white/grey targets); 1 when missing. */
  s_max?: number;
  /** The colour the user entered, when it came from one (for showing it). */
  rgb?: [number, number, number];
}

/** Bright white targets (e.g. KovaaK's Tile Frenzy); same as the Rust side. */
export const WHITE: ColorRange = { h_min: 0, h_max: 360, s_min: 0, v_min: 0.85, s_max: 0.2 };
export const isWhite = (c: ColorRange) => (c.s_max ?? 1) < 0.5;

export interface AimGame {
  /** Process name, e.g. "FPSAimTrainer-Win64-Shipping.exe". */
  exe: string;
  name: string;
  /** Horizontal FOV in degrees (KovaaK's recordings use the run's FOV instead). */
  hfov: number | null;
  cm360: number | null;
  dpi: number | null;
  /** Target colour; null = pick automatically. */
  color: ColorRange | null;
}

export interface AimSettings {
  enabled: boolean;
  games: AimGame[];
  /** Frames analysed per second. */
  rateHz: number;
  /** Share of the game area (width and height) captured around the crosshair. */
  crop: number;
  /** Remove replays and videos older than this many days (0 = no limit). Summaries are kept. */
  retentionDays: number;
  /** Remove the oldest replays and videos once they use more than this many GB (0 = no limit). */
  maxStorageGB: number;
  /** Keep replays and videos of only the newest this many recordings (0 = no limit). */
  maxRecordings: number;
  /** Delete KovaaK's attempts that were restarted or quit (they get no stats file, so no name). */
  dropUnfinished: boolean;
  /** Whose PB recordings the cleanup rules keep automatically: benchmark scenarios', every scenario's, or none. */
  autoKeepPbs: 'benchmarks' | 'all' | 'off';
  /** Folder for the video copies; empty = the app data folder. */
  videoFolder: string;
  /** Re-encode videos smaller while you're not playing: at high or medium quality, or not at all. */
  compressVideos: 'medium' | 'high' | 'off';
  /** Copy Steam's background game recording of each recording (desktop app). */
  steamVideo: boolean;
  /** Steam's game recording folder; empty = find it automatically. */
  steamFolder: string;
  /** Version of the saved settings, for one-time migrations. */
  version: number;
}

export const KOVAAKS_EXE = 'FPSAimTrainer-Win64-Shipping.exe';

/** KovaaK's only for now: support for other aim trainers is in progress (the capture also refuses others). */
export const DEFAULT_GAMES: AimGame[] = [{ exe: KOVAAKS_EXE, name: "KovaaK's", hfov: null, cm360: null, dpi: null, color: null }];

export const DEFAULT_SETTINGS: AimSettings = {
  enabled: false,
  games: DEFAULT_GAMES,
  rateHz: 60,
  crop: 0.5,
  retentionDays: 30,
  maxStorageGB: 0,
  maxRecordings: 0,
  dropUnfinished: true,
  autoKeepPbs: 'benchmarks',
  videoFolder: '',
  compressVideos: 'medium',
  steamVideo: true,
  steamFolder: '',
  version: 2,
};

const KEY = 'aimSettings';

export async function loadAimSettings(): Promise<AimSettings> {
  return migrateAimSettings(await getMeta<Partial<AimSettings>>(KEY));
}

/**
 * Saved settings over the defaults. Version 2 turned Steam video on by default:
 * settings saved before then hold the old default (off), so it is switched on once.
 */
export function migrateAimSettings(saved: Partial<AimSettings> | undefined): AimSettings {
  const s = { ...DEFAULT_SETTINGS, ...saved };
  if (saved && (saved.version ?? 1) < 2) s.steamVideo = true;
  // KovaaK's only (keeping its own FOV, sensitivity and colour); other games saved before are dropped.
  s.games = [s.games?.find((g) => isKovaaks(g.exe.trim())) ?? DEFAULT_GAMES[0]];
  s.version = DEFAULT_SETTINGS.version;
  return s;
}

export async function saveAimSettings(s: AimSettings): Promise<void> {
  await setMeta(KEY, s);
}

export const isKovaaks = (exe: string | null | undefined) => exe?.toLowerCase() === KOVAAKS_EXE.toLowerCase();

export function gameName(settings: AimSettings | undefined, exe: string): string {
  return settings?.games.find((g) => g.exe.toLowerCase() === exe.toLowerCase())?.name || exe.replace(/\.exe$/i, '');
}
