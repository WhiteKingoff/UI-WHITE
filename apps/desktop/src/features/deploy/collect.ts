/**
 * Everything the project puts on a server, built fresh from the project files by
 * the same exporters the editors use. Paths are relative to the server folder.
 */
import { DIALOGS_DIR, parseDialog } from "@/features/dialog/model";
import { HOLOGRAMS_DIR, parseHologram } from "@/features/holo/model";
import { spriteKey } from "@/features/hud/HudCanvas";
import { HUDS_DIR, parseHud, type SpriteKind } from "@/features/hud/model";
import { MENUS_DIR, parseMenu } from "@/features/menu/model";
import { loadSymbols } from "@/features/menu/symbols";
import {
  configOutline,
  configSet,
  type Delivery,
  EXPORT_TARGET,
  type ExportWarning,
  exportDialogs,
  exportHolograms,
  exportHuds,
  exportMenus,
  type HudPlugin,
  loadEngine,
  type MenuPlugin,
  unzipFiles,
} from "@/features/pixel/engine";
import { configPath, INDEX_PATH, parseIndex, schemaFor } from "@/features/plugins/model";
import { api, type ProjectInfo } from "@/lib/ipc";

export const GROUPS = ["menus", "pack", "huds", "dialogs", "holograms", "configs"] as const;
export type Group = (typeof GROUPS)[number];

export interface ServerFile {
  group: Group;
  path: string;
  bytes: Uint8Array;
  /** Shown as a line diff when it changes. */
  text: boolean;
}

/** A change made to whatever the server already has, such as registering menus. */
export interface Patch {
  group: Group;
  path: string;
  /** New text from the server's current text; null when there is nothing to change. */
  apply(current: string): string | null;
  /** Said when the server has no such file, so the patch cannot be made. */
  missing: Note;
}

export interface Note {
  group: Group;
  /** Key under `deploy.notes`. */
  key: string;
  values?: Record<string, string | number>;
}

export interface Bundle {
  files: ServerFile[];
  patches: Patch[];
  warnings: { group: Group; warning: ExportWarning }[];
  /** Console commands to run afterwards, without the leading `/`, in order, with the groups that need each. */
  commands: { groups: Group[]; command: string }[];
  notes: Note[];
  /** A standalone resource pack: players get it from a download link, not from the server folder. */
  pack: { name: string; bytes: Uint8Array } | null;
}

export interface Choices {
  menuPlugin: MenuPlugin;
  delivery: Delivery;
  hudPlugin: HudPlugin;
}

const SPRITE_DIRS: Record<SpriteKind, string> = { texture: "sprites/textures", icon: "sprites/icons" };
const TEXT = /\.(ya?ml|json|mcmeta|txt|properties|toml|conf|js|sk)$/i;
const DM_CONFIG = "plugins/DeluxeMenus/config.yml";
const encoder = new TextEncoder();
const stem = (file: string) => file.replace(/\.[^.]+$/, "");

async function ids(project: ProjectInfo, dir: string): Promise<string[]> {
  const files = await api.listFiles(project.path, dir).catch(() => []);
  return files
    .filter((f) => f.name.endsWith(".json"))
    .map((f) => stem(f.name))
    .sort();
}

const textFile = (group: Group, path: string, content: string): ServerFile => ({ group, path, bytes: encoder.encode(content), text: true });

/** Registers menus under `gui_menus` in DeluxeMenus' config, keeping everything else. */
export function registerMenus(config: string, menus: string[]): string | null {
  const known = new Set(configOutline(config).map((e) => e.path.join(".")));
  let out = config;
  for (const id of menus) if (!known.has(`gui_menus.${id}`)) out = configSet(out, ["gui_menus", id, "file"], `${id}.yml`);
  return out === config ? null : out;
}

/** Plugin that unpacks the pack's files and the command that makes it take them. */
const PACK_RELOAD: Partial<Record<Delivery, string>> = { nexo: "nexo reload all", oraxen: "oraxen reload all", itemsadder: "iazip" };
const HUD_RELOAD: Record<HudPlugin, string> = { betterhud: "hud reload", mythichud: "hud reload all" };

