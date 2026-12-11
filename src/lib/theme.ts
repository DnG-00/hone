// Themes: values for the CSS variables in index.css. Built-in Light/Dark, the
// OS choice (System), and themes imported from .json or .css files.
import { getMeta, setMeta } from './db';

export const TOKENS = [
  'bg',
  'surface',
  'surface-2',
  'surface-3',
  'border',
  'border-strong',
  'ink',
  'ink-2',
  'ink-3',
  'accent',
  'accent-ink',
  'accent-soft',
  'ring',
  'radius',
  'series-1',
  'series-2',
  'series-3',
  'good',
  'bad',
  'warn',
  'miss-1',
  'miss-2',
  'miss-3',
  'miss-4',
  'miss-5',
  'miss-6',
  'trail',
  'hit',
  'flick-over',
  'flick-under',
] as const;

export type Token = (typeof TOKENS)[number];
export type Tokens = Record<Token, string>;
export type Mode = 'light' | 'dark';

export interface Theme {
  /** Unique; built-ins are 'light' and 'dark'. */
  id: string;
  name: string;
  mode: Mode;
  tokens: Tokens;
}

/** Same values as :root in index.css. */
export const LIGHT: Tokens = {
  bg: '#f4f4f2',
  surface: '#fcfcfb',
  'surface-2': '#efeeeb',
  'surface-3': '#e4e3df',
  border: '#e1e0dc',
  'border-strong': '#c9c8c2',
  ink: '#0b0b0b',
  'ink-2': '#52514e',
  'ink-3': '#7a7974',
  accent: '#2a78d6',
  'accent-ink': '#ffffff',
  'accent-soft': '#e3eefb',
  ring: '#2a78d6',
  radius: '8px',
  'series-1': '#2a78d6',
  'series-2': '#eb6834',
  'series-3': '#1baf7a',
  good: '#008300',
  bad: '#c43a39',
  warn: '#b7791f',
  'miss-1': '#257de0',
  'miss-2': '#f47230',
  'miss-3': '#00b894',
  'miss-4': '#f2a600',
  'miss-5': '#ee7fac',
  'miss-6': '#6a4ce2',
  trail: '#6b6b6b',
  hit: '#008300',
  'flick-over': '#8b3fd9',
  'flick-under': '#b58900',
};

/** Same values as the dark block in index.css. */
export const DARK: Tokens = {
  bg: '#121211',
  surface: '#1a1a19',
  'surface-2': '#242422',
  'surface-3': '#2e2e2b',
  border: '#2f2f2c',
  'border-strong': '#45453f',
  ink: '#f0efec',
  'ink-2': '#c3c2b7',
  'ink-3': '#8f8e86',
  accent: '#3987e5',
  'accent-ink': '#ffffff',
  'accent-soft': '#1c2a3b',
  ring: '#5a9cec',
  radius: '8px',
  'series-1': '#3987e5',
  'series-2': '#d95926',
  'series-3': '#199e70',
  good: '#3fb950',
  bad: '#e66767',
  warn: '#e0a040',
  'miss-1': '#338ced',
  'miss-2': '#e76624',
  'miss-3': '#00a888',
  'miss-4': '#d28e05',
  'miss-5': '#e24d8b',
  'miss-6': '#9887ef',
  trail: '#bdbdbd',
  hit: '#3fb950',
  'flick-over': '#b48cf2',
  'flick-under': '#f2c230',
};

const theme = (id: string, name: string, mode: Mode, tokens: Partial<Tokens>): Theme => ({
  id,
  name,
  mode,
  // Hits in replays follow the theme's "good" colour unless set.
  tokens: { ...(mode === 'light' ? LIGHT : DARK), ...(tokens.good ? { hit: tokens.good } : {}), ...tokens },
});

