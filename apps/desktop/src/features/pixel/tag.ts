/**
 * Chat tags and rank badges: a few capital letters on a small plate, 7 or 9
 * pixels tall so they sit on a line of Minecraft chat.
 */

/** Our own 5-pixel-tall capitals, Latin and Cyrillic. Rows top to bottom, `#` = ink. */
const GLYPHS: Record<string, string[]> = {
  A: [".#.", "#.#", "###", "#.#", "#.#"],
  B: ["##.", "#.#", "##.", "#.#", "##."],
  C: [".##", "#..", "#..", "#..", ".##"],
  D: ["##.", "#.#", "#.#", "#.#", "##."],
  E: ["###", "#..", "##.", "#..", "###"],
  F: ["###", "#..", "##.", "#..", "#.."],
  G: [".##", "#..", "#.#", "#.#", ".##"],
  H: ["#.#", "#.#", "###", "#.#", "#.#"],
  I: ["###", ".#.", ".#.", ".#.", "###"],
  J: ["..#", "..#", "..#", "#.#", ".#."],
  K: ["#.#", "#.#", "##.", "#.#", "#.#"],
  L: ["#..", "#..", "#..", "#..", "###"],
  M: ["#...#", "##.##", "#.#.#", "#...#", "#...#"],
  N: ["#..#", "##.#", "#.##", "#..#", "#..#"],
  O: [".#.", "#.#", "#.#", "#.#", ".#."],
  P: ["##.", "#.#", "##.", "#..", "#.."],
  Q: [".##.", "#..#", "#..#", "#.#.", ".#.#"],
  R: ["##.", "#.#", "##.", "#.#", "#.#"],
  S: [".##", "#..", ".#.", "..#", "##."],
  T: ["###", ".#.", ".#.", ".#.", ".#."],
  U: ["#.#", "#.#", "#.#", "#.#", "###"],
  V: ["#.#", "#.#", "#.#", "#.#", ".#."],
  W: ["#...#", "#...#", "#.#.#", "##.##", "#...#"],
  X: ["#.#", "#.#", ".#.", "#.#", "#.#"],
  Y: ["#.#", "#.#", ".#.", ".#.", ".#."],
  Z: ["###", "..#", ".#.", "#..", "###"],
  "0": ["###", "#.#", "#.#", "#.#", "###"],
  "1": [".#.", "##.", ".#.", ".#.", "###"],
  "2": ["##.", "..#", ".#.", "#..", "###"],
  "3": ["##.", "..#", ".#.", "..#", "##."],
  "4": ["#.#", "#.#", "###", "..#", "..#"],
  "5": ["###", "#..", "##.", "..#", "##."],
  "6": [".##", "#..", "###", "#.#", "###"],
  "7": ["###", "..#", ".#.", ".#.", ".#."],
  "8": ["###", "#.#", "###", "#.#", "###"],
  "9": ["###", "#.#", "###", "..#", "##."],
  " ": ["..", "..", "..", "..", ".."],
  "!": ["#", "#", "#", ".", "#"],
  "?": ["##.", "..#", ".#.", "...", ".#."],
  ".": [".", ".", ".", ".", "#"],
  ":": [".", "#", ".", "#", "."],
  "-": ["...", "...", "###", "...", "..."],
  "+": ["...", ".#.", "###", ".#.", "..."],
  "/": ["..#", "..#", ".#.", "#..", "#.."],
  "[": ["##", "#.", "#.", "#.", "##"],
  "]": ["##", ".#", ".#", ".#", "##"],
  Б: ["###", "#..", "##.", "#.#", "##."],
  Г: ["###", "#..", "#..", "#..", "#.."],
  Д: [".###.", ".#.#.", ".#.#.", "#####", "#...#"],
  Ж: ["#.#.#", "#.#.#", ".###.", "#.#.#", "#.#.#"],
  З: ["##.", "..#", ".#.", "..#", "##."],
  И: ["#..#", "#..#", "#.##", "##.#", "#..#"],
  Й: [".##.", "#..#", "#.##", "##.#", "#..#"],
  Л: [".##", "#.#", "#.#", "#.#", "#.#"],
  П: ["###", "#.#", "#.#", "#.#", "#.#"],
  У: ["#.#", "#.#", ".##", "..#", "##."],
  Ф: [".###.", "#.#.#", ".###.", "..#..", "..#.."],
  Ц: ["#.#.", "#.#.", "#.#.", "####", "...#"],
  Ч: ["#.#", "#.#", ".##", "..#", "..#"],
  Ш: ["#.#.#", "#.#.#", "#.#.#", "#.#.#", "#####"],
  Щ: ["#.#.#.", "#.#.#.", "#.#.#.", "######", ".....#"],
  Ъ: ["##..", ".#..", ".##.", ".#.#", ".##."],
  Ы: ["#...#", "#...#", "##..#", "#.#.#", "##..#"],
  Ь: ["#..", "#..", "##.", "#.#", "##."],
  Э: ["##.", "..#", ".##", "..#", "##."],
  Ю: ["#..#.", "#.#.#", "###.#", "#.#.#", "#..#."],
  Я: [".##", "#.#", ".##", "#.#", "#.#"],
};
// Cyrillic letters that look exactly like a Latin one.
for (const [cyrillic, latin] of Object.entries({ А: "A", В: "B", Е: "E", Ё: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", Х: "X" })) {
  GLYPHS[cyrillic] = GLYPHS[latin];
}

const LETTER_HEIGHT = 5;

export const TAG_SHAPES = ["rounded", "square", "none"] as const;
export type TagShape = (typeof TAG_SHAPES)[number];

export interface TagOptions {
  text: string;
  /** Height of the plate in pixels; ignored without a plate. */
  height: 7 | 9;
  shape: TagShape;
  /** `#rrggbb`. */
  plate: string;
  ink: string;
  outline: boolean;
  /** A lighter top row and a darker bottom row. */
  shade: boolean;
  /** A darker copy of the letters one pixel lower. */
  shadow: boolean;
}

export interface TagArt {
  w: number;
  h: number;
  rgba: Uint8Array;
}

export type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) || 0) as Rgb;
/** Towards white for a positive amount, towards black for a negative one. */
export const tone = (c: Rgb, amount: number): Rgb => c.map((v) => Math.round(amount > 0 ? v + (255 - v) * amount : v * (1 + amount))) as Rgb;

