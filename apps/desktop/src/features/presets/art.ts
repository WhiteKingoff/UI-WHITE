/**
 * Pictures the presets draw for themselves: bars, panels and small icons.
 * Everything is made here from code, so no game or third-party art ships with them.
 */
import { tone } from "@/features/pixel/tag";

export interface Art {
  w: number;
  h: number;
  rgba: Uint8Array;
}

type Rgba = [number, number, number, number];
const hex = (h: string, alpha = 255): Rgba => [...[1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16) || 0), alpha] as Rgba;

/** A picture where `at(x, y)` gives each pixel, or null to leave it clear. */
export function paint(w: number, h: number, at: (x: number, y: number) => Rgba | null): Art {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = at(x, y);
      if (c) rgba.set(c, (y * w + x) * 4);
    }
  return { w, h, rgba };
}

/** A bar `w`×`h`: dark outline, a lighter top row and a darker bottom row. */
export function bar(w: number, h: number, color: string): Art {
  const base = hex(color);
  const rgb = base.slice(0, 3) as [number, number, number];
  return paint(w, h, (x, y) => {
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) return [16, 16, 20, 255];
    if (y === 1) return [...tone(rgb, 0.3), 255];
    if (y === h - 2 && h > 4) return [...tone(rgb, -0.3), 255];
    return base;
  });
}

/** A see-through dark panel with rounded corners and a faint edge, to put text on. */
export function panel(w: number, h: number): Art {
  return paint(w, h, (x, y) => {
    const cornerX = x === 0 || x === w - 1;
    const cornerY = y === 0 || y === h - 1;
    if (cornerX && cornerY) return null;
    if (cornerX || cornerY) return [255, 255, 255, 46];
    return [8, 10, 14, 150];
  });
}

/** A small picture drawn from rows of letters; `.` is clear. */
function sprite(rows: string[], colors: Record<string, string>): Art {
  return paint(rows[0].length, rows.length, (x, y) => {
    const c = rows[y][x];
    return c === "." ? null : hex(colors[c]);
  });
}

export const ICONS = {
  heart: sprite(
    [".oo...oo.", "ohho.orro", "ohrrorrro", "orrrrrrso", ".orrrrso.", "..orrso..", "...oso...", "....o...."],
    { o: "#2a0606", h: "#ff9a9a", r: "#e0262e", s: "#9c1218" },
  ),
  coin: sprite(
    ["..oooo..", ".oyyyyo.", "oyhyyyso", "oyhyyyso", "oyyyyyso", "oyyyyyso", ".osssso.", "..oooo.."],
    { o: "#3b2a00", y: "#f5c518", h: "#fff2a8", s: "#b8860b" },
  ),
  star: sprite(
    ["....o....", "...oyo...", "...oyo...", "oooyhyooo", ".oyyhyyo.", "..oyyyo..", ".oyysyyo.", ".oyo.oyo.", ".oo...oo."],
    { o: "#3b2a00", y: "#ffd23f", h: "#fff6c2", s: "#d49a00" },
  ),
  gem: sprite(
    [".ooooo.", "ohhggso", "oghggso", "ogggsso", ".oggso.", "..ogo..", "...o..."],
    { o: "#062a12", h: "#b7ffd0", g: "#2ecc71", s: "#168a46" },
  ),
} satisfies Record<string, Art>;
