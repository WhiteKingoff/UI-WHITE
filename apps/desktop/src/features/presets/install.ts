/** Writing a preset's draft into a project without overwriting anything already there. */
import type { Mode, PresetFocus } from "@/app/store";
import { DIALOGS_DIR, serializeDialog } from "@/features/dialog/model";
import { HOLOGRAMS_DIR, serializeHologram } from "@/features/holo/model";
import { HUDS_DIR, serializeHud } from "@/features/hud/model";
import { type Action, CLICKS, MENUS_DIR, serializeMenu } from "@/features/menu/model";
import { loadEngine, PixelDoc } from "@/features/pixel/engine";
import { api } from "@/lib/ipc";
import type { Draft, SpriteKind } from "./presets";

const SPRITE_DIRS: Record<SpriteKind, string> = { texture: "sprites/textures", icon: "sprites/icons" };
export type DraftKind = SpriteKind | "menu" | "hud" | "hologram" | "dialog";

const DIRS: Record<DraftKind, { dir: string; ext: string }> = {
  texture: { dir: SPRITE_DIRS.texture, ext: ".nxs" },
  icon: { dir: SPRITE_DIRS.icon, ext: ".nxs" },
  menu: { dir: MENUS_DIR, ext: ".json" },
  hud: { dir: HUDS_DIR, ext: ".json" },
  hologram: { dir: HOLOGRAMS_DIR, ext: ".json" },
  dialog: { dir: DIALOGS_DIR, ext: ".json" },
};

export interface Installed {
  added: { kind: DraftKind; name: string }[];
  renamed: { kind: DraftKind; from: string; to: string }[];
  /** The editor to show afterwards: where the main thing of the preset lives. */
  mode: Mode;
  /** The first thing of that editor's kind, for it to open. */
  focus: PresetFocus | null;
}

/** Counts of what a draft holds, by kind. */
export function contents(d: Draft): Partial<Record<DraftKind, number>> {
  const out: Partial<Record<DraftKind, number>> = {};
  const count = (kind: DraftKind, n: number) => {
    if (n > 0) out[kind] = n;
  };
  count("menu", d.menus.length);
  count("hud", d.huds.length);
  count("hologram", d.holograms.length);
  count("dialog", d.dialogs.length);
  count("texture", d.sprites.filter((s) => s.kind === "texture").length);
  count("icon", d.sprites.filter((s) => s.kind === "icon").length);
  return out;
}

const mainMode = (d: Draft): Mode =>
  d.menus.length ? "menus" : d.huds.length ? "hud" : d.holograms.length ? "holograms" : d.dialogs.length ? "dialogs" : d.sprites.some((s) => s.kind === "texture") ? "textures" : "icons";

/** Free names for everything in `d`: taken ones get `_2`, `_3`… */
async function plan(project: string, d: Draft) {
  const names: Record<DraftKind, string[]> = {
    texture: d.sprites.filter((s) => s.kind === "texture").map((s) => s.name),
    icon: d.sprites.filter((s) => s.kind === "icon").map((s) => s.name),
    menu: d.menus.map((m) => m.id),
    hud: d.huds.map((h) => h.id),
    hologram: d.holograms.map((h) => h.id),
    dialog: d.dialogs.map((x) => x.id),
  };
  const maps = {} as Record<DraftKind, Map<string, string>>;
  for (const kind of Object.keys(DIRS) as DraftKind[]) {
    const { dir, ext } = DIRS[kind];
    const files = await api.listFiles(project, dir).catch(() => []);
    const taken = new Set(files.filter((f) => f.name.toLowerCase().endsWith(ext)).map((f) => f.name.slice(0, -ext.length).toLowerCase()));
    const map = new Map<string, string>();
    for (const name of names[kind]) {
      let to = name;
      for (let n = 2; taken.has(to.toLowerCase()); n++) to = `${name}_${n}`;
      taken.add(to.toLowerCase());
      map.set(name, to);
    }
    maps[kind] = map;
  }
  return maps;
}

export async function installDraft(project: string, draft: Draft): Promise<Installed> {
  const d = structuredClone(draft);
  const maps = await plan(project, d);
  const rename = (kind: DraftKind, name: string) => maps[kind].get(name) ?? name;

  for (const m of d.menus) {
    const old = m.id;
    m.id = rename("menu", old);
    if (m.command === old) m.command = m.id;
    if (m.background) m.background = rename("texture", m.background);
    const relink = (actions: Action[]) => {
      for (const a of actions) if (a.type === "openMenu") a.value = rename("menu", a.value.trim());
    };
    relink(m.onOpen);
    relink(m.onClose);
    for (const it of m.items)
      for (const c of CLICKS) {
        relink(it.actions[c]);
        relink(it.gates[c].deny);
      }
  }
  for (const h of d.huds) {
    h.id = rename("hud", h.id);
    for (const e of h.elements) {
      if (e.sprite) e.sprite = { ...e.sprite, name: rename(e.sprite.kind, e.sprite.name) };
      if (e.background) e.background = { ...e.background, name: rename(e.background.kind, e.background.name) };
    }
  }
  for (const h of d.holograms) {
    h.id = rename("hologram", h.id);
    // A click that opens one of the preset's menus by its command.
    for (const p of h.pages) for (const a of p.actions) if (a.kind === "command" && maps.menu.has(a.value.trim())) a.value = rename("menu", a.value.trim());
  }
  for (const x of d.dialogs) {
    x.id = rename("dialog", x.id);
    x.dialogs = x.dialogs.map((id) => rename("dialog", id));
    for (const b of [...x.buttons, ...(x.exit ? [x.exit] : [])]) if (b.action === "dialog") b.value = rename("dialog", b.value.trim());
  }

  const writes: [DraftKind, string, Uint8Array][] = [];
  if (d.sprites.length) {
    await loadEngine();
    for (const s of d.sprites) {
      const doc = PixelDoc.create(s.art.w, s.art.h);
      try {
        doc.paste(0, 0, s.art.w, s.art.h, s.art.rgba);
        writes.push([s.kind, rename(s.kind, s.name), doc.save()]);
      } finally {
        doc.free();
      }
    }
  }
  for (const m of d.menus) writes.push(["menu", m.id, serializeMenu(m)]);
  for (const h of d.huds) writes.push(["hud", h.id, serializeHud(h)]);
  for (const h of d.holograms) writes.push(["hologram", h.id, serializeHologram(h)]);
  for (const x of d.dialogs) writes.push(["dialog", x.id, serializeDialog(x)]);
  for (const [kind, name, bytes] of writes) await api.writeFile(project, `${DIRS[kind].dir}/${name}${DIRS[kind].ext}`, bytes);

  const renamed = (Object.keys(maps) as DraftKind[]).flatMap((kind) => [...maps[kind]].filter(([from, to]) => from !== to).map(([from, to]) => ({ kind, from, to })));
  const mode = mainMode(d);
  const kind = ({ menus: "menu", hud: "hud", holograms: "hologram", dialogs: "dialog", textures: "texture", icons: "icon" } as const)[mode as "menus"];
  const first = writes.find(([k]) => k === kind);
  return { added: writes.map(([kind, name]) => ({ kind, name })), renamed, mode, focus: first ? { kind, name: first[1] } : null };
}
