/**
 * Starting points for a chest menu background: a framed panel with slot cells
 * exactly where the game puts the slots, ready to be painted over.
 *
 * Geometry of the chest screen (GUI pixels): 176 wide, 114 + 18 × rows tall;
 * menu slot frames at (7 + 18 × col, 17 + 18 × row); the player's inventory
 * 13 pixels lower, and the hotbar another 4 below that.
 */

import { type Rgb, tone } from "./tag";

export const SLOT_STYLES = ["bevel", "flat", "none"] as const;
export type SlotStyle = (typeof SLOT_STYLES)[number];

export interface BackgroundOptions {
  rows: number;
  /** `#rrggbb` */
  panel: string;
  slot: string;
  /** The outer line around the window. */
  outline: string;
  slots: SlotStyle;
  /** A darker strip behind the title. */
  banner: boolean;
  /** Cells for the player's own inventory below the menu. */
  inventory: boolean;
  rounded: boolean;
}

export interface BackgroundArt {
  w: number;
  h: number;
  rgba: Uint8Array;
}

export const BACKGROUND_THEMES: { id: string; panel: string; slot: string; outline: string }[] = [
  { id: "classic", panel: "#c6c6c6", slot: "#8b8b8b", outline: "#000000" },
  { id: "dark", panel: "#2b2d31", slot: "#1b1c1f", outline: "#0b0b0c" },
  { id: "wood", panel: "#9c6b3c", slot: "#6b4423", outline: "#2a1a0c" },
  { id: "ice", panel: "#cfe8f3", slot: "#8fb9cc", outline: "#1d3b4a" },
  { id: "gold", panel: "#e9c46a", slot: "#b88a2a", outline: "#3b2a00" },
  { id: "amethyst", panel: "#6d4c9f", slot: "#47306b", outline: "#1a1030" },
  { id: "nether", panel: "#6e2a2a", slot: "#441616", outline: "#140606" },
];

const COLUMNS = 9;
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) || 0) as Rgb;

/** Top-left corner of the frame of a menu slot, and of a player inventory slot. */
export const slotAt = (slot: number): [number, number] => [7 + (slot % COLUMNS) * 18, 17 + Math.floor(slot / COLUMNS) * 18];
export const inventorySlotAt = (rows: number, i: number): [number, number] => [7 + (i % COLUMNS) * 18, rows * 18 + 30 + Math.floor(i / COLUMNS) * 18 + (i >= 27 ? 4 : 0)];

export function renderBackground(o: BackgroundOptions): BackgroundArt {
  const rows = Math.max(1, Math.min(6, Math.round(o.rows)));
  const w = 176;
  const h = 114 + rows * 18;
  const rgba = new Uint8Array(w * h * 4);
  const put = (x: number, y: number, c: Rgb) => {
    if (x >= 0 && y >= 0 && x < w && y < h) rgba.set([...c, 255], (y * w + x) * 4);
  };
  const fill = (x0: number, y0: number, fw: number, fh: number, c: Rgb) => {
    for (let y = y0; y < y0 + fh; y++) for (let x = x0; x < x0 + fw; x++) put(x, y, c);
  };

  const panel = rgb(o.panel);
  const [light, shadow] = [tone(panel, 0.55), tone(panel, -0.45)];
  // The window: outline, then a 2-pixel bevel, then the panel colour.
  const cut = o.rounded ? 2 : 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Rounded corners: leave a small triangle transparent.
      const dx = Math.min(x, w - 1 - x);
      const dy = Math.min(y, h - 1 - y);
      if (dx + dy < cut) continue;
      const edge = dx === 0 || dy === 0 || dx + dy === cut;
      if (edge) put(x, y, rgb(o.outline));
      else if (dx <= 2 && x < w / 2 && dy > 0 && y < h - 3) put(x, y, light);
      else if (dy <= 2 && y < h / 2 && x < w - 3) put(x, y, light);
      else if (dx <= 2 && x > w / 2) put(x, y, shadow);
      else if (dy <= 2 && y > h / 2) put(x, y, shadow);
      else put(x, y, panel);
    }
  }

  if (o.banner) fill(4, 4, w - 8, 11, tone(panel, -0.2));

  const slot = rgb(o.slot);
  const cell = (x: number, y: number) => {
    if (o.slots === "none") return;
    if (o.slots === "flat") {
      fill(x, y, 18, 18, tone(slot, -0.35));
      fill(x + 1, y + 1, 16, 16, slot);
      return;
    }
    // Sunk into the panel: dark top-left edge, light bottom-right edge.
    fill(x, y, 18, 18, slot);
    fill(x, y, 17, 1, tone(slot, -0.55));
    fill(x, y, 1, 17, tone(slot, -0.55));
    // The light edge follows the panel, so dark themes do not get a bright grid.
    fill(x + 1, y + 17, 17, 1, tone(panel, 0.6));
    fill(x + 17, y + 1, 1, 17, tone(panel, 0.6));
  };
  for (let s = 0; s < rows * COLUMNS; s++) cell(...slotAt(s));
  if (o.inventory) for (let i = 0; i < 36; i++) cell(...inventorySlotAt(rows, i));
  return { w, h, rgba };
}