/** Characters of `text` the tag font has no picture for. */
export const unsupported = (text: string) => [...new Set([...text.toUpperCase()].filter((ch) => !GLYPHS[ch]))];

export function renderTag(o: TagOptions): TagArt | null {
  const letters = [...o.text.toUpperCase()].map((ch) => GLYPHS[ch]).filter(Boolean);
  if (letters.length === 0) return null;
  const textW = letters.reduce((sum, g) => sum + g[0].length + 1, -1);
  const plate = o.shape !== "none";
  const padX = plate ? (o.outline ? 3 : 2) : 0;
  const padY = plate ? (o.height - LETTER_HEIGHT) / 2 : 0;
  const w = textW + padX * 2;
  const h = plate ? o.height : LETTER_HEIGHT + (o.shadow ? 1 : 0);
  const rgba = new Uint8Array(w * h * 4);
  const put = (x: number, y: number, c: Rgb) => {
    if (x >= 0 && y >= 0 && x < w && y < h) rgba.set([...c, 255], (y * w + x) * 4);
  };

  const [bg, ink] = [rgb(o.plate), rgb(o.ink)];
  if (plate) {
    const corner = (x: number, y: number) => (x === 0 || x === w - 1) && (y === 0 || y === h - 1);
    const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && !(o.shape === "rounded" && corner(x, y));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!inside(x, y)) continue;
        const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
        if (o.outline && edge) put(x, y, tone(bg, -0.5));
        else if (o.shade && y === (o.outline ? 1 : 0)) put(x, y, tone(bg, 0.25));
        else if (o.shade && y === h - (o.outline ? 2 : 1)) put(x, y, tone(bg, -0.25));
        else put(x, y, bg);
      }
    }
  }

  const draw = (dy: number, c: Rgb) => {
    let x = padX;
    for (const glyph of letters) {
      glyph.forEach((row, gy) => {
        for (let gx = 0; gx < row.length; gx++) if (row[gx] === "#") put(x + gx, padY + gy + dy, c);
      });
      x += glyph[0].length + 1;
    }
  };
  if (o.shadow) draw(1, plate ? tone(bg, -0.45) : tone(ink, -0.65));
  draw(0, ink);
  return { w, h, rgba };
}

/** Starting points people recognise; the text is only a suggestion. */
export const TAG_PRESETS: (Pick<TagOptions, "text" | "plate" | "ink"> & { id: string })[] = [
  { id: "owner", text: "OWNER", plate: "#b3261e", ink: "#ffffff" },
  { id: "admin", text: "ADMIN", plate: "#d9480f", ink: "#ffffff" },
  { id: "mod", text: "MOD", plate: "#2b8a3e", ink: "#ffffff" },
  { id: "helper", text: "HELPER", plate: "#1c7ed6", ink: "#ffffff" },
  { id: "vip", text: "VIP", plate: "#f5b301", ink: "#3b2a00" },
  { id: "mvp", text: "MVP", plate: "#7048e8", ink: "#ffffff" },
  { id: "player", text: "PLAYER", plate: "#5c5f66", ink: "#f1f3f5" },
];
