/**
 * The compass pictures for the preview: the same 16×16 drawings that
 * crates/nx-export/src/compass.rs writes for BetterHud, kept in step by hand.
 */

const N = ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"];
const S = [".###.", "#...#", "#....", ".###.", "....#", "#...#", ".###."];
const E = ["#####", "#....", "#....", "####.", "#....", "#....", "#####"];
const W = ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"];
const GLYPHS: Record<string, string[]> = { n: N, s: S, e: E, w: W };

const SHADOW = "#3f3f3f";
const NORTH = "#ff5555";
const MAIN = "#ffffff";
const SIDE = "#aaaaaa";
const MARK = "#ffff55";

/** Directions around the circle from south, the way the game counts yaw: 0° is south, 90° west. */
export const DIRECTIONS = ["s", "sw", "w", "nw", "n", "ne", "e", "se"] as const;
/** How far up the marker goes, as exported. */
export const POINT_Y = -10;

const urls = new Map<string, string>();

/** A picture as a data URL, by its BetterHud key. */
export function compassPicture(key: string): string {
  const known = urls.get(key);
  if (known) return known;
  const canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 16;
  const g = canvas.getContext("2d");
  if (!g) return "";
  const block = (x: number, y: number, size: number, color: string) => {
    g.fillStyle = color;
    g.fillRect(x, y, size, size);
  };
  const letter = (glyph: string[], x: number, y: number, scale: number, color: string) => {
    for (const shadow of [true, false]) {
      glyph.forEach((row, r) => {
        [...row].forEach((c, col) => {
          if (c === "#") block(x + col * scale + (shadow ? 1 : 0), y + r * scale + (shadow ? 1 : 0), scale, shadow ? SHADOW : color);
        });
      });
    }
  };
  if (key.length === 1) letter(GLYPHS[key], 3, 1, 2, key === "n" ? NORTH : MAIN);
  else if (key.length === 2) [...key].forEach((c, i) => letter(GLYPHS[c], 2 + i * 6, 4, 1, SIDE));
  else if (key === "chain") block(7, 7, 2, SIDE);
  else {
    const rows: [number, number][] = [
      [4, 11],
      [5, 10],
      [6, 9],
      [7, 8],
    ];
    for (const [dx, color] of [
      [1, SHADOW],
      [0, MARK],
    ] as const) {
      rows.forEach(([from, to], r) => {
        g.fillStyle = color;
        g.fillRect(from + dx, r + dx, to - from + 1, 1);
      });
    }
  }
  const url = canvas.toDataURL();
  urls.set(key, url);
  return url;
}

/**
 * What the strip shows when the player faces `yaw` degrees: `length` steps, a
 * direction every 8 steps (45°) and dots between. An approximation of BetterHud's
 * drawing, which is only seen for sure in the game.
 */
export function compassSteps(length: number, yaw: number): { key: string; t: number }[] {
  const steps = Math.max(2, Math.min(64, Math.round(length)));
  const per = 360 / 64;
  const out: { key: string; t: number }[] = [];
  for (let i = 0; i < steps; i++) {
    const offset = i - (steps - 1) / 2;
    const angle = (((yaw + offset * per) % 360) + 360) % 360;
    const index = Math.round(angle / per);
    out.push({ key: index % 8 === 0 ? DIRECTIONS[(index / 8) % 8] : "chain", t: Math.abs(offset) });
  }
  return out;
}
