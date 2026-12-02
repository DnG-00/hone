// Aim capture settings, stored in the meta table.
import { getMeta, setMeta } from '../db';

/** HSV range as the Rust side uses it (hue in degrees, may wrap). */
export interface ColorRange {
  h_min: number;
  h_max: number;
  s_min: number;
  v_min: number;
}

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
  /** Days to keep replays (0 = forever); summaries are kept regardless. */
  retentionDays: number;
}

export const KOVAAKS_EXE = 'FPSAimTrainer-Win64-Shipping.exe';

export const DEFAULT_GAMES: AimGame[] = [
  { exe: KOVAAKS_EXE, name: "KovaaK's", hfov: null, cm360: null, dpi: null, color: null },
  { exe: 'AimLab_tb.exe', name: 'Aim Lab', hfov: null, cm360: null, dpi: null, color: null },
  { exe: 'Aimbeast.exe', name: 'Aimbeast', hfov: null, cm360: null, dpi: null, color: null },
];

export const DEFAULT_SETTINGS: AimSettings = {
  enabled: false,
  games: DEFAULT_GAMES,
  rateHz: 60,
  crop: 0.5,
  retentionDays: 30,
};

const KEY = 'aimSettings';

export async function loadAimSettings(): Promise<AimSettings> {
  const saved = await getMeta<Partial<AimSettings>>(KEY);
  return { ...DEFAULT_SETTINGS, ...saved };
}

export async function saveAimSettings(s: AimSettings): Promise<void> {
  await setMeta(KEY, s);
}

export const isKovaaks = (exe: string | null | undefined) => exe?.toLowerCase() === KOVAAKS_EXE.toLowerCase();

export function gameName(settings: AimSettings | undefined, exe: string): string {
  return settings?.games.find((g) => g.exe.toLowerCase() === exe.toLowerCase())?.name || exe.replace(/\.exe$/i, '');
}
