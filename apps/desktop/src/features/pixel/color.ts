/** Colours are packed like the engine expects: `r | g << 8 | b << 16 | a << 24`. */
export type Color = number;

export const pack = (r: number, g: number, b: number, a = 255): Color =>
  ((r & 255) | ((g & 255) << 8) | ((b & 255) << 16) | ((a & 255) << 24)) >>> 0;

export const unpack = (c: Color): [number, number, number, number] => [
  c & 255,
  (c >>> 8) & 255,
  (c >>> 16) & 255,
  (c >>> 24) & 255,
];

export const alphaOf = (c: Color) => (c >>> 24) & 255;
export const withAlpha = (c: Color, a: number): Color => ((c & 0x00ffffff) | ((a & 255) << 24)) >>> 0;

const hex2 = (n: number) => n.toString(16).padStart(2, "0");

/** `#RRGGBB`, or `#RRGGBBAA` when not fully opaque. */
export function toHex(c: Color): string {
  const [r, g, b, a] = unpack(c);
  return `#${hex2(r)}${hex2(g)}${hex2(b)}${a < 255 ? hex2(a) : ""}`.toUpperCase();
}

/** Accepts `RGB`, `RGBA`, `RRGGBB`, `RRGGBBAA`, with or without `#`. */
export function parseHex(text: string): Color | null {
  let h = text.trim().replace(/^#/, "");
  if (!/^[0-9a-f]+$/i.test(h)) return null;
  if (h.length === 3 || h.length === 4) h = [...h].map((ch) => ch + ch).join("");
  if (h.length !== 6 && h.length !== 8) return null;
  const n = (i: number) => Number.parseInt(h.slice(i, i + 2), 16);
  return pack(n(0), n(2), n(4), h.length === 8 ? n(6) : 255);
}

export function toCss(c: Color): string {
  const [r, g, b, a] = unpack(c);
  return `rgb(${r} ${g} ${b} / ${(a / 255).toFixed(3)})`;
}

/** h in [0, 360), s and v in [0, 1]. */
export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max / 255];
}

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [f(5), f(3), f(1)];
}

/**
 * Pulls colours out of pasted text:
 * - a ColorHunt link (`colorhunt.co/palette/222831393e4600adb5eeeeee`) — the hex codes are in the address itself;
 * - GIMP `.gpl` files (`R G B name` rows);
 * - any list of hex codes (`.hex` files, CSS, comma-separated…).
 * Duplicates are dropped, order is kept.
 */
export function parsePaletteText(text: string): Color[] {
  const out: Color[] = [];
  const add = (c: Color | null) => {
    if (c !== null && !out.includes(c)) out.push(c);
  };

  const hunt = text.match(/colorhunt\.co\/palette\/([0-9a-f]+)/i);
  if (hunt && hunt[1].length % 6 === 0) {
    for (let i = 0; i < hunt[1].length; i += 6) add(parseHex(hunt[1].slice(i, i + 6)));
    return out;
  }

  if (/^\s*GIMP Palette/i.test(text)) {
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(\s|$)/);
      if (m) add(pack(Math.min(255, +m[1]), Math.min(255, +m[2]), Math.min(255, +m[3])));
    }
    return out;
  }

  for (const m of text.matchAll(/#?\b([0-9a-f]{8}|[0-9a-f]{6})\b|#([0-9a-f]{3})\b/gi)) add(parseHex(m[1] ?? m[2]));
  return out;
}
