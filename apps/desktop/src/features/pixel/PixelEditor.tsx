import { usePendingSave } from "@/lib/pending";
import { cn } from "@/lib/utils";
import { useApp } from "@/app/store";
import { ImageUp, Keyboard, Minus, Plus, Scan } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatHotkey } from "@/app/commands";
import { symbolCodes } from "@/features/menu/symbols";
import { titleForTexture } from "@/features/menu/title";
import { firstToOpen, PresetsButton } from "@/features/presets/PresetButtons";
import { draggedKind, droppedAsset } from "@/features/library/store";
import { ignoreEditorKey, overlayOpen, textSelected, typingInto } from "@/lib/hotkeys";
import { api, errorText, type FileEntry, type ProjectInfo } from "@/lib/ipc";
import { CanvasView } from "./CanvasView";
import { IconButton } from "./controls";
import { SelectionOverlay } from "./SelectionOverlay";
import { BackgroundDialog } from "./BackgroundDialog";
import { SymbolDialog } from "./SymbolDialog";
import { TagDialog } from "./TagDialog";
import { TextOverlay } from "./TextOverlay";
import { toHex } from "./color";
import { ColorPanel } from "./ColorPanel";
import { Editor, EditorContext } from "./editor";
import { type Clip, EngineError, loadEngine, PixelDoc, TOOL_CODE, TURN } from "./engine";
import { KeysDialog } from "./KeysDialog";
import { OptionsBar } from "./OptionsBar";
import { OnionSkin, Timeline } from "./Timeline";
import { PalettePanel } from "./PalettePanel";
import { type Palette, PALETTES_FILE, parsePalettesFile, serializePalettes } from "./palettes";
import { isValidSpriteName, NewSpriteDialog, type SpriteKind, SpriteList, spriteName } from "./SpriteList";
import { TOOL_KEYS, TOOLS, usePixel } from "./store";
import { ToolRail } from "./ToolRail";

const isMac = navigator.platform.toLowerCase().includes("mac");
/** Library assets the pixel editor takes: sprites become layers, palettes join the project's. */
const PIXEL_DROPS = ["texture", "icon", "palette"] as const;