export async function collect(project: ProjectInfo, choices: Choices, levelName: string): Promise<Bundle> {
  await loadEngine();
  const out: Bundle = { files: [], patches: [], warnings: [], commands: [], notes: [], pack: null };
  const warn = (group: Group, warnings: ExportWarning[]) => out.warnings.push(...warnings.map((warning) => ({ group, warning })));
  const command = (group: Group, c: string) => {
    const text = c.trim().replace(/^\//, "");
    const known = out.commands.find((x) => x.command === text);
    if (known) known.groups = [...new Set([...known.groups, group])];
    else out.commands.push({ groups: [group], command: text });
  };
  const read = (path: string) => api.readFile(project.path, path);
  const { name, namespace, mcVersion, codepointStart } = project.manifest;

  // Menus, and the pack their backgrounds and symbols need.
  const menuIds = await ids(project, MENUS_DIR);
  if (menuIds.length > 0) {
    const menus = await Promise.all(menuIds.map(async (id) => parseMenu(await read(`${MENUS_DIR}/${id}.json`), id)));
    const names = [...new Set(menus.map((m) => m.background).filter((n): n is string => !!n))];
    const textures = (await Promise.all(names.map((n) => read(`sprites/textures/${n}.nxs`).then((nxs) => ({ name: n, nxs }), () => null)))).filter((t) => t !== null);
    const result = exportMenus(EXPORT_TARGET[choices.menuPlugin], choices.delivery, { name, namespace, mcVersion, codepointStart }, menus, textures, await loadSymbols(project));
    for (const f of result.files) if (!f.path.endsWith("config.snippet.yml")) out.files.push(textFile("menus", f.path, f.content));
    warn("menus", result.warnings);
    if (choices.menuPlugin === "deluxemenus") {
      out.patches.push({ group: "menus", path: DM_CONFIG, apply: (c) => registerMenus(c, menuIds), missing: { group: "menus", key: "noDeluxeMenusConfig" } });
      command("menus", "dm reload");
    } else {
      out.notes.push({ group: "menus", key: "reloadPlugin", values: { plugin: "CommandPanels" } });
    }
    if (result.pack) {
      if (choices.delivery === "vanilla") {
        out.pack = { name: result.packName, bytes: result.pack };
        out.notes.push({ group: "pack", key: "vanillaPack", values: { name: result.packName } });
      } else {
        for (const f of unzipFiles(result.pack)) out.files.push({ group: "pack", path: f.path, bytes: f.bytes, text: TEXT.test(f.path) });
        const reload = PACK_RELOAD[choices.delivery];
        if (reload) command("pack", reload);
        else out.notes.push({ group: "pack", key: "reloadPlugin", values: { plugin: "CraftEngine" } });
      }
    }
  }

  // HUDs.
  const hudIds = await ids(project, HUDS_DIR);
  if (hudIds.length > 0) {
    const huds = await Promise.all(hudIds.map(async (id) => parseHud(await read(`${HUDS_DIR}/${id}.json`), id)));
    const refs = new Map<string, { kind: SpriteKind; name: string }>();
    for (const h of huds) for (const e of h.elements) for (const r of [e.sprite, e.background]) if (r) refs.set(spriteKey(r), r);
    const sprites = (await Promise.all([...refs.values()].map((r) => read(`${SPRITE_DIRS[r.kind]}/${r.name}.nxs`).then((nxs) => ({ ...r, nxs }), () => null)))).filter((s) => s !== null);
    const result = exportHuds(choices.hudPlugin, namespace, huds, sprites);
    for (const f of result.files) out.files.push(textFile("huds", f.path, f.content));
    for (const a of result.assets) out.files.push({ group: "huds", path: a.path, bytes: a.bytes, text: false });
    warn("huds", result.warnings);
    command("huds", HUD_RELOAD[choices.hudPlugin]);
    if (choices.hudPlugin === "betterhud") out.notes.push({ group: "huds", key: "betterHudDefault" });
  }

  // Dialogs: DialogMaster menus when the project targets it, else a data pack in the world folder.
  const dialogIds = await ids(project, DIALOGS_DIR);
  if (dialogIds.length > 0) {
    const dialogs = await Promise.all(dialogIds.map(async (id) => parseDialog(await read(`${DIALOGS_DIR}/${id}.json`), id)));
    if (project.manifest.targets.includes("dialogmaster")) {
      const result = exportDialogs("dialogmaster", namespace, mcVersion, dialogs);
      for (const f of result.files) out.files.push(textFile("dialogs", `plugins/DialogMaster/${f.path}`, f.content));
      warn("dialogs", result.warnings);
      command("dialogs", "/ydm reload");
    } else {
      const result = exportDialogs("vanilla", namespace, mcVersion, dialogs);
      const dir = `${levelName}/datapacks/${namespace}-dialogs`;
      for (const f of result.files) out.files.push(textFile("dialogs", `${dir}/${f.path}`, f.content));
      warn("dialogs", result.warnings);
      out.notes.push({ group: "dialogs", key: "dialogRestart", values: { dir } });
    }
  }

  // Holograms.
  const holoIds = await ids(project, HOLOGRAMS_DIR);
  if (holoIds.length > 0) {
    const holograms = await Promise.all(holoIds.map(async (id) => parseHologram(await read(`${HOLOGRAMS_DIR}/${id}.json`), id)));
    const result = exportHolograms(holograms);
    for (const f of result.files) out.files.push(textFile("holograms", f.path, f.content));
    warn("holograms", result.warnings);
    for (const c of result.commands) command("holograms", c);
  }

  // Plugin configs kept in the project.
  const configs = await read(INDEX_PATH).then(parseIndex, () => []);
  for (const ref of configs) {
    const bytes = await read(configPath(ref)).catch(() => null);
    if (!bytes) continue;
    const path = `plugins/${ref.plugin}/${ref.file}`;
    const patch = out.patches.find((p) => p.path === path);
    if (patch) {
      // The project has this config itself: register the menus in it right here.
      const text = new TextDecoder().decode(bytes);
      out.files.push(textFile("configs", path, patch.apply(text) ?? text));
      out.patches = out.patches.filter((p) => p !== patch);
    } else {
      out.files.push({ group: "configs", path, bytes, text: true });
    }
    const reload = schemaFor(ref)?.reload;
    if (reload) command("configs", reload);
    else out.notes.push({ group: "configs", key: "reloadPlugin", values: { plugin: ref.plugin } });
  }

  // One file per path (the later one wins).
  const seen = new Map(out.files.map((f) => [f.path, f]));
  out.files = [...seen.values()];
  out.notes = out.notes.filter((n, i, all) => all.findIndex((x) => x.key === n.key && JSON.stringify(x.values) === JSON.stringify(n.values)) === i);
  return out;
}
