/**
 * Typed wrapper over the nx-wasm C ABI (see crates/nx-wasm/src/lib.rs).
 * Pixels never cross a serialisation boundary: the renderer reads them straight
 * from WebAssembly memory.
 */
import wasmUrl from "@/wasm/nx_wasm.wasm?url";

interface Wasm {
  memory: WebAssembly.Memory;
  nx_alloc(len: number): number;
  nx_free(ptr: number, len: number): void;
  nx_result_ptr(): number;
  nx_result_len(): number;
  nx_blob_ptr(): number;
  nx_blob_len(): number;
  nx_doc_new(w: number, h: number): number;
  nx_doc_from_png(ptr: number, len: number): number;
  nx_doc_from_aseprite(ptr: number, len: number): number;
  nx_doc_load(ptr: number, len: number): number;
  nx_doc_free(id: number): void;
  nx_doc_save(id: number): number;
  nx_doc_export_png(id: number, scale: number): number;
  nx_doc_state(id: number): number;
  nx_doc_revision(id: number): number;
  nx_doc_composite_ptr(id: number): number;
  nx_doc_flush(id: number): number;
  nx_dirty(index: number): number;
  nx_stroke_begin(id: number, tool: number, rgba: number, size: number, flags: number, x: number, y: number, rgba2: number): number;
  nx_paste_layer(id: number, x: number, y: number, w: number, h: number, ptr: number, len: number): number;
  nx_copy(id: number): number;
  nx_outline(id: number, rgba: number, corners: number): number;
  nx_stroke_move(id: number, x: number, y: number): void;
  nx_stroke_end(id: number): number;
  nx_stroke_cancel(id: number): void;
  nx_fill(id: number, x: number, y: number, rgba: number, contiguous: number): number;
  nx_pick(id: number, x: number, y: number): number;
  nx_select_rect(id: number, x0: number, y0: number, x1: number, y1: number, mode: number): number;
  nx_select_lasso(id: number, ptr: number, len: number, mode: number): number;
  nx_select_wand(id: number, x: number, y: number, contiguous: number, mode: number): number;
  nx_select_all(id: number): void;
  nx_select_none(id: number): void;
  nx_select_clear(id: number): number;
  nx_selection_revision(id: number): number;
  nx_selection(id: number): number;
  nx_layer_thumbnail(id: number, index: number, max: number): number;
  nx_frame_add(id: number, duplicate: number): number;
  nx_frame_remove(id: number, index: number): number;
  nx_frame_move(id: number, from: number, to: number): number;
  nx_frame_set(id: number, index: number): number;
  nx_frame_duration(id: number, index: number, ms: number): number;
  nx_frame_thumbnail(id: number, index: number, max: number): number;
  nx_cel_map(id: number): number;
  nx_frame_render(id: number, index: number): number;
  nx_frame_strip(id: number): number;
  nx_frame_mcmeta(id: number): number;
  nx_paste(id: number, x: number, y: number, w: number, h: number, ptr: number, len: number): number;
  nx_turn(id: number, turn: number): number;
  nx_scale_to(id: number, x: number, y: number, w: number, h: number): number;
  nx_resize_canvas(id: number, w: number, h: number, dx: number, dy: number): number;
  nx_nine_slice(id: number, w: number, h: number, left: number, top: number, right: number, bottom: number, tile: number): number;
  nx_undo(id: number): number;
  nx_redo(id: number): number;
  nx_layer_add(id: number): number;
  nx_layer_duplicate(id: number, index: number): number;
  nx_layer_remove(id: number, index: number): number;
  nx_layer_move(id: number, from: number, to: number): number;
  nx_layer_merge_down(id: number, index: number): number;
  nx_layer_set_active(id: number, index: number): number;
  nx_layer_set_visible(id: number, index: number, v: number): number;
  nx_layer_set_locked(id: number, index: number, v: number): number;
  nx_layer_set_opacity(id: number, index: number, v: number): number;
  nx_layer_set_name(id: number, index: number, ptr: number, len: number): number;
  nx_set_layer_words(ptr: number, len: number): number;
  nx_layer_import_png(id: number, namePtr: number, nameLen: number, ptr: number, len: number, x: number, y: number): number;
  nx_export(target: number, ptr: number, len: number): number;
  nx_import_deluxemenus(ptr: number, len: number): number;
  nx_import_guipack(zip: number, zipLen: number, opts: number, optsLen: number): number;
  nx_library_build(ptr: number, len: number): number;
  nx_library_info(ptr: number, len: number): number;
  nx_library_install(ptr: number, len: number): number;
  nx_library_unpack(ptr: number, len: number): number;
  nx_hud_export(target: number, ptr: number, len: number): number;
  nx_zip(ptr: number, len: number): number;
  nx_unzip(ptr: number, len: number): number;
  nx_dialog_export(ptr: number, len: number): number;
  nx_holo_export(ptr: number, len: number): number;
  nx_config_outline(ptr: number, len: number): number;
  nx_config_set(ptr: number, len: number): number;
  nx_mc_atlas(ptr: number, len: number, icon: number): number;
  nx_font_load(ptr: number, len: number): number;
  nx_font_clear(): void;
  nx_font_list(): number;
  nx_font_render(ptr: number, len: number): number;
}

