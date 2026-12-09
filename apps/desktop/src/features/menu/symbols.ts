import { api, type ProjectInfo } from "@/lib/ipc";

/** Which character each icon got. Kept in the project so it never changes once handed out. */
export const SYMBOLS_FILE = "sprites/symbols.json";
const ICONS_DIR = "sprites/icons";
/** Symbols start this far after the project's first character, clear of the menu backgrounds. */
const SYMBOL_OFFSET = 0x800;
const LAST_CODEPOINT = 0xf8ff;

export interface SymbolSprite {
  name: string;
  nxs: Uint8Array;
  codepoint: number;
}

/**
 * Every icon of the project as a chat symbol. An icon seen for the first time
 * gets the lowest free character, and that choice is saved: the character ends
 * up in other plugins' configs (a LuckPerms prefix, say), so it must not move
 * when other icons come and go.
 */
export async function loadSymbols(project: ProjectInfo): Promise<SymbolSprite[]> {
  const { names, map } = await assignSymbols(project);
  const loaded = await Promise.all(
    names
      .filter((name) => map[name] !== undefined)
      .map((name) =>
        api.readFile(project.path, `${ICONS_DIR}/${name}.nxs`).then(
          (nxs) => ({ name, nxs, codepoint: map[name] }),
          () => null,
        ),
      ),
  );
  return loaded.filter((s) => s !== null);
}

/** The character of every icon, handed out the same way as in `loadSymbols`, without reading the icons. */
export async function symbolCodes(project: ProjectInfo): Promise<Record<string, number>> {
  const { names, map } = await assignSymbols(project);
  return Object.fromEntries(names.filter((n) => map[n] !== undefined).map((n) => [n, map[n]]));
}

async function assignSymbols(project: ProjectInfo): Promise<{ names: string[]; map: Record<string, number> }> {
  const names = (await api.listFiles(project.path, ICONS_DIR).catch(() => []))
    .filter((f) => f.name.toLowerCase().endsWith(".nxs"))
    .map((f) => f.name.replace(/\.nxs$/i, ""))
    .sort();
  if (names.length === 0) return { names, map: {} };

  const saved = await api.readFile(project.path, SYMBOLS_FILE).then(
    (bytes) => JSON.parse(new TextDecoder().decode(bytes)) as Record<string, number>,
    () => ({}) as Record<string, number>,
  );
  const map: Record<string, number> = {};
  for (const [name, code] of Object.entries(saved)) if (Number.isInteger(code)) map[name] = code;

  const used = new Set(Object.values(map));
  let next = project.manifest.codepointStart + SYMBOL_OFFSET;
  let changed = false;
  for (const name of names) {
    if (map[name] !== undefined) continue;
    while (used.has(next)) next++;
    if (next > LAST_CODEPOINT) break;
    map[name] = next;
    used.add(next);
    changed = true;
  }
  if (changed) await api.writeFile(project.path, SYMBOLS_FILE, new TextEncoder().encode(`${JSON.stringify(map, null, 2)}\n`));
  return { names, map };
}
