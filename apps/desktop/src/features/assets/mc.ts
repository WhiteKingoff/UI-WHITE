/**
 * Minecraft's own items: names and inventory icons read from the user's copy of
 * the game (the assets may not be shipped with the program).
 *
 * The rendered icon sheet is kept in IndexedDB, so the jar is needed only once
 * per game version.
 */
import { create } from "zustand";
import { buildMcAtlas, loadEngine, type McItem } from "@/features/pixel/engine";

/** Side of one icon in the sheet: 16 game pixels at the menu canvas scale. */
export const ICON_SIZE = 48;

interface Stored {
  version: string;
  icon: number;
  columns: number;
  items: McItem[];
  png: Blob;
}

interface McAssets {
  status: "empty" | "loading" | "ready";
  version: string;
  icon: number;
  columns: number;
  /** Object URL of the icon sheet. */
  sheet: string;
  items: McItem[];
  /** Item id (no namespace) → position in `items` and in the sheet. */
  index: Map<string, number>;
  /** Reads a client jar; throws `EngineError` when it is not one. */
  load(file: File): Promise<void>;
  clear(): Promise<void>;
}

const DB = "ui-white";
const STORE = "mc-assets";
const KEY = "atlas";

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

export async function stored<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await db();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(database.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

function ready(data: Stored, previousSheet: string): Partial<McAssets> {
  if (previousSheet) URL.revokeObjectURL(previousSheet);
  return {
    status: "ready",
    version: data.version,
    icon: data.icon,
    columns: data.columns,
    items: data.items,
    sheet: URL.createObjectURL(data.png),
    index: new Map(data.items.map((item, i) => [item.id, i])),
  };
}

export const useMcAssets = create<McAssets>((set, get) => ({
  status: "empty",
  version: "",
  icon: ICON_SIZE,
  columns: 1,
  sheet: "",
  items: [],
  index: new Map(),

  async load(file) {
    const before = get().status;
    set({ status: "loading" });
    try {
      const [jar] = await Promise.all([file.arrayBuffer(), loadEngine()]);
      // Let the "loading" state paint before the synchronous render.
      await new Promise((resolve) => setTimeout(resolve, 30));
      const atlas = buildMcAtlas(new Uint8Array(jar), ICON_SIZE);
      const data: Stored = { ...atlas, png: new Blob([atlas.png as BlobPart], { type: "image/png" }) };
      set(ready(data, get().sheet));
      // Losing the cache only means asking for the jar again.
      stored("readwrite", (s) => s.put(data, KEY)).catch(() => {});
    } catch (e) {
      set({ status: before });
      throw e;
    }
  },

  async clear() {
    if (get().sheet) URL.revokeObjectURL(get().sheet);
    set({ status: "empty", version: "", sheet: "", items: [], index: new Map() });
    await stored("readwrite", (s) => s.delete(KEY)).catch(() => {});
  },
}));

let restoring: Promise<void> | null = null;

/** Brings back the icon sheet from the last session, once. */
export function restoreMcAssets(): Promise<void> {
  restoring ??= stored<Stored | undefined>("readonly", (s) => s.get(KEY))
    .then((data) => {
      if (data?.png && data.icon === ICON_SIZE && useMcAssets.getState().status === "empty") {
        useMcAssets.setState(ready(data, ""));
      }
    })
    .catch(() => {});
  return restoring;
}

export const shortId = (material: string) => material.replace(/^minecraft:/, "");

/**
 * Items matching a query, best first. Every word must occur in the id or the
 * name; matches at the start of a word rank higher, shorter ids break ties.
 */
export function searchItems(items: McItem[], query: string, limit: number): McItem[] {
  const words = query.toLowerCase().replace(/^minecraft:/, "").split(/[\s_]+/).filter(Boolean);
  if (words.length === 0) return items.slice(0, limit);
  const scored: [number, McItem][] = [];
  for (const item of items) {
    const text = `${item.id.replaceAll("_", " ")} ${item.name.toLowerCase()}`;
    let score = 0;
    for (const word of words) {
      const at = text.indexOf(word);
      if (at < 0) {
        score = -1;
        break;
      }
      score += at === 0 ? 4 : text[at - 1] === " " ? 2 : 1;
    }
    if (score < 0) continue;
    if (item.id.replaceAll("_", " ") === words.join(" ")) score += 100;
    scored.push([score * 100 - item.id.length, item]);
  }
  return scored
    .sort((a, b) => b[0] - a[0])
    .slice(0, limit)
    .map((s) => s[1]);
}
