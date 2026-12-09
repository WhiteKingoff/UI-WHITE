import { type Color, parseHex } from "./color";

export interface Palette {
  id: string;
  name: string;
  colors: Color[];
  /** Built-in palettes cannot be edited or deleted. */
  builtin?: boolean;
}

const hexes = (list: string) => list.split(/\s+/).map((h) => parseHex(h)!);

export const BUILTIN_PALETTES: Palette[] = [
  {
    id: "mc-chat",
    name: "Minecraft · chat",
    builtin: true,
    colors: hexes(
      "000000 0000AA 00AA00 00AAAA AA0000 AA00AA FFAA00 AAAAAA 555555 5555FF 55FF55 55FFFF FF5555 FF55FF FFFF55 FFFFFF",
    ),
  },
  {
    id: "mc-dyes",
    name: "Minecraft · dyes",
    builtin: true,
    colors: hexes(
      "F9FFFE 9D9D97 474F52 1D1D21 835432 B02E26 F9801D FED83D 80C71F 5E7C16 169C9C 3AB3DA 3C44AA 8932B8 C74EBD F38BAA",
    ),
  },
  {
    id: "mc-gui",
    name: "Minecraft · GUI",
    builtin: true,
    colors: hexes("C6C6C6 8B8B8B 555555 373737 FFFFFF 000000 404040 FCFCFC A0A0A0 3F3F3F 7E7E7E DBDBDB"),
  },
  {
    id: "pico-8",
    name: "PICO-8",
    builtin: true,
    colors: hexes(
      "000000 1D2B53 7E2553 008751 AB5236 5F574F C2C3C7 FFF1E8 FF004D FFA300 FFEC27 00E436 29ADFF 83769C FF77A8 FFCCAA",
    ),
  },
  {
    id: "sweetie-16",
    name: "Sweetie 16",
    builtin: true,
    colors: hexes(
      "1A1C2C 5D275D B13E53 EF7D57 FFCD75 A7F070 38B764 257179 29366F 3B5DC9 41A6F6 73EFF7 F4F4F4 94B0C2 566C86 333C57",
    ),
  },
  {
    id: "ice-ui",
    name: "Ice UI",
    builtin: true,
    colors: hexes("FFFFFF E3F4FF BFE4FB 8FCBF5 5AA9E6 2F6FED 274B8F 1D3F7A 16294D 0B0C0F FFB020 FF6B35"),
  },
];

/** Where project palettes live, relative to the project folder. */
export const PALETTES_FILE = "palettes/palettes.json";

export function parsePalettesFile(bytes: Uint8Array): Palette[] {
  try {
    const raw = JSON.parse(new TextDecoder().decode(bytes)) as { id: string; name: string; colors: string[] }[];
    return raw.map((p) => ({
      id: String(p.id),
      name: String(p.name),
      colors: p.colors.map((h) => parseHex(h)).filter((c): c is Color => c !== null),
    }));
  } catch {
    return [];
  }
}

export function serializePalettes(palettes: Palette[], toHex: (c: Color) => string): Uint8Array {
  const data = palettes.map((p) => ({ id: p.id, name: p.name, colors: p.colors.map(toHex) }));
  return new TextEncoder().encode(`${JSON.stringify(data, null, 2)}\n`);
}