let wasm: Wasm | null = null;
let loading: Promise<void> | null = null;

/** Loads the engine once; safe to call from several places. */
export function loadEngine(): Promise<void> {
  loading ??= WebAssembly.instantiateStreaming(fetch(wasmUrl), {}).then((result) => {
    wasm = result.instance.exports as unknown as Wasm;
    applyLayerWords();
  });
  return loading;
}

/** How the engine names new layers and copies, in the UI's language: `"Слой {}"`, `"{} (копия)"`. */
let layerWords: [string, string] | null = null;
export function setLayerWords(layer: string, copy: string) {
  layerWords = [layer, copy];
  if (wasm) applyLayerWords();
}
function applyLayerWords() {
  if (!layerWords) return;
  withBytes(encoder.encode(`${layerWords[0]}\n${layerWords[1]}`), (p, n) => w().nx_set_layer_words(p, n));
}

function w(): Wasm {
  if (!wasm) throw new Error("pixel engine is not loaded yet");
  return wasm;
}

const ERROR_KEYS: Record<number, string> = {
  1: "badSize",
  2: "noSuchLayer",
  3: "layerLocked",
  4: "layerHidden",
  5: "lastLayer",
  6: "tooManyLayers",
  7: "nothingBelow",
  8: "png",
  9: "format",
  10: "noSuchFrame",
  11: "lastFrame",
  12: "tooManyFrames",
  110: "notAJar",
  111: "noItems",
  112: "noFont",
  120: "packFormat",
  121: "packTooNew",
  122: "packBadName",
  123: "packDuplicate",
  124: "packEmpty",
  130: "configNotAMap",
  131: "configNotEditable",
  132: "configBadValue",
  140: "guiPackZip",
};

/** `key` maps to an i18n message under `pixel.errors`. */
export class EngineError extends Error {
  constructor(readonly key: string) {
    super(`pixel engine: ${key}`);
  }
}

function check(status: number) {
  if (status !== 0) throw new EngineError(ERROR_KEYS[status] ?? "unknown");
}

function withBytes<T>(bytes: Uint8Array, f: (ptr: number, len: number) => T): T {
  const ptr = w().nx_alloc(bytes.length);
  new Uint8Array(w().memory.buffer, ptr, bytes.length).set(bytes);
  try {
    return f(ptr, bytes.length);
  } finally {
    w().nx_free(ptr, bytes.length);
  }
}

/** Copy of the shared result buffer (the buffer itself is reused by the next call). */
function takeResult(): Uint8Array {
  return new Uint8Array(w().memory.buffer, w().nx_result_ptr(), w().nx_result_len()).slice();
}

function handle(id: number): PixelDoc {
  if (id < 0) throw new EngineError(ERROR_KEYS[-id] ?? "unknown");
  return new PixelDoc(id);
}

export interface LayerState {
  id: number;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
}

export interface DocState {
  width: number;
  height: number;
  active: number;
  revision: number;
  canUndo: boolean;
  canRedo: boolean;
  /** Bottom to top. */
  layers: LayerState[];
  /** The frame being edited. */
  frame: number;
  /** Milliseconds per frame; one entry per frame. */
  frames: number[];
}

/** One game tick: Minecraft counts animation time in these. */
export const TICK_MS = 50;

export interface DirtyRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Engine tool codes (nx_pixel::Tool). */
export const TOOL_CODE = { pencil: 0, eraser: 1, line: 2, rect: 3, ellipse: 4, move: 5, dither: 6, shade: 7, gradient: 8 } as const;
/** How a new shape combines with the selection already there. */
export const SELECT_MODE = { replace: 0, add: 1, subtract: 2 } as const;
export type SelectMode = (typeof SELECT_MODE)[keyof typeof SELECT_MODE];
/** Flips and quarter turns of the selection. */
export const TURN = { flipX: 0, flipY: 1, right: 2, left: 3 } as const;