export const BUILT_IN: Theme[] = [
  theme('light', 'Light', 'light', {}),
  theme('dark', 'Dark', 'dark', {}),
  // Deep blue-black with a cyan accent.
  theme('midnight', 'Midnight', 'dark', {
    bg: '#0b0f17',
    surface: '#111723',
    'surface-2': '#18202e',
    'surface-3': '#212b3b',
    border: '#1f2838',
    'border-strong': '#33405a',
    ink: '#e6edf7',
    'ink-2': '#a9b6c9',
    'ink-3': '#71809a',
    accent: '#22b8e6',
    'accent-ink': '#04121a',
    'accent-soft': '#0f2b38',
    ring: '#4cc9ef',
  }),
  // Warm charcoal with an orange accent.
  theme('ember', 'Ember', 'dark', {
    bg: '#14110f',
    surface: '#1c1815',
    'surface-2': '#26201c',
    'surface-3': '#302823',
    border: '#2e2722',
    'border-strong': '#4a3e35',
    ink: '#f3ece6',
    'ink-2': '#cbbdb1',
    'ink-3': '#958679',
    accent: '#f08a3c',
    'accent-ink': '#1a0c02',
    'accent-soft': '#3a2313',
    ring: '#f5a466',
    'miss-2': '#e05a8a',
  }),
  // Dark green-grey with a green accent.
  theme('forest', 'Forest', 'dark', {
    bg: '#0f1412',
    surface: '#151c19',
    'surface-2': '#1d2622',
    'surface-3': '#26312c',
    border: '#24302a',
    'border-strong': '#3a4a42',
    ink: '#e8f0ec',
    'ink-2': '#b2c2ba',
    'ink-3': '#7b8d84',
    accent: '#3fbf7f',
    'accent-ink': '#04140c',
    'accent-soft': '#16322a',
    ring: '#5fd197',
    good: '#7fd36b',
    'miss-3': '#e0c341',
  }),
  // Pure black with a violet accent, for OLED screens.
  theme('oled', 'OLED black', 'dark', {
    bg: '#000000',
    surface: '#0a0a0a',
    'surface-2': '#141414',
    'surface-3': '#1e1e1e',
    border: '#1c1c1c',
    'border-strong': '#333333',
    accent: '#9b7cff',
    'accent-ink': '#0c0520',
    'accent-soft': '#21183d',
    ring: '#b39cff',
  }),
  // Warm off-white paper with an ink-blue accent.
  theme('paper', 'Paper', 'light', {
    bg: '#f3efe6',
    surface: '#fbf8f2',
    'surface-2': '#ece6da',
    'surface-3': '#e1d9ca',
    border: '#ddd5c6',
    'border-strong': '#c4b9a5',
    ink: '#1f1b16',
    'ink-2': '#4f473d',
    'ink-3': '#7d7366',
    accent: '#2d5a9e',
    'accent-soft': '#e1e8f3',
    ring: '#2d5a9e',
  }),
  // Maximum contrast: black on white, strong borders.
  theme('contrast', 'High contrast', 'light', {
    bg: '#ffffff',
    surface: '#ffffff',
    'surface-2': '#ececec',
    'surface-3': '#d6d6d6',
    border: '#5c5c5c',
    'border-strong': '#000000',
    ink: '#000000',
    'ink-2': '#1a1a1a',
    'ink-3': '#3d3d3d',
    accent: '#0040c1',
    'accent-soft': '#d9e4ff',
    ring: '#000000',
    good: '#006400',
    bad: '#b00000',
  }),
];

/** Checks a token value; the default only accepts simple colours and lengths (tests run without CSS.supports). */
export type ValueCheck = (token: Token, value: string) => boolean;

const SIMPLE_COLOR = /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color)\([^;{}()]*\)|[a-z]+)$/i;
const LENGTH = /^\d+(\.\d+)?(px|rem|em)$|^0$/;

export const checkValue: ValueCheck = (token, value) => {
  if (token === 'radius') return LENGTH.test(value);
  if (typeof CSS !== 'undefined' && CSS.supports) return SIMPLE_COLOR.test(value) && CSS.supports('color', value);
  return SIMPLE_COLOR.test(value);
};

