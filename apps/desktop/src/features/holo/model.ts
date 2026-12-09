/** Mirrors crates/nx-ir/src/holo.rs: a hologram stored in `holograms/<id>.json`. */

export const HOLOGRAMS_DIR = "holograms";

export const LINE_KINDS = ["text", "icon", "head", "smallHead", "entity"] as const;
export type LineKind = (typeof LINE_KINDS)[number];
export const CLICKS = ["left", "right", "shiftLeft", "shiftRight"] as const;
export type Click = (typeof CLICKS)[number];
export const ACTION_KINDS = ["command", "console", "message", "nextPage", "prevPage", "page", "connect", "sound"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

/** DecentHolograms' default height of each kind of line, in blocks. */
export const LINE_HEIGHTS: Record<LineKind, number> = { text: 0.3, icon: 0.6, head: 0.75, smallHead: 0.6, entity: 2 };

export interface Line {
  kind: LineKind;
  text: string;
  material: string;
  modelData: number | null;
  skin: string;
  height: number;
  permission: string;
}

export interface Action {
  click: Click;
  kind: ActionKind;
  value: string;
}

export interface Page {
  lines: Line[];
  actions: Action[];
}

export interface Hologram {
  schemaVersion: number;
  id: string;
  location: { world: string; x: number; y: number; z: number };
  displayRange: number;
  updateRange: number;
  updateInterval: number;
  facing: number;
  downOrigin: boolean;
  pages: Page[];
  /** Test values of placeholders for the preview, keyed without the percent signs. */
  preview: Record<string, string>;
}

export const newLine = (kind: LineKind = "text", text = ""): Line => ({
  kind,
  text,
  material: kind === "entity" ? "minecraft:zombie" : "minecraft:diamond",
  modelData: null,
  skin: kind === "head" || kind === "smallHead" ? "%player_name%" : "",
  height: LINE_HEIGHTS[kind],
  permission: "",
});

export const newAction = (): Action => ({ click: "left", kind: "command", value: "" });

export const newHologram = (id: string, lines: Line[] = [newLine("text", "&6&lНовая голограмма"), newLine("text", "&7Нажмите, чтобы изменить")]): Hologram => ({
  schemaVersion: 1,
  id,
  location: { world: "world", x: 0.5, y: 100, z: 0.5 },
  displayRange: 48,
  updateRange: 48,
  updateInterval: 20,
  facing: 0,
  downOrigin: false,
  pages: [{ lines, actions: [] }],
  preview: {},
});

export function normalizeHologram(raw: Partial<Hologram>, id: string): Hologram {
  const base = newHologram(id);
  return {
    ...base,
    ...raw,
    id,
    schemaVersion: 1,
    location: { ...base.location, ...raw.location },
    pages: (raw.pages?.length ? raw.pages : base.pages).map((p) => ({
      lines: (p.lines ?? []).map((l) => ({ ...newLine(l.kind ?? "text"), ...l })),
      actions: (p.actions ?? []).map((a) => ({ ...newAction(), ...a })),
    })),
    preview: { ...raw.preview },
  };
}

export const parseHologram = (bytes: Uint8Array, id: string) => normalizeHologram(JSON.parse(new TextDecoder().decode(bytes)) as Partial<Hologram>, id);
export const serializeHologram = (h: Hologram) => new TextEncoder().encode(`${JSON.stringify(h, null, 2)}\n`);

/** Which part is selected for the inspector: the hologram, or a line of the shown page. */
export type Part = { line: number } | null;

// ---- leaderboards ------------------------------------------------------------

export const PERIODS = ["alltime", "daily", "weekly", "monthly"] as const;
export type Period = (typeof PERIODS)[number];

/** Popular ajLeaderboards boards: the placeholder each one ranks players by. */
export const BOARDS = [
  { id: "vault_eco_balance", ru: "Деньги", en: "Money" },
  { id: "statistic_player_kills", ru: "Убийства", en: "Kills" },
  { id: "statistic_deaths", ru: "Смерти", en: "Deaths" },
  { id: "statistic_time_played", ru: "Время в игре", en: "Playtime" },
  { id: "statistic_mob_kills", ru: "Убито мобов", en: "Mob kills" },
  { id: "statistic_mine_block", ru: "Вскопано блоков", en: "Blocks mined" },
] as const;

export interface Leaderboard {
  board: string;
  period: Period;
  title: string;
  rows: number;
  /** One row; `{n}`, `{name}` and `{value}` are filled in. */
  row: string;
  /** Colours of places 1, 2, 3 and the rest. */
  colors: [string, string, string, string];
  separators: boolean;
  /** A last line with the viewer's own place. */
  you: boolean;
  youText: string;
}

export const newLeaderboard = (title: string, youText: string): Leaderboard => ({
  board: "vault_eco_balance",
  period: "alltime",
  title,
  rows: 10,
  row: "{color}{n}. &f{name} &8- &e{value}",
  colors: ["&6&l", "&f&l", "&c&l", "&7"],
  separators: true,
  you: true,
  youText,
});

const SEPARATOR = "&8&m                              ";

/** The lines of a top-N hologram over ajLeaderboards placeholders. */
export function leaderboardLines(lb: Leaderboard): Line[] {
  const ph = (n: number, field: "name" | "value") => `%ajlb_lb_${lb.board}_${n}_${lb.period}_${field}%`;
  const lines: Line[] = [newLine("text", lb.title)];
  if (lb.separators) lines.push(newLine("text", SEPARATOR));
  for (let n = 1; n <= lb.rows; n++) {
    const color = lb.colors[Math.min(n, 4) - 1];
    lines.push(newLine("text", lb.row.replaceAll("{color}", color).replaceAll("{n}", String(n)).replaceAll("{name}", ph(n, "name")).replaceAll("{value}", ph(n, "value"))));
  }
  if (lb.separators) lines.push(newLine("text", SEPARATOR));
  if (lb.you) lines.push(newLine("text", lb.youText.replaceAll("{place}", `%ajlb_position_${lb.board}_${lb.period}%`)));
  return lines;
}

// ---- preview -----------------------------------------------------------------

const NAMES = ["Notch", "Steve", "Alex", "Herobrine", "Dinnerbone", "Jeb_", "Grumm", "Kraken", "Sunny", "Pixel", "Vortex", "Nova", "Ember", "Frost", "Comet", "Rune", "Blaze", "Echo", "Drift", "Quill"];

function seed(text: string): number {
  let h = 7;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) % 9973;
  return h;
}

