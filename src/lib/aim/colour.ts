// Target colours typed or picked by the user, turned into the HSV range the
// capture side matches pixels against.
import type { ColorRange } from './settings';

export type Rgb = [number, number, number];

const clamp = (n: number, hi: number) => Math.min(hi, Math.max(0, n));

/**
 * Read a colour written as hex (#f80, #ff8800, ff8800), rgb (rgb(255, 136, 0),
 * 255 136 0, 255,136,0) or hsl (hsl(32, 100%, 50%)). Null when it isn't one.
 */
export function parseColour(text: string): Rgb | null {
  const t = text.trim().toLowerCase();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(t);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
  }
  const hsl = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/.exec(t);
  if (hsl) return hslToRgb(+hsl[1], +hsl[2] / 100, +hsl[3] / 100);
  const rgb = /^(?:rgba?\()?\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[,/][\s\d.%]*)?\)?$/.exec(t);
  if (rgb) {
    const c = [rgb[1], rgb[2], rgb[3]].map(Number);
    return c.every((n) => n <= 255) ? (c.map(Math.round) as Rgb) : null;
  }
  return null;
}

export const toHex = (c: Rgb) => `#${c.map((n) => Math.round(clamp(n, 255)).toString(16).padStart(2, '0')).join('')}`;

function hslToRgb(h: number, s: number, l: number): Rgb {
  const k = (n: number) => (n + h / 30) % 12;
  const a = clamp(s, 1) * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0), f(8), f(4)].map((x) => Math.round(clamp(x, 1) * 255)) as Rgb;
}

/** Hue in degrees, saturation and value 0..1, as the capture side computes them. */
export function rgbToHsv([r, g, b]: Rgb): [number, number, number] {
  const [rf, gf, bf] = [r / 255, g / 255, b / 255];
  const max = Math.max(rf, gf, bf);
  const d = max - Math.min(rf, gf, bf);
  let h = 0;
  if (d > 0) {
    if (max === rf) h = 60 * (((gf - bf) / d) % 6);
    else if (max === gf) h = 60 * ((bf - rf) / d + 2);
    else h = 60 * ((rf - gf) / d + 4);
  }
  return [(h + 360) % 360, max ? d / max : 0, max];
}

/** Below this saturation a colour is white or grey: matched by brightness, any hue. */
const GREY_SAT = 0.25;

/**
 * The range of pixels that count as this colour. Lighting and glow shift a
 * target's colour, so it allows ±20° of hue and somewhat duller or darker
 * shades; a white or grey colour matches by brightness instead.
 */
export function rangeFromRgb(c: Rgb): ColorRange {
  const [h, s, v] = rgbToHsv(c);
  if (s < GREY_SAT) return { h_min: 0, h_max: 360, s_min: 0, s_max: Math.min(0.45, s + 0.2), v_min: Math.max(0.2, v - 0.15), rgb: c };
  return {
    h_min: (h - 20 + 360) % 360,
    h_max: (h + 20) % 360,
    s_min: Math.max(0.25, s * 0.5),
    v_min: Math.max(0.2, v * 0.5),
    s_max: 1,
    rgb: c,
  };
}

/** A colour to show for a range: the one it was made from, else its middle. */
export function rgbOfRange(r: ColorRange): Rgb {
  if (r.rgb) return r.rgb;
  if ((r.s_max ?? 1) < 0.5) return [255, 255, 255];
  const mid = (r.h_min + ((r.h_max - r.h_min + 360) % 360) / 2) % 360;
  return hslToRgb(mid, 0.9, 0.55);
}
