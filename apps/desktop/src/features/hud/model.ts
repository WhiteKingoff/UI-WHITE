/** Mirrors crates/nx-ir/src/hud.rs: the plugin-neutral HUD stored in `huds/<id>.json`. */
import type { Condition } from "@/features/menu/model";

export const HUDS_DIR = "huds";

export const HUD_KINDS = ["image", "text", "bar", "head", "compass"] as const;
export type HudKind = (typeof HUD_KINDS)[number];

export type SpriteKind = "texture" | "icon";
export interface SpriteRef {
  kind: SpriteKind;
  name: string;
}

export const ALIGNS = ["left", "center", "right"] as const;
export type Align = (typeof ALIGNS)[number];

export const BAR_SOURCES = ["health", "food", "armor", "air", "exp", "placeholder"] as const;
export type BarSource = (typeof BAR_SOURCES)[number];

export const SIDES = ["left", "right", "top", "bottom"] as const;
export type Side = (typeof SIDES)[number];

export interface HudElement {
  id: string;
  kind: HudKind;
  /** The screen point the element hangs from, in percent of the screen. */
  anchorX: number;
  anchorY: number;
  /** GUI pixels from that point to the element's top-left corner. */
  x: number;
  y: number;
  layer: number;
  scale: number;
  sprite: SpriteRef | null;
  background: SpriteRef | null;
  text: string;
  align: Align;
  outline: boolean;
  source: BarSource;
  value: string;
  max: string;
  from: Side;
  segments: number;
  /** Whose face a head shows: empty for the player looking at the HUD, or a `%placeholder%` giving a name. */
  skin: string;
  /** Compass: how many steps show at once; a direction comes every 8 (45°). */
  length: number;
  /** Compass: GUI pixels between steps. */
  space: number;
  conditions: Condition[];
}

export const POPUP_TRIGGERS = ["command", "attack", "kill"] as const;
export type PopupTrigger = (typeof POPUP_TRIGGERS)[number];

/** A HUD that shows for a while on an event instead of staying on screen. */
export interface Popup {
  seconds: number;
  trigger: PopupTrigger;
}

export const newPopup = (): Popup => ({ seconds: 3, trigger: "command" });

export interface Hud {
  schemaVersion: 1;
  id: string;
  elements: HudElement[];
  popup: Popup | null;
}

export const newHud = (id: string): Hud => ({ schemaVersion: 1, id, elements: [], popup: null });

/** `%name%` and nothing else, as heads need. */
export const isLonePlaceholder = (text: string) => /^%[^%\s]+%$/.test(text.trim());

export function newElement(hud: Hud, kind: HudKind): HudElement {
  let n = hud.elements.length + 1;
  while (hud.elements.some((e) => e.id === `${kind}_${n}`)) n++;
  return {
    id: `${kind}_${n}`,
    kind,
    anchorX: 50,
    // A compass goes along the top of the screen, as BetterHud's own does.
    anchorY: kind === "compass" ? 0 : 50,
    x: 0,
    y: kind === "compass" ? 20 : 0,
    layer: 0,
    // A face is 8 skin pixels; at 2 it is as big as an item.
    scale: kind === "head" ? 2 : kind === "compass" ? 0.75 : 1,
    sprite: null,
    background: null,
    text: kind === "text" ? "&f%player_name%" : "",
    align: "left",
    outline: false,
    source: "health",
    value: "",
    max: "",
    from: "left",
    segments: 20,
    skin: "",
    length: 20,
    space: 2,
    conditions: [],
  };
}

export function normalizeHud(raw: Partial<Hud>, id: string): Hud {
  const base = newHud(id);
  return {
    ...base,
    ...raw,
    id,
    schemaVersion: 1,
    popup: raw.popup ? { ...newPopup(), ...raw.popup } : null,
    elements: (raw.elements ?? []).map((e, i) => ({ ...newElement(base, e.kind ?? "image"), ...e, id: e.id || `element_${i + 1}` })),
  };
}

export const parseHud = (bytes: Uint8Array, id: string) => normalizeHud(JSON.parse(new TextDecoder().decode(bytes)) as Partial<Hud>, id);
export const serializeHud = (hud: Hud) => new TextEncoder().encode(`${JSON.stringify(hud, null, 2)}\n`);

export const updateElement = (hud: Hud, id: string, patch: Partial<HudElement>): Hud => ({
  ...hud,
  elements: hud.elements.map((e) => (e.id === id ? { ...e, ...patch } : e)),
});

/** `[a-z0-9_-]`, as for menu ids: element names end up as plugin keys. */
export const isValidElementId = (id: string) => /^[a-z0-9_-]{1,48}$/.test(id);

/** Common window sizes, to see the HUD the way players with each will. */
export const SCREENS = [
  { w: 1280, h: 720 },
  { w: 1366, h: 768 },
  { w: 1920, h: 1080 },
  { w: 2560, h: 1440 },
] as const;

/** The largest GUI scale the game allows for a window, as in its video settings. */
export function maxGuiScale(w: number, h: number) {
  let scale = 1;
  while (scale < 6 && w / (scale + 1) >= 320 && h / (scale + 1) >= 240) scale++;
  return scale;
}

/** Nine anchor points: corners, edge middles and the centre. */
export const ANCHORS = [0, 50, 100].flatMap((y) => [0, 50, 100].map((x) => ({ x, y })));