const isToken = (k: string): k is Token => (TOKENS as readonly string[]).includes(k);

/** Known tokens with valid values; everything else is dropped. */
export function cleanTokens(raw: Record<string, unknown>, check: ValueCheck = checkValue): Partial<Tokens> {
  const out: Partial<Tokens> = {};
  for (const [k0, v] of Object.entries(raw)) {
    const k = k0.replace(/^--/, '').trim();
    if (!isToken(k) || typeof v !== 'string') continue;
    const value = v.trim();
    if (value && check(k, value)) out[k] = value;
  }
  return out;
}

/** `--name: value;` declarations from a CSS file (selectors and other rules are ignored). */
export function parseCssTokens(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of text.matchAll(/--([a-z0-9-]+)\s*:\s*([^;{}]+);/gi)) out[m[1].toLowerCase()] = m[2].trim();
  return out;
}

/** Guess light or dark from the background's brightness. */
export function guessMode(bg: string | undefined): Mode {
  const m = bg?.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return 'dark';
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 128 ? 'light' : 'dark';
}

/**
 * A theme from a file's text: JSON (`{ name, mode, tokens }`, or a plain token
 * map) or CSS custom properties. Missing tokens come from Light or Dark.
 */
export function parseTheme(text: string, fileName: string, check: ValueCheck = checkValue): Theme {
  const base = fileName.replace(/\.[^.]+$/, '') || 'Imported theme';
  let name = base;
  let mode: Mode | undefined;
  let raw: Record<string, unknown>;
  if (/\.json$/i.test(fileName) || text.trim().startsWith('{')) {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error('The theme file is not valid JSON.');
    }
    if (!json || typeof json !== 'object') throw new Error('The theme file should hold an object.');
    const o = json as Record<string, unknown>;
    if (typeof o.name === 'string' && o.name.trim()) name = o.name.trim().slice(0, 60);
    if (o.mode === 'light' || o.mode === 'dark') mode = o.mode;
    raw = o.tokens && typeof o.tokens === 'object' ? (o.tokens as Record<string, unknown>) : o;
  } else {
    raw = parseCssTokens(text);
  }
  const tokens = cleanTokens(raw, check);
  if (!Object.keys(tokens).length) throw new Error('No theme colours found. Use the names from an exported theme, e.g. "bg" or "--accent".');
  mode ??= guessMode(tokens.bg);
  // As built-in themes: hits in replays follow the theme's "good" colour unless set.
  return { id: `user-${Date.now().toString(36)}`, name, mode, tokens: { ...(mode === 'light' ? LIGHT : DARK), ...(tokens.good ? { hit: tokens.good } : {}), ...tokens } };
}

/** A theme as an editable JSON file. */
export const exportTheme = (t: Theme) => JSON.stringify({ name: t.name, mode: t.mode, tokens: t.tokens }, null, 2);

// ---- choice and storage ----------------------------------------------------

/** 'system', a built-in id, or an imported theme's id. */
export type ThemeChoice = string;

const CHOICE_KEY = 'theme';
const USER_KEY = 'userThemes';
/** Copy of the active theme in localStorage, read synchronously before the first paint. */
const CACHE_KEY = 'hone.theme';