/** A made-up value of a placeholder, so tops look filled in the preview. */
export function sampleValue(key: string, overrides: Record<string, string>, player: string): string | null {
  if (key in overrides) return overrides[key];
  if (key === "player_name" || key === "player_displayname") return player;
  const lb = /^ajlb_lb_(.+)_(\d+)_[a-z]+_(name|value|rawvalue|prefix|suffix|color)$/.exec(key);
  if (lb) {
    const n = Number(lb[2]);
    if (lb[3] === "name") return NAMES[(n - 1 + seed(lb[1])) % NAMES.length];
    if (lb[3] === "prefix" || lb[3] === "suffix" || lb[3] === "color") return "";
    const top = 1000 + (seed(lb[1]) % 9) * 1000;
    const value = Math.max(1, Math.round(top / n ** 0.8));
    return lb[3] === "rawvalue" ? String(value) : value.toLocaleString("en-US");
  }
  if (/^ajlb_position_/.test(key)) return "12";
  return null;
}

/** `%name%` filled with test values; unknown ones stay, as on a server without that expansion. */
export const fillSample = (text: string, overrides: Record<string, string>, player: string) =>
  text.replace(/%([^%\s]+)%/g, (whole, key: string) => sampleValue(key, overrides, player) ?? whole);

/** Placeholders of the hologram that have no made-up or test value. */
export function unknownPlaceholders(h: Hologram, player: string): string[] {
  const found = new Set<string>();
  for (const page of h.pages)
    for (const line of page.lines) for (const m of `${line.text} ${line.skin}`.matchAll(/%([^%\s]+)%/g)) if (sampleValue(m[1], {}, player) === null) found.add(m[1]);
  return [...found].sort();
}

/** DecentHolograms' extra colour syntax (`<#RRGGBB>`, a bare `#RRGGBB`) as `&#RRGGBB` for the preview. */
export const toLegacy = (text: string) => text.replace(/<#([0-9a-f]{6})>|<\/#[0-9a-f]{6}>|(?<![&§])#([0-9a-f]{6})/gi, (_, a, b) => (a || b ? `&#${a ?? b}` : ""));