/** `U+E800` */
const codeLabel = (code: number) => `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;

/** The character an icon gets in the pack font, once it is saved. */
function useSymbolCode(project: ProjectInfo, kind: SpriteKind, name: string, unsaved: boolean): number | null {
  const [code, setCode] = useState<number | null>(null);
  useEffect(() => {
    if (kind !== "icons") {
      setCode(null);
      return;
    }
    let cancelled = false;
    // A fresh icon gets its character once it is on disk, so ask again after each save.
    symbolCodes(project).then(
      (codes) => !cancelled && setCode(codes[name] ?? null),
      () => !cancelled && setCode(null),
    );
    return () => {
      cancelled = true;
    };
  }, [project, kind, name, unsaved]);
  return code;
}

function StatusStrip({ project, kind, name }: { project: ProjectInfo; kind: SpriteKind; name: string }) {
  const { t } = useTranslation();
  const doc = usePixel((s) => s.doc);
  const hover = usePixel((s) => s.hover);
  const unsaved = usePixel((s) => s.unsaved);
  const code = useSymbolCode(project, kind, name, unsaved);
  if (!doc) return null;
  return (
    <div className="pointer-events-none absolute bottom-2 left-2 flex items-center gap-3 rounded-md border bg-card/90 px-2 py-1 font-mono text-[11px] text-muted-foreground backdrop-blur">
      <span className="max-w-40 truncate text-foreground">{name}</span>
      <span>
        {doc.width} × {doc.height}
      </span>
      {code !== null && (
        <span className="text-primary" title={t("pixel.symbolCode")}>
          {codeLabel(code)}
        </span>
      )}
      <span className="w-16">{hover ? `${hover[0]}, ${hover[1]}` : "—"}</span>
      <span>{unsaved ? t("pixel.unsaved") : t("pixel.saved")}</span>
    </div>
  );
}

/**
 * What the current tool does with the mouse buttons and modifier keys, in the
 * corner of the canvas: the things Aseprite users know and newcomers don't.
 */
function ToolHint() {
  const { t } = useTranslation();
  const tool = usePixel((s) => s.tool);
  return (
    <div
      data-tool-hint
      className="pointer-events-none absolute top-2 left-2 flex max-w-[calc(100%-1rem)] items-center gap-2 rounded-md border bg-card/80 px-2 py-1 text-[11px] text-muted-foreground backdrop-blur"
    >
      <span className="shrink-0 font-medium text-foreground">
        {t(`pixel.tools.${tool}`)} <kbd className="font-mono opacity-70">{TOOL_KEYS[tool]}</kbd>
      </span>
      <span className="truncate">{t(`pixel.toolHints.${tool}`)}</span>
    </div>
  );
}

/** Zoom controls in the corner of the canvas. */
function ZoomStrip({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const zoom = usePixel((s) => s.zoom);
  return (
    <div className="absolute right-2 bottom-2 flex items-center gap-0.5 rounded-md border bg-card/90 p-0.5 backdrop-blur [&>button]:size-6">
      <IconButton title={t("pixel.zoomOut")} onClick={() => editor.renderer?.zoomStep(-1)}>
        <Minus />
      </IconButton>
      <span className="w-12 text-center font-mono text-[11px] text-muted-foreground">{Math.round(zoom * 100)}%</span>
      <IconButton title={t("pixel.zoomIn")} onClick={() => editor.renderer?.zoomStep(1)}>
        <Plus />
      </IconButton>
      <IconButton title={`${t("pixel.keys.title")} (F1)`} onClick={() => usePixel.getState().set({ keysOpen: true })}>
        <Keyboard />
      </IconButton>
      <IconButton title={`${t("pixel.fit")} (${formatHotkey("mod+0")})`} onClick={() => editor.renderer?.fit()}>
        <Scan />
      </IconButton>
    </div>
  );
}

/** The last copy, kept as exact pixels: the system clipboard only holds a PNG of it. */
let clipboard: (Clip & { docWidth: number; docHeight: number }) | null = null;

function clipCanvas(clip: Clip): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = clip.width;
  canvas.height = clip.height;
  canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(clip.rgba), clip.width, clip.height), 0, 0);
  return canvas;
}

/** Best effort: other programs get a PNG; without permission only our own paste works. */
async function writeClipImage(clip: Clip) {
  try {
    const blob = await new Promise<Blob | null>((resolve) => clipCanvas(clip).toBlob(resolve, "image/png"));
    if (!blob || typeof ClipboardItem === "undefined") return;
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  } catch {
    // The clipboard API may be refused; the in-app copy still works.
  }
}

async function readClipImage(file: Blob): Promise<Clip> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
  return { x: 0, y: 0, width: bitmap.width, height: bitmap.height, rgba: new Uint8Array(data.buffer.slice(0)) };
}

/** Arrow keys for nudging with the move tool. */
const NUDGE = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const;

/** Aseprite's zoom keys: 1 = 100 %, 2 = 200 %, 3 = 400 % … 6 = 3200 %. */
const ZOOM_KEYS: Record<string, number> = { Digit1: 1, Digit2: 2, Digit3: 4, Digit4: 8, Digit5: 16, Digit6: 32 };

/** Aseprite's own files, imported with their layers and frames. */
const ASEPRITE = /\.(ase|aseprite)$/i;

export function PixelEditor({ project, kind }: { project: ProjectInfo; kind: SpriteKind }) {
  const { t } = useTranslation();
  const dir = `sprites/${kind}`;
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [loading, setLoading] = useState(true);
  const [newOpen, setNewOpen] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const [symbolOf, setSymbolOf] = useState<string | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const importAs = useRef<"sprite" | "layer">("sprite");

  const report = useCallback(
    (key: string | null, text?: string) => toast.error(key ? t(`pixel.errors.${key}`) : (text ?? "")),
    [t],
  );
  const fail = useCallback(
    (e: unknown) => (e instanceof EngineError ? report(e.key) : report(null, errorText(e))),
    [report],
  );

  const refresh = useCallback(async () => {
    const list = (await api.listFiles(project.path, dir)).filter((f) => f.name.toLowerCase().endsWith(".nxs"));
    setFiles(list);
    return list;
  }, [project.path, dir]);

  /** Swaps the open sprite: the previous one is saved and released. */
  const replace = useCallback(
    async (next: Editor | null) => {
      const prev = editorRef.current;
      editorRef.current = next;
      setEditor(next);
      usePixel.getState().set({ selection: null, selectPreview: null, selectionBox: null, textAt: null });
      if (!next) usePixel.getState().set({ doc: null, unsaved: false, hover: null });
      else useApp.getState().rememberOpen(kind === "icons" ? "icon" : "texture", next.name);
      await Promise.all([prev?.dispose(), next?.save()]);
      await refresh();
    },
    [refresh],
  );

  const open = useCallback(
    async (name: string) => {
      if (editorRef.current?.name === name) return;
      try {
        const doc = PixelDoc.load(await api.readFile(project.path, `${dir}/${name}.nxs`));
        await replace(new Editor(project.path, dir, name, doc, report, false));
      } catch (e) {
        fail(e);
      }
    },
    [project.path, dir, replace, report, fail],
  );

  // Load the engine, the sprite list and project palettes; open the latest sprite.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await loadEngine();
        const palettes = await api.readFile(project.path, PALETTES_FILE).then(parsePalettesFile, () => []);
        const list = await refresh();
        if (cancelled) return;
        usePixel.getState().set({ projectPalettes: palettes });
        const first = firstToOpen(kind === "icons" ? "icon" : "texture", list, (f) => spriteName(f.name));
        if (first) await open(spriteName(first.name));
      } catch (e) {
        if (!cancelled) fail(e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      const current = editorRef.current;
      editorRef.current = null;
      usePixel.getState().set({ doc: null, unsaved: false, hover: null });
      void current?.dispose();
    };
    // Runs once per mount; the parent remounts this component per project and kind.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const taken = files.map((f) => spriteName(f.name));

  const create = async (name: string, width: number, height: number) => {
    try {
      await replace(new Editor(project.path, dir, name, PixelDoc.create(width, height), report, true));
      setNewOpen(false);
    } catch (e) {
      fail(e);
    }
  };

  /** A generated tag becomes a sprite of its own, ready to be touched up by hand. */
  const createTag = async (name: string, art: { w: number; h: number; rgba: Uint8Array }) => {
    try {
      const doc = PixelDoc.create(art.w, art.h);
      doc.paste(0, 0, art.w, art.h, art.rgba);
      await replace(new Editor(project.path, dir, name, doc, report, true));
      setTagOpen(false);
    } catch (e) {
      fail(e);
    }
  };

  const pickPng = (as: "sprite" | "layer") => {
    importAs.current = as;
    fileInput.current?.click();
  };

  const importPng = async (file: File) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const ase = ASEPRITE.test(file.name);
      const base = file.name.replace(/\.(png|ase|aseprite)$/i, "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/\.+$/, "").slice(0, 50);
      const current = editorRef.current;
      if (importAs.current === "layer" && current) {
        // An Aseprite file comes in as one layer: its first frame, flattened.
        let png: Uint8Array = bytes;
        if (ase) {
          const { doc } = PixelDoc.fromAseprite(bytes);
          try {
            png = doc.exportPng(1);
          } finally {
            doc.free();
          }
        }
        current.act((doc) => doc.importPngLayer(base, png));
        return;
      }
      let name = isValidSpriteName(base) ? base.trim() : t(`pixel.defaultName.${kind}`);
      for (let n = 2; taken.some((x) => x.toLowerCase() === name.toLowerCase()); n++) name = `${base} ${n}`;
      let doc: PixelDoc;
      if (ase) {
        const loaded = PixelDoc.fromAseprite(bytes);
        doc = loaded.doc;
        if (loaded.warnings.length > 0) toast.info(loaded.warnings.map((k) => t(`pixel.aseWarnings.${k}`)).join(" "));
      } else doc = PixelDoc.fromPng(bytes);
      await replace(new Editor(project.path, dir, name, doc, report, true));
    } catch (e) {
      if (e instanceof EngineError && e.key === "format" && ASEPRITE.test(file.name)) toast.error(t("pixel.aseBroken"));
      else fail(e);
    }
  };

  const remove = async (name: string) => {
    try {
      if (editorRef.current?.name === name) await replace(null);
      await api.deleteFile(project.path, `${dir}/${name}.nxs`);
      const list = await refresh();
      if (!editorRef.current && list.length > 0) await open(spriteName(list[0].name));
    } catch (e) {
      fail(e);
    }
  };

  const exportPng = async (scale: number) => {
    const current = editorRef.current;
    if (!current) return;
    try {
      const file = `${current.name}${scale > 1 ? `@${scale}x` : ""}.png`;
      const saved = await api.exportFile(file, current.doc.exportPng(scale));
      if (saved) toast.success(t("pixel.exported", { path: saved }));
    } catch (e) {
      fail(e);
    }
  };

  const copyTitle = async () => {
    const current = editorRef.current;
    if (!current) return;
    try {
      await current.save();
      const found = await titleForTexture(project, current.name);
      if (!found) {
        toast.info(t("pixel.titleNoMenu"));
        return;
      }
      if (found.title === null) {
        toast.error(t("pixel.titleNoBackground", { menu: found.menu }));
        return;
      }
      await navigator.clipboard.writeText(found.title);
      toast.success(t("pixel.titleCopied", { menu: found.menu }));
    } catch (e) {
      fail(e);
    }
  };

  const savePalettes = (palettes: Palette[]) =>
    void api.writeFile(project.path, PALETTES_FILE, serializePalettes(palettes, toHex)).catch(fail);

  /** A sprite from the library becomes a layer under the cursor, or a new sprite when none is open. */
  const dropAsset = async (e: React.DragEvent) => {
    const found = droppedAsset(e, PIXEL_DROPS);
    if (!found) return;
    const { asset } = found;
    const [cx, cy] = [e.clientX, e.clientY];
    try {
      if (asset.kind === "palette") {
        const [palette] = parsePalettesFile(new TextEncoder().encode(`[${new TextDecoder().decode(asset.bytes)}]`));
        if (!palette) return;
        const existing = usePixel.getState().projectPalettes;
        let id = palette.id;
        for (let n = 2; existing.some((p) => p.id === id); n++) id = `${palette.id}_${n}`;
        const next = [...existing, { ...palette, id }];
        usePixel.getState().set({ projectPalettes: next, paletteId: id });
        savePalettes(next);
        toast.success(t("library.dropped", { name: palette.name }));
        return;
      }
      await loadEngine();
      const current = editorRef.current;
      const renderer = current?.renderer;
      if (current && renderer) {
        const doc = PixelDoc.load(asset.bytes);
        let png: Uint8Array;
        let size: { width: number; height: number };
        try {
          size = doc.state();
          png = doc.exportPng(1);
        } finally {
          doc.free();
        }
        const rect = renderer.canvas.getBoundingClientRect();
        const [x, y] = renderer.toDoc(cx - rect.left, cy - rect.top);
        current.act((d) => d.importPngLayer(asset.name, png, x - Math.floor(size.width / 2), y - Math.floor(size.height / 2)));
        return;
      }
      let name = asset.name;
      for (let n = 2; taken.some((x) => x.toLowerCase() === name.toLowerCase()); n++) name = `${asset.name} ${n}`;
      await replace(new Editor(project.path, dir, name, PixelDoc.load(asset.bytes), report, true));
      toast.success(t("library.dropped", { name }));
    } catch (err) {
      fail(err);
    }
  };

  // Copy and paste between sprites; images from other programs come through the system clipboard.
  useEffect(() => {
    const copy = (cut: boolean) => {
      const current = editorRef.current;
      if (!current) return false;
      const clip = current.doc.copy();
      if (!clip) {
        toast.info(t("pixel.clip.nothing"));
        return true;
      }
      const size = usePixel.getState().doc;
      clipboard = { ...clip, docWidth: size?.width ?? 0, docHeight: size?.height ?? 0 };
      if (cut && usePixel.getState().selection) current.act((d) => d.clearSelected());
      void writeClipImage(clip);
      return true;
    };
    const paste = (clip: Clip, keepPlace: boolean) => {
      const current = editorRef.current;
      if (!current) return;
      const doc = usePixel.getState().doc ?? { width: clip.width, height: clip.height };
      // Where it was cut from, when that is on this canvas; otherwise in the middle.
      const x = keepPlace ? clip.x : Math.floor((doc.width - clip.width) / 2);
      const y = keepPlace ? clip.y : Math.floor((doc.height - clip.height) / 2);
      let landed = false;
      current.act((d) => void (landed = d.pasteLayer(x, y, clip)));
      if (landed) usePixel.getState().set({ tool: "move" });
      else toast.info(t("pixel.clip.missed"));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      // Selected text (a command in a dialog, say) is copied as text, as usual.
      if (ignoreEditorKey(e) || textSelected()) return;
      if (!(isMac ? e.metaKey : e.ctrlKey) || e.altKey) return;
      if ((e.code === "KeyC" || e.code === "KeyX") && copy(e.code === "KeyX")) e.preventDefault();
    };
    const onPaste = (e: ClipboardEvent) => {
      if (overlayOpen() || typingInto(e.target)) return;
      const current = editorRef.current;
      if (!current) return;
      e.preventDefault();
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      const ours = () => {
        if (!clipboard) return;
        const size = usePixel.getState().doc;
        paste(clipboard, clipboard.docWidth === size?.width && clipboard.docHeight === size?.height);
      };
      if (!file) return ours();
      // Our own copy is on the system clipboard as a PNG too: the same size means it is
      // still ours, and its exact pixels and place are better than the PNG.
      void readClipImage(file).then((image) => {
        if (clipboard && image.width === clipboard.width && image.height === clipboard.height) ours();
        else paste(image, false);
      }, fail);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("paste", onPaste);
    };
  }, [t, fail]);

  usePendingSave(() => editorRef.current?.save());

  // Editor hotkeys. `code` keeps them working on any keyboard layout.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (ignoreEditorKey(e, mod)) return;
      const current = editorRef.current;
      const s = usePixel.getState();

      if (mod) {
        if (!current) return;
        if (e.code === "KeyZ") current.act((d) => void (e.shiftKey ? d.redo() : d.undo()));
        else if (e.code === "KeyY") current.act((d) => void d.redo());
        else if (e.code === "KeyS") void current.save();
        else if (e.code === "KeyA") current.act((d) => d.selectAll());
        else if (e.code === "KeyD") current.act((d) => d.selectNone());
        else if (e.code === "Digit0") current.renderer?.fit();
        // Layers, with Aseprite's keys: duplicate, merge down.
        else if (e.code === "KeyJ") current.act((d) => d.duplicateLayer(d.state().active));
        else if (e.code === "KeyE") current.act((d) => d.mergeDown(d.state().active));
        else if (e.code === "Quote") s.set({ grid: !s.grid });
        else return;
        e.preventDefault();
        return;
      }

      // Frames: Alt+N a copy of this frame, Alt+B an empty one.
      if (e.altKey) {
        if (!current || e.shiftKey) return;
        if (e.code === "KeyN") current.act((d) => d.addFrame(true));
        else if (e.code === "KeyB") current.act((d) => d.addFrame(false));
        else return;
        e.preventDefault();
        return;
      }

      const state = current?.doc.state();
      const frameCount = state?.frames.length ?? 0;
      const goFrame = (index: number) => {
        if (!current || frameCount < 2) return;
        s.set({ playing: false });
        current.act((d) => d.setFrame(((index % frameCount) + frameCount) % frameCount));
      };
      const goLayer = (index: number) => {
        if (!current || !state || index < 0 || index >= state.layers.length) return;
        current.act((d) => d.setActive(index));
      };

      if (e.shiftKey) {
        if (e.code === "KeyN") current?.act((d) => d.addLayer());
        else if (e.code === "KeyH") current?.act((d) => d.turn(TURN.flipX));
        else if (e.code === "KeyV") current?.act((d) => d.turn(TURN.flipY));
        else if (e.code === "Slash") s.set({ keysOpen: true });
        else if (!(e.code in NUDGE && s.tool === "move")) return;
        if (!(e.code in NUDGE)) {
          e.preventDefault();
          return;
        }
      }

      const tool = TOOLS.find((id) => e.code === `Key${TOOL_KEYS[id]}`);
      if (e.code === "F1") {
        e.preventDefault();
        s.set({ keysOpen: true });
      } else if (e.code === "Tab") {
        e.preventDefault();
        s.set({ panelsHidden: !s.panelsHidden });
      } else if (e.code === "Enter" && frameCount > 1) {
        e.preventDefault();
        s.set({ playing: !s.playing });
      } else if (e.code === "F3") {
        e.preventDefault();
        s.set({ onion: !s.onion });
      } else if (e.code in ZOOM_KEYS) current?.renderer?.zoomTo(ZOOM_KEYS[e.code]);
      else if (e.code === "Comma") goFrame((state?.frame ?? 0) - 1);
      else if (e.code === "Period") goFrame((state?.frame ?? 0) + 1);
      else if (e.code === "Home") goFrame(0);
      else if (e.code === "End") goFrame(frameCount - 1);
      // Arrows walk frames and layers, as in Aseprite; with the move tool they nudge instead.
      else if (s.tool !== "move" && (e.code === "ArrowLeft" || e.code === "ArrowRight")) {
        e.preventDefault();
        goFrame((state?.frame ?? 0) + (e.code === "ArrowLeft" ? -1 : 1));
      } else if (s.tool !== "move" && (e.code === "ArrowUp" || e.code === "ArrowDown")) {
        e.preventDefault();
        goLayer((state?.active ?? 0) + (e.code === "ArrowUp" ? 1 : -1));
      } else if (tool) s.set({ tool });
      else if (e.code === "KeyX") s.swapColors();
      else if ((e.code === "Delete" || e.code === "Backspace") && s.selection) current?.act((d) => d.clearSelected());
      else if (e.code === "BracketLeft") s.setSize(s.size - 1);
      else if (e.code === "BracketRight") s.setSize(s.size + 1);
      else if (e.code === "Equal" || e.code === "NumpadAdd") current?.renderer?.zoomStep(1);
      else if (e.code === "Minus" || e.code === "NumpadSubtract") current?.renderer?.zoomStep(-1);
      else if (current && s.tool === "move" && e.code in NUDGE) {
        // Arrows nudge the layer (or the selected pixels) by a pixel; Shift by ten.
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const [dx, dy] = NUDGE[e.code as keyof typeof NUDGE];
        current.act((d) => {
          d.strokeBegin(TOOL_CODE.move, 0, 1, 0, 0, 0);
          d.strokeMove(dx * step, dy * step);
          d.strokeEnd();
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const panelsHidden = usePixel((s) => s.panelsHidden);

  return (
    <EditorContext value={editor}>
      <div className={cn("grid h-full min-h-0", panelsHidden ? "grid-cols-[minmax(0,1fr)]" : "grid-cols-[minmax(0,1fr)_17rem]")}>
        <div className="flex min-h-0 min-w-0 flex-col">
        {/* Across the full width, so every option fits without scrolling. */}
        {editor && (
          <OptionsBar
            onExport={(scale) => void exportPng(scale)} onCopyTitle={kind === "textures" ? () => void copyTitle() : undefined}
            onSymbol={kind === "icons" ? () => void editor.save().then(() => setSymbolOf(editor.name)) : undefined}
          />
        )}
        <div className={cn("grid min-h-0 flex-1", panelsHidden ? "grid-cols-[2.75rem_minmax(0,1fr)]" : "grid-cols-[2.75rem_11rem_minmax(0,1fr)]")}>
        <ToolRail />
        {!panelsHidden && (
        <SpriteList
          kind={kind}
          files={files}
          current={editor?.name ?? null}
          onOpen={(name) => void open(name)}
          onNew={() => setNewOpen(true)}
          onGenerate={() => setTagOpen(true)}
          onImport={() => pickPng("sprite")}
          onDelete={(name) => void remove(name)}
        />
        )}

        <main
          className="flex min-h-0 min-w-0 flex-col"
          onDragOver={(e) => {
            e.preventDefault();
            if (draggedKind(e, PIXEL_DROPS)) e.dataTransfer.dropEffect = "copy";
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (draggedKind(e, PIXEL_DROPS)) {
              void dropAsset(e);
              return;
            }
            const file = [...e.dataTransfer.files].find((f) => /\.png$/i.test(f.name) || ASEPRITE.test(f.name));
            if (file) {
              importAs.current = "sprite";
              void importPng(file);
            }
          }}
        >
          {editor ? (
            <>
              <div className="canvas-backdrop relative min-h-0 flex-1">
                <CanvasView editor={editor} />
                <OnionSkin editor={editor} />
                <SelectionOverlay editor={editor} />
                <TextOverlay editor={editor} />
                {!panelsHidden && <ToolHint />}
                <StatusStrip project={project} kind={kind} name={editor.name} />
                <ZoomStrip editor={editor} />
                {panelsHidden && (
                  <button
                    type="button"
                    onClick={() => usePixel.getState().set({ panelsHidden: false })}
                    className="absolute top-2 right-2 rounded-md border bg-card/90 px-2 py-1 font-mono text-[11px] text-muted-foreground backdrop-blur hover:text-foreground"
                  >
                    {t("pixel.keys.showPanels")}
                  </button>
                )}
              </div>
              <Timeline onImportLayer={() => pickPng("layer")} />
            </>
          ) : (
            <div className="canvas-backdrop grid flex-1 place-items-center">
              {!loading && (
                <div className="max-w-sm rounded-xl border bg-card/90 p-6 text-center shadow-sm backdrop-blur">
                  <p className="font-medium">{t(`pixel.emptyTitle.${kind}`)}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{t("pixel.emptyText")}</p>
                  <div className="mt-4 flex justify-center gap-2">
                    <Button onClick={() => setNewOpen(true)}>
                      <Plus data-icon="inline-start" />
                      {t("pixel.newSprite")}
                    </Button>
                    <Button variant="outline" onClick={() => pickPng("sprite")}>
                      <ImageUp data-icon="inline-start" />
                      {t("pixel.importPng")}
                    </Button>
                    <PresetsButton category="art" />
                  </div>
                </div>
              )}
            </div>
          )}
        </main>
        </div>
        </div>

        {!panelsHidden && (
        <aside data-tour="colors" className="flex min-h-0 flex-col overflow-y-auto border-l">
          <ColorPanel />
          <PalettePanel onChange={savePalettes} />
        </aside>
        )}
        <KeysDialog />
      </div>

      <SymbolDialog project={project} sprite={symbolOf} onClose={() => setSymbolOf(null)} />
      {kind === "textures" ? (
        <BackgroundDialog open={tagOpen} taken={taken} onOpenChange={setTagOpen} onCreate={(name, art) => void createTag(name, art)} />
      ) : (
        <TagDialog open={tagOpen} taken={taken} onOpenChange={setTagOpen} onCreate={(name, art) => void createTag(name, art)} />
      )}
      <NewSpriteDialog kind={kind} open={newOpen} taken={taken} onOpenChange={setNewOpen} onCreate={(n, w, h) => void create(n, w, h)} />
      <input
        ref={fileInput}
        type="file"
        accept="image/png,.ase,.aseprite"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void importPng(file);
        }}
      />
    </EditorContext>
  );
}
