/**
 * What is in the library, unpacked for the shelf, and how its assets are dragged
 * into the editors and put into a project.
 */
import type { DragEvent } from "react";
import { create } from "zustand";
import { MENUS_DIR } from "@/features/menu/model";
import { type AssetKind, loadEngine, type PackManifest, planInstall, spriteToPng, unpackPack } from "@/features/pixel/engine";
import { PALETTES_FILE } from "@/features/pixel/palettes";
import { api } from "@/lib/ipc";

export const PACKS_DIR = "packs";
const SPRITE_DIRS = { texture: "sprites/textures", icon: "sprites/icons" } as const;
const stem = (file: string) => file.replace(/\.[^.]+$/, "");

export interface ShelfAsset {
  kind: AssetKind;
  name: string;
  bytes: Uint8Array;
  /** Object URL of a flattened PNG, for textures and icons. */
  thumb: string | null;
  /** Hex colours, for palettes. */
  colors: string[];
}

export interface ShelfPack {
  file: string;
  manifest: PackManifest;
  assets: ShelfAsset[];
}

interface LibraryState {
  packs: ShelfPack[];
  loaded: boolean;
  reload(): Promise<void>;
}

export const useLibrary = create<LibraryState>()((set, get) => ({
  packs: [],
  loaded: false,
  async reload() {
    const root = await api.libraryDir();
    await loadEngine();
    const files = (await api.listFiles(root, PACKS_DIR)).filter((f) => f.name.toLowerCase().endsWith(".nxpack"));
    const packs: ShelfPack[] = [];
    for (const f of files) {
      try {
        const { manifest, assets } = unpackPack(await api.readFile(root, `${PACKS_DIR}/${f.name}`));
        packs.push({
          file: f.name,
          manifest,
          assets: assets.map((a) => {
            let thumb: string | null = null;
            let colors: string[] = [];
            if (a.kind === "texture" || a.kind === "icon") {
              try {
                thumb = URL.createObjectURL(new Blob([spriteToPng(a.bytes).slice()], { type: "image/png" }));
              } catch {
                // A sprite that does not open shows without a picture.
              }
            } else if (a.kind === "palette") {
              try {
                colors = (JSON.parse(new TextDecoder().decode(a.bytes)) as { colors?: string[] }).colors ?? [];
              } catch {
                colors = [];
              }
            }
            return { ...a, thumb, colors };
          }),
        });
      } catch {
        // Damaged packs are left out, as in the library window.
      }
    }
    for (const p of get().packs) for (const a of p.assets) if (a.thumb) URL.revokeObjectURL(a.thumb);
    set({ packs, loaded: true });
  },
}));

// ---- drag and drop -------------------------------------------------------------

/** The kind rides in the type, because a drop target can only see types while dragging. */
const mime = (kind: AssetKind) => `application/x-uiwhite-${kind}`;

export function startDrag(e: DragEvent, pack: string, asset: ShelfAsset) {
  e.dataTransfer.setData(mime(asset.kind), JSON.stringify({ pack, name: asset.name }));
  e.dataTransfer.effectAllowed = "copy";
}

/** Whether a library asset of one of `kinds` is being dragged over. Call from `onDragOver`. */
export function draggedKind(e: DragEvent, kinds: readonly AssetKind[]): AssetKind | null {
  return kinds.find((k) => e.dataTransfer.types.includes(mime(k))) ?? null;
}

/** The dropped library asset, if the drop is one. */
export function droppedAsset(e: DragEvent, kinds: readonly AssetKind[]): { pack: ShelfPack; asset: ShelfAsset } | null {
  for (const kind of kinds) {
    const data = e.dataTransfer.getData(mime(kind));
    if (!data) continue;
    const { pack, name } = JSON.parse(data) as { pack: string; name: string };
    const found = useLibrary.getState().packs.find((p) => p.file === pack);
    const asset = found?.assets.find((a) => a.kind === kind && a.name === name);
    if (found && asset) return { pack: found, asset };
  }
  return null;
}

// ---- installing part of a pack ---------------------------------------------------

async function names(project: string, dir: string, ext: string) {
  return (await api.listFiles(project, dir)).filter((f) => f.name.toLowerCase().endsWith(ext)).map((f) => stem(f.name));
}

/**
 * Puts one asset of a pack into the project, under a free name; a menu brings its
 * background along. Returns the name it got.
 */
export async function installAsset(project: string, pack: ShelfPack, asset: ShelfAsset): Promise<string> {
  // The same sprite dropped twice is reused instead of copied as name_2.
  if (asset.kind === "texture" || asset.kind === "icon") {
    const have = await api.readFile(project, `${SPRITE_DIRS[asset.kind]}/${asset.name}.nxs`).catch(() => null);
    if (have && have.length === asset.bytes.length && have.every((b, i) => b === asset.bytes[i])) return asset.name;
  }
  const root = await api.libraryDir();
  const bytes = await api.readFile(root, `${PACKS_DIR}/${pack.file}`);
  let palettes: { id: string }[] = [];
  try {
    const raw = JSON.parse(new TextDecoder().decode(await api.readFile(project, PALETTES_FILE)));
    if (Array.isArray(raw)) palettes = raw;
  } catch {
    palettes = [];
  }
  const taken = {
    texture: await names(project, SPRITE_DIRS.texture, ".nxs"),
    icon: await names(project, SPRITE_DIRS.icon, ".nxs"),
    menu: await names(project, MENUS_DIR, ".json"),
    palette: palettes.map((p) => p.id),
  };
  const plan = planInstall(bytes, taken, [[asset.kind, asset.name]]);
  for (const f of plan.files) await api.writeFile(project, f.path, f.bytes);
  if (plan.palettes.length > 0) {
    await api.writeFile(project, PALETTES_FILE, new TextEncoder().encode(`${JSON.stringify([...palettes, ...plan.palettes], null, 2)}\n`));
  }
  return plan.renamed.find((r) => r.kind === asset.kind && r.from === asset.name)?.to ?? asset.name;
}