export const FLAG = { round: 1, filled: 2, pixelPerfect: 4, mirrorX: 8, mirrorY: 16, alphaLock: 32, darken: 64, dither: 128 } as const;

/** Pixels cut out of a layer: where they were, and their RGBA. */
export interface Clip {
  x: number;
  y: number;
  width: number;
  height: number;
  rgba: Uint8Array;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class PixelDoc {
  constructor(readonly id: number) {}

  static create(width: number, height: number): PixelDoc {
    return handle(w().nx_doc_new(width, height));
  }
  static fromPng(png: Uint8Array): PixelDoc {
    return handle(withBytes(png, (p, n) => w().nx_doc_from_png(p, n)));
  }
  /** A sprite from an Aseprite file, with keys of what had to be approximated (`pixel.aseWarnings`). */
  static fromAseprite(bytes: Uint8Array): { doc: PixelDoc; warnings: string[] } {
    const doc = handle(withBytes(bytes, (p, n) => w().nx_doc_from_aseprite(p, n)));
    let warnings: string[] = [];
    try {
      warnings = JSON.parse(new TextDecoder().decode(takeResult())) as string[];
    } catch {
      // No warnings to show.
    }
    return { doc, warnings };
  }
  static load(nxs: Uint8Array): PixelDoc {
    return handle(withBytes(nxs, (p, n) => w().nx_doc_load(p, n)));
  }

  free() {
    w().nx_doc_free(this.id);
  }

  state(): DocState {
    check(w().nx_doc_state(this.id));
    return JSON.parse(decoder.decode(takeResult())) as DocState;
  }

  get revision(): number {
    return w().nx_doc_revision(this.id);
  }

  /** Recomposites changed pixels; returns the changed area or null. */
  flush(): DirtyRect | null {
    if (!w().nx_doc_flush(this.id)) return null;
    const d = w().nx_dirty;
    return { x: d(0), y: d(1), w: d(2), h: d(3) };
  }

  /**
   * Live view of the flattened image. Only valid until the next engine call that
   * allocates, so use it immediately (e.g. for a texture upload) and do not keep it.
   */
  pixels(width: number, height: number): Uint8Array {
    return new Uint8Array(w().memory.buffer, w().nx_doc_composite_ptr(this.id), width * height * 4);
  }

  /** `color2` is where a gradient ends. */
  strokeBegin(tool: number, color: number, size: number, flags: number, x: number, y: number, color2 = color) {
    check(w().nx_stroke_begin(this.id, tool, color, size, flags, x, y, color2));
  }
  strokeMove(x: number, y: number) {
    w().nx_stroke_move(this.id, x, y);
  }
  strokeEnd(): boolean {
    return w().nx_stroke_end(this.id) === 1;
  }
  strokeCancel() {
    w().nx_stroke_cancel(this.id);
  }

  fill(x: number, y: number, color: number, contiguous: boolean) {
    check(w().nx_fill(this.id, x, y, color, contiguous ? 1 : 0));
  }
  pick(x: number, y: number): number {
    return w().nx_pick(this.id, x, y) >>> 0;
  }

  /** Corners are inclusive. */
  selectRect(x0: number, y0: number, x1: number, y1: number, mode: SelectMode) {
    check(w().nx_select_rect(this.id, x0, y0, x1, y1, mode));
  }
  /** `points` is x, y, x, y, ... in document pixels. */
  selectLasso(points: number[], mode: SelectMode) {
    const bytes = new Uint8Array(new Int32Array(points).buffer);
    check(withBytes(bytes, (p, n) => w().nx_select_lasso(this.id, p, n, mode)));
  }
  selectWand(x: number, y: number, contiguous: boolean, mode: SelectMode) {
    check(w().nx_select_wand(this.id, x, y, contiguous ? 1 : 0, mode));
  }
  selectAll() {
    w().nx_select_all(this.id);
  }
  selectNone() {
    w().nx_select_none(this.id);
  }
  /** Erases the selected pixels of the active layer. */
  clearSelected() {
    check(w().nx_select_clear(this.id));
  }
  get selectionRevision(): number {
    return w().nx_selection_revision(this.id);
  }
  /** A small copy of one layer, at most `max` pixels on its longer side. */
  layerThumbnail(index: number, max: number): { width: number; height: number; rgba: Uint8Array } | null {
    if (w().nx_layer_thumbnail(this.id, index, max) !== 0) return null;
    const bytes = takeResult();
    return { width: bytes[0], height: bytes[1], rgba: bytes.subarray(2) };
  }
  /** A small copy of one frame, flattened. */
  frameThumbnail(index: number, max: number): { width: number; height: number; rgba: Uint8Array } | null {
    if (w().nx_frame_thumbnail(this.id, index, max) !== 0) return null;
    const bytes = takeResult();
    return { width: bytes[0], height: bytes[1], rgba: bytes.subarray(2) };
  }
  /** Whether each cel holds pixels: `map[layer][frame]`, layers from the bottom. */
  celMap(): boolean[][] {
    check(w().nx_cel_map(this.id));
    const bytes = takeResult();
    const frames = this.state().frames.length;
    const layers = frames === 0 ? 0 : bytes.length / frames;
    return Array.from({ length: layers }, (_, l) => Array.from(bytes.subarray(l * frames, (l + 1) * frames), (b) => b !== 0));
  }
  /** One frame flattened, canvas-sized RGBA. */
  renderFrame(index: number): Uint8Array {
    check(w().nx_frame_render(this.id, index));
    return takeResult();
  }
  /** Adds a frame after the current one (a copy of it, or empty) and shows it. */
  addFrame(duplicate: boolean) {
    check(w().nx_frame_add(this.id, duplicate ? 1 : 0));
  }
  removeFrame(index: number) {
    check(w().nx_frame_remove(this.id, index));
  }
  moveFrame(from: number, to: number) {
    check(w().nx_frame_move(this.id, from, to));
  }
  /** Shows another frame; not an undo step. */
  setFrame(index: number) {
    check(w().nx_frame_set(this.id, index));
  }
  setFrameDuration(index: number, ms: number) {
    check(w().nx_frame_duration(this.id, index, ms));
  }
  /** Every frame stacked top to bottom: an animated Minecraft texture. */
  exportStrip(): Uint8Array {
    check(w().nx_frame_strip(this.id));
    return takeResult();
  }
  /** The `.png.mcmeta` that goes next to the strip. */
  animationMcmeta(): string {
    check(w().nx_frame_mcmeta(this.id));
    return decoder.decode(takeResult());
  }
  /** Draws an RGBA image over the active layer, inside the selection only. */
  paste(x: number, y: number, width: number, height: number, rgba: Uint8Array) {
    check(withBytes(rgba, (p, n) => w().nx_paste(this.id, x, y, width, height, p, n)));
  }
  /** The selected pixels of the active layer, or all of it; null when there is nothing. */
  copy(): Clip | null {
    check(w().nx_copy(this.id));
    const r = JSON.parse(decoder.decode(takeResult())) as { x: number; y: number; w: number; h: number };
    return r.w > 0 ? { x: r.x, y: r.y, width: r.w, height: r.h, rgba: blob() } : null;
  }
  /** The clip on a new layer with its top-left at (x, y), selected for the move tool. False when it missed the canvas. */
  pasteLayer(x: number, y: number, clip: Clip): boolean {
    const code = withBytes(clip.rgba, (p, n) => w().nx_paste_layer(this.id, x, y, clip.width, clip.height, p, n));
    if (code === 1) return false;
    check(code);
    return true;
  }
  /** A 1px outline around what is drawn on the active layer. */
  outline(color: number, corners: boolean) {
    check(w().nx_outline(this.id, color, corners ? 1 : 0));
  }
  /** Flips or turns the selection, or everything on the layer when nothing is selected. */
  turn(turn: (typeof TURN)[keyof typeof TURN]) {
    check(w().nx_turn(this.id, turn));
  }
  /** Stretches the selection to a rectangle, without smoothing. */
  scaleTo(x: number, y: number, width: number, height: number) {
    check(w().nx_scale_to(this.id, x, y, width, height));
  }
  /** New canvas size; the old picture is placed at (`dx`, `dy`). */
  resizeCanvas(width: number, height: number, dx: number, dy: number) {
    check(w().nx_resize_canvas(this.id, width, height, dx, dy));
  }
  /** 9-slice resize: the borders keep their size, the rest is stretched or repeated. */
  nineSlice(width: number, height: number, border: { left: number; top: number; right: number; bottom: number }, tile: boolean) {
    check(w().nx_nine_slice(this.id, width, height, border.left, border.top, border.right, border.bottom, tile ? 1 : 0));
  }
  /** One byte per pixel, 1 = selected; `null` when nothing is selected. */
  selection(): Uint8Array | null {
    return w().nx_selection(this.id) === 1 ? takeResult() : null;
  }
  undo(): boolean {
    return w().nx_undo(this.id) === 1;
  }
  redo(): boolean {
    return w().nx_redo(this.id) === 1;
  }

  addLayer() {
    check(w().nx_layer_add(this.id));
  }
  duplicateLayer(index: number) {
    check(w().nx_layer_duplicate(this.id, index));
  }
  removeLayer(index: number) {
    check(w().nx_layer_remove(this.id, index));
  }
  moveLayer(from: number, to: number) {
    check(w().nx_layer_move(this.id, from, to));
  }
  mergeDown(index: number) {
    check(w().nx_layer_merge_down(this.id, index));
  }
  setActive(index: number) {
    check(w().nx_layer_set_active(this.id, index));
  }
  setLayerVisible(index: number, visible: boolean) {
    check(w().nx_layer_set_visible(this.id, index, visible ? 1 : 0));
  }
  setLayerLocked(index: number, locked: boolean) {
    check(w().nx_layer_set_locked(this.id, index, locked ? 1 : 0));
  }
  setLayerOpacity(index: number, opacity: number) {
    check(w().nx_layer_set_opacity(this.id, index, opacity));
  }
  setLayerName(index: number, name: string) {
    check(withBytes(encoder.encode(name), (p, n) => w().nx_layer_set_name(this.id, index, p, n)));
  }
  /** A PNG as a new layer, its top-left corner at (`x`, `y`). */
  importPngLayer(name: string, png: Uint8Array, x = 0, y = 0) {
    check(
      withBytes(encoder.encode(name), (np, nn) =>
        withBytes(png, (p, n) => w().nx_layer_import_png(this.id, np, nn, p, n, x, y)),
      ),
    );
  }

  save(): Uint8Array {
    check(w().nx_doc_save(this.id));
    return takeResult();
  }
  exportPng(scale: number): Uint8Array {
    check(w().nx_doc_export_png(this.id, scale));
    return takeResult();
  }
}

/** Flattened PNG of a saved sprite, without keeping a document open. */
export function spriteToPng(nxs: Uint8Array): Uint8Array {
  const doc = PixelDoc.load(nxs);
  try {
    return doc.exportPng(1);
  } finally {
    doc.free();
  }
}

export interface ExportWarning {
  /** Maps to an i18n message under `menu.warnings`. */
  code: string;
  menu: string;
  item: string | null;
  detail: string;
}

export interface ExportResult {
  /** Paths are relative to the server folder. */
  files: { path: string; content: string }[];
  warnings: ExportWarning[];
  /** Ready-to-paste title per menu id, for menus with a background texture. */
  titles: Record<string, string>;
  /** What to type for each chat symbol, by icon name: the character or a placeholder. */
  symbols: Record<string, string>;
  /** Zip with everything the backgrounds need, when any menu has one. */
  pack: Uint8Array | null;
  /** Suggested file name for `pack`. */
  packName: string;
}

/** What the pack builder needs to know about the project. */
export interface ExportProject {
  name: string;
  namespace: string;
  mcVersion: string;
  codepointStart: number;
}

/** Who delivers background textures to players: a standalone pack or a pack plugin. */
export const DELIVERIES = ["vanilla", "craftengine", "nexo", "oraxen", "itemsadder"] as const;
export type Delivery = (typeof DELIVERIES)[number];

export interface ImportResult {
  /** In the neutral model; pass each through `normalizeMenu` before use. */
  menus: { id: string; items: unknown[] }[];
  /** What the menus had that the editor cannot hold. */
  warnings: ExportWarning[];
  /** Files that are not menus at all: name and reason. */
  failed: [string, string][];
}

/** Reads DeluxeMenus menu files; imported menus never take an id from `taken`. */
export function importDeluxeMenus(files: { name: string; text: string }[], taken: string[]): ImportResult {
  check(withBytes(encoder.encode(JSON.stringify({ files, taken })), (p, n) => w().nx_import_deluxemenus(p, n)));
  return JSON.parse(decoder.decode(takeResult())) as ImportResult;
}

/** A GUI pack read from a zip: menus, and their backgrounds as sprite files. */
export interface GuiPackResult extends ImportResult {
  textures: { name: string; width: number; height: number; nxs: Uint8Array }[];
  /** Whose copy of the menus was taken: nexo, itemsadder, oraxen, craftengine or plain. */
  flavour: string;
}

/** Reads a GUI pack as sold for servers (crates/nx-import/src/guipack.rs). */
export function importGuiPack(zip: Uint8Array, options: { menus: string[]; textures: string[]; prefer: string | null }): GuiPackResult {
  withBytes(zip, (zp, zn) => check(withBytes(encoder.encode(JSON.stringify(options)), (op, on) => w().nx_import_guipack(zp, zn, op, on))));
  const raw = JSON.parse(decoder.decode(takeResult())) as Omit<GuiPackResult, "textures"> & { textures: { name: string; width: number; height: number; size: number }[] };
  const all = blob();
  let at = 0;
  const textures = raw.textures.map(({ size, ...t }) => {
    const nxs = all.slice(at, at + size);
    at += size;
    return { ...t, nxs };
  });
  return { ...raw, textures };
}

/** What an asset pack can hold (crates/nx-library). */
export const ASSET_KINDS = ["texture", "icon", "menu", "palette"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export interface PackManifest {
  format: number;
  name: string;
  author: string;
  version: string;
  license: string;
  description: string;
  tags: string[];
  /** Unix seconds. */
  created: number;
  contents: { kind: AssetKind; name: string; size: number }[];
}

/** `[u32 length][JSON][parts…]`: how binary data goes into the engine alongside a JSON header. */
function frame(head: unknown, parts: Uint8Array[]): Uint8Array {
  const json = encoder.encode(JSON.stringify(head));
  const out = new Uint8Array(4 + json.length + parts.reduce((n, p) => n + p.length, 0));
  new DataView(out.buffer).setUint32(0, json.length, true);
  out.set(json, 4);
  let at = 4 + json.length;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const blob = () => new Uint8Array(w().memory.buffer, w().nx_blob_ptr(), w().nx_blob_len()).slice();

/** Writes a `.nxpack`. Fields of `manifest` it fills itself (format, contents) may be left out. */
export function buildPack(
  manifest: Partial<PackManifest>,
  assets: { kind: AssetKind; name: string; bytes: Uint8Array }[],
  preview: Uint8Array | null,
): Uint8Array {
  const pre = preview ?? new Uint8Array();
  const head = { manifest, preview: pre.length, assets: assets.map((a) => ({ kind: a.kind, name: a.name, len: a.bytes.length })) };
  check(withBytes(frame(head, [pre, ...assets.map((a) => a.bytes)]), (p, n) => w().nx_library_build(p, n)));
  return takeResult();
}

/** Reads a pack's manifest and preview; throws an `EngineError` when it is not a pack. */
export function packInfo(pack: Uint8Array): { manifest: PackManifest; preview: Uint8Array | null } {
  check(withBytes(pack, (p, n) => w().nx_library_info(p, n)));
  const manifest = JSON.parse(decoder.decode(takeResult())) as PackManifest;
  const preview = blob();
  return { manifest, preview: preview.length > 0 ? preview : null };
}

export interface InstallPlan {
  /** Project-relative paths with their contents. */
  files: { path: string; bytes: Uint8Array }[];
  /** Entries for `palettes/palettes.json`. */
  palettes: unknown[];
  /** Assets that got another name because theirs was taken. */
  renamed: { kind: AssetKind; from: string; to: string }[];
}

/**
 * What installing `pack` into a project that already has `taken` would write; with
 * `only`, just those assets (a menu brings its background). Nothing is written here.
 */
export function planInstall(pack: Uint8Array, taken: Record<AssetKind, string[]>, only?: [AssetKind, string][]): InstallPlan {
  check(withBytes(frame({ taken, only }, [pack]), (p, n) => w().nx_library_install(p, n)));
  const head = JSON.parse(decoder.decode(takeResult())) as { files: [string, number][]; palettes: unknown[]; renamed: InstallPlan["renamed"] };
  const bytes = blob();
  let at = 0;
  const files = head.files.map(([path, len]) => {
    const part = bytes.subarray(at, at + len);
    at += len;
    return { path, bytes: part };
  });
  return { files, palettes: head.palettes, renamed: head.renamed };
}

/** Every asset of a pack, with its bytes. */
export function unpackPack(pack: Uint8Array): { manifest: PackManifest; assets: { kind: AssetKind; name: string; bytes: Uint8Array }[] } {
  check(withBytes(pack, (p, n) => w().nx_library_unpack(p, n)));
  const head = JSON.parse(decoder.decode(takeResult())) as { manifest: PackManifest; assets: [AssetKind, string, number][] };
  const bytes = blob();
  let at = 0;
  const assets = head.assets.map(([kind, name, len]) => {
    const part = bytes.slice(at, at + len);
    at += len;
    return { kind, name, bytes: part };
  });
  return { manifest: head.manifest, assets };
}

/** Target codes of `nx_export`. */
export const EXPORT_TARGET = { deluxemenus: 0, commandpanels: 1 } as const;
/** Menu plugins the exporter writes for, in the order they are offered. */
export const HUD_PLUGINS = ["betterhud", "mythichud"] as const;
export type HudPlugin = (typeof HUD_PLUGINS)[number];

export interface HudExportResult {
  files: { path: string; content: string }[];
  warnings: ExportWarning[];
  /** Pictures the plugin builds its resource pack from. */
  assets: { path: string; bytes: Uint8Array }[];
}

/** BetterHud or MythicHUD files for `huds`, which come as stored (`huds/<id>.json`). */
export function exportHuds(plugin: HudPlugin, namespace: string, huds: unknown[], sprites: { kind: "texture" | "icon"; name: string; nxs: Uint8Array }[]): HudExportResult {
  const head = { namespace, huds, sprites: sprites.map((s) => ({ kind: s.kind, name: s.name, len: s.nxs.length })) };
  check(withBytes(frame(head, sprites.map((s) => s.nxs)), (p, n) => w().nx_hud_export(HUD_PLUGINS.indexOf(plugin), p, n)));
  const out = JSON.parse(decoder.decode(takeResult())) as Omit<HudExportResult, "assets"> & { assets: [string, number][] };
  const bytes = blob();
  let at = 0;
  const assets = out.assets.map(([path, len]) => {
    const part = bytes.slice(at, at + len);
    at += len;
    return { path, bytes: part };
  });
  return { ...out, assets };
}

export interface DialogExportResult {
  /** Paths inside the data pack. */
  files: { path: string; content: string }[];
  warnings: ExportWarning[];
  /** The command that opens each dialog, by id. */
  commands: Record<string, string>;
}

/** Where dialogs go: a vanilla data pack, or menus of the DialogMaster plugin. */
export const DIALOG_PLUGINS = ["vanilla", "dialogmaster"] as const;
export type DialogPlugin = (typeof DIALOG_PLUGINS)[number];

/** Dialogs (as stored in `dialogs/<id>.json`) as a data pack or DialogMaster menus. */
export function exportDialogs(plugin: DialogPlugin, namespace: string, mcVersion: string, dialogs: unknown[]): DialogExportResult {
  check(withBytes(encoder.encode(JSON.stringify({ plugin, namespace, mcVersion, dialogs })), (p, n) => w().nx_dialog_export(p, n)));
  return JSON.parse(decoder.decode(takeResult())) as DialogExportResult;
}

export interface HoloExportResult {
  files: { path: string; content: string }[];
  warnings: ExportWarning[];
  /** Commands to run on the server after copying, in order. */
  commands: string[];
}

/** Holograms (as stored in `holograms/<id>.json`) as DecentHolograms files. */
export function exportHolograms(holograms: unknown[]): HoloExportResult {
  check(withBytes(encoder.encode(JSON.stringify(holograms)), (p, n) => w().nx_holo_export(p, n)));
  return JSON.parse(decoder.decode(takeResult())) as HoloExportResult;
}

export type ConfigKind = "bool" | "int" | "float" | "string" | "list" | "map" | "null" | "raw";

/** One key of a plugin config, as read by nx-config. */
export interface ConfigEntry {
  path: string[];
  kind: ConfigKind;
  /** Bool, number, string or list of strings; null for maps, raw YAML and empty values. */
  value: boolean | number | string | string[] | null;
  /** Comment lines right above the key. */
  comment: string;
  /** 0-based line of the key. */
  line: number;
}

/** Every key of a YAML config, in file order. */
export function configOutline(text: string): ConfigEntry[] {
  check(withBytes(encoder.encode(text), (p, n) => w().nx_config_outline(p, n)));
  return JSON.parse(decoder.decode(takeResult())) as ConfigEntry[];
}

/** The config with one value changed (or added) in place; comments and layout stay. */
export function configSet(text: string, path: string[], value: boolean | number | string | string[] | null): string {
  check(withBytes(encoder.encode(JSON.stringify({ text, path, value })), (p, n) => w().nx_config_set(p, n)));
  return decoder.decode(takeResult());
}

/** A ZIP archive of the files. */
export function zipFiles(files: { path: string; bytes: Uint8Array }[]): Uint8Array {
  check(withBytes(frame(files.map((f) => [f.path, f.bytes.length]), files.map((f) => f.bytes)), (p, n) => w().nx_zip(p, n)));
  return blob();
}

/** The files of a ZIP made by `zipFiles` or the pack builder. */
export function unzipFiles(zip: Uint8Array): { path: string; bytes: Uint8Array }[] {
  check(withBytes(zip, (p, n) => w().nx_unzip(p, n)));
  const list = JSON.parse(decoder.decode(takeResult())) as [string, number][];
  const bytes = blob();
  let at = 0;
  return list.map(([path, len]) => {
    const part = bytes.slice(at, at + len);
    at += len;
    return { path, bytes: part };
  });
}

export const MENU_PLUGINS = ["deluxemenus", "commandpanels"] as const;
export type MenuPlugin = (typeof MENU_PLUGINS)[number];

/**
 * Runs a plugin exporter over menus in the neutral model (crates/nx-ir) and builds
 * the resource pack for their background textures (given as saved `.nxs` sprites).
 */
export function exportMenus(
  target: number,
  delivery: Delivery,
  project: ExportProject,
  menus: unknown[],
  textures: { name: string; nxs: Uint8Array }[],
  /** Icons that become characters of the pack's font. */
  symbols: { name: string; nxs: Uint8Array; codepoint: number }[] = [],
): ExportResult {
  const docs: { name: string; doc: PixelDoc }[] = [];
  const signs: { name: string; doc: PixelDoc; codepoint: number }[] = [];
  try {
    for (const t of textures) docs.push({ name: t.name, doc: PixelDoc.load(t.nxs) });
    for (const s of symbols) signs.push({ name: s.name, doc: PixelDoc.load(s.nxs), codepoint: s.codepoint });
    const input = {
      project,
      delivery,
      menus,
      textures: docs.map((d) => ({ name: d.name, doc: d.doc.id })),
      symbols: signs.map((s) => ({ name: s.name, doc: s.doc.id, codepoint: s.codepoint })),
    };
    check(withBytes(encoder.encode(JSON.stringify(input)), (p, n) => w().nx_export(target, p, n)));
    const result = JSON.parse(decoder.decode(takeResult())) as Omit<ExportResult, "pack"> & { pack: boolean };
    const pack = result.pack ? new Uint8Array(w().memory.buffer, w().nx_blob_ptr(), w().nx_blob_len()).slice() : null;
    return { ...result, pack };
  } finally {
    for (const d of [...docs, ...signs]) d.doc.free();
  }
}

export interface McItem {
  /** Without the `minecraft:` prefix. */
  id: string;
  /** English name from the game's language file. */
  name: string;
  block: boolean;
  /** The icon is a stand-in for a model the game draws in code. */
  approx: boolean;
}

export interface McAtlas {
  version: string;
  icon: number;
  columns: number;
  /** In sheet order: item `i` is at column `i % columns`, row `i / columns`. */
  items: McItem[];
  png: Uint8Array;
}

/** Reads a Minecraft client jar and renders every item's inventory icon into one PNG sheet. */
export function buildMcAtlas(jar: Uint8Array, icon: number): McAtlas {
  check(withBytes(jar, (p, n) => w().nx_mc_atlas(p, n, icon)));
  const atlas = JSON.parse(decoder.decode(takeResult())) as Omit<McAtlas, "png">;
  return { ...atlas, png: new Uint8Array(w().memory.buffer, w().nx_blob_ptr(), w().nx_blob_len()).slice() };
}

/** Loads the default font of a server resource pack; returns how many characters it defines. */
export function loadPackFont(zip: Uint8Array): number {
  check(withBytes(zip, (p, n) => w().nx_font_load(p, n)));
  return (JSON.parse(decoder.decode(takeResult())) as { glyphs: number }).glyphs;
}

export function clearPackFont() {
  wasm?.nx_font_clear();
}

/** Pack-defined characters of a string, in GUI pixels relative to where the text starts. */
export interface TitleArt {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Where the first ordinary letter goes. */
  textX: number;
  /** How many characters of the string the pack defines. */
  glyphs: number;
  png: Uint8Array | null;
}

export function renderTitle(text: string): TitleArt {
  check(withBytes(encoder.encode(text), (p, n) => w().nx_font_render(p, n)));
  const layout = JSON.parse(decoder.decode(takeResult())) as Omit<TitleArt, "png">;
  const len = w().nx_blob_len();
  return { ...layout, png: len > 0 ? new Uint8Array(w().memory.buffer, w().nx_blob_ptr(), len).slice() : null };
}

/** One custom character of the loaded pack. */
export interface PackGlyph {
  code: number;
  /** Draws a picture (otherwise it only moves the cursor). */
  image: boolean;
  advance: number;
  width: number;
  height: number;
}

export function listPackGlyphs(): PackGlyph[] {
  check(w().nx_font_list());
  return JSON.parse(decoder.decode(takeResult())) as PackGlyph[];
}