export const systemMode = (): Mode => (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

export function resolveTheme(choice: ThemeChoice, user: readonly Theme[], mode: Mode): Theme {
  if (choice === 'system') return BUILT_IN.find((t) => t.mode === mode)!;
  return [...BUILT_IN, ...user].find((t) => t.id === choice) ?? BUILT_IN.find((t) => t.mode === mode)!;
}

// ---- replay colours ---------------------------------------------------------

/** Colours of recording replays (trail, hits, miss kinds) the user can set, on top of any theme. */
export const REPLAY_TOKENS = ['trail', 'hit', 'miss-1', 'miss-2', 'flick-over', 'flick-under', 'miss-3', 'miss-4', 'miss-5', 'miss-6'] as const satisfies readonly Token[];
export type ReplayToken = (typeof REPLAY_TOKENS)[number];
export type ReplayColours = Partial<Record<ReplayToken, string>>;

const REPLAY_KEY = 'replayColours';
const REPLAY_CACHE_KEY = 'hone.replayColours';

/** The applied theme (null = System) and replay colours, to apply again when either changes. */
let current: Theme | null = null;
let replayColours: ReplayColours = {};

/** Only replay tokens with valid colours. */
export const cleanReplayColours = (raw: Record<string, unknown>, check: ValueCheck = checkValue): ReplayColours => {
  const t = cleanTokens(raw, check);
  return Object.fromEntries(REPLAY_TOKENS.filter((k) => t[k]).map((k) => [k, t[k]]));
};

/** Set the variables on <html>; System clears them so index.css follows the OS. Replay colours go on top. */
export function applyTheme(t: Theme | null): void {
  current = t;
  const root = document.documentElement;
  for (const k of TOKENS) root.style.removeProperty(`--${k}`);
  root.style.removeProperty('color-scheme');
  if (t) {
    // Themes saved before a colour existed don't have it: use the default's ("good" for hits).
    const base = t.mode === 'light' ? LIGHT : DARK;
    const value = (k: Token) => t.tokens[k] ?? (k === 'hit' ? t.tokens.good : undefined) ?? base[k];
    for (const k of TOKENS) root.style.setProperty(`--${k}`, value(k));
    root.style.setProperty('color-scheme', t.mode);
  }
  for (const [k, v] of Object.entries(replayColours)) root.style.setProperty(`--${k}`, v);
}

/** Before React renders: apply the cached theme and replay colours, if any. */
export function applyCachedTheme(): void {
  try {
    replayColours = cleanReplayColours(JSON.parse(localStorage.getItem(REPLAY_CACHE_KEY) ?? '{}'));
  } catch {
    /* a broken cache just means the theme's colours */
  }
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    applyTheme(cached ? (JSON.parse(cached) as Theme) : null);
  } catch {
    /* a broken cache just means the default theme */
  }
}

/** Everything showing the replay colours (several settings places), told when they change. */
const listeners = new Set<() => void>();

export const getReplayColours = (): ReplayColours => replayColours;

export function subscribeReplayColours(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setReplayColours(c: ReplayColours): void {
  replayColours = c;
  applyTheme(current);
  localStorage.setItem(REPLAY_CACHE_KEY, JSON.stringify(c));
  for (const fn of listeners) fn();
}

/** Read the saved replay colours (the cache applied at start may be missing or old). */
export async function loadReplayColours(): Promise<ReplayColours> {
  const saved = cleanReplayColours((await getMeta<Record<string, unknown>>(REPLAY_KEY)) ?? {});
  if (JSON.stringify(saved) !== JSON.stringify(replayColours)) setReplayColours(saved);
  return saved;
}

/** Save and apply replay colours (a missing one uses the theme's). */
export async function saveReplayColours(c: ReplayColours): Promise<void> {
  setReplayColours(cleanReplayColours(c));
  await setMeta(REPLAY_KEY, replayColours);
}

export async function loadThemes(): Promise<{ choice: ThemeChoice; user: Theme[] }> {
  return { choice: (await getMeta<ThemeChoice>(CHOICE_KEY)) ?? 'system', user: (await getMeta<Theme[]>(USER_KEY)) ?? [] };
}

/** Save and apply a choice. */
export async function chooseTheme(choice: ThemeChoice, user: readonly Theme[]): Promise<void> {
  await setMeta(CHOICE_KEY, choice);
  const t = choice === 'system' ? null : resolveTheme(choice, user, systemMode());
  applyTheme(t);
  if (t) localStorage.setItem(CACHE_KEY, JSON.stringify(t));
  else localStorage.removeItem(CACHE_KEY);
}

export async function saveUserThemes(user: readonly Theme[]): Promise<void> {
  await setMeta(USER_KEY, user);
}
