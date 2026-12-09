/**
 * The server's own resource pack, used to show custom font characters in menu
 * titles (backgrounds, icons, shifts) the way the game draws them.
 *
 * The zip stays on this computer: it is kept in IndexedDB and its default font
 * is loaded into the engine.
 */
import { FolderOpen, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { create } from "zustand";
import { Button } from "@/components/ui/button";
import { clearPackFont, EngineError, listPackGlyphs, loadEngine, loadPackFont, type PackGlyph, renderTitle, type TitleArt } from "@/features/pixel/engine";
import { cn } from "@/lib/utils";
import { stored } from "./mc";

const KEY = "pack";

interface Saved {
  name: string;
  zip: Blob;
}

interface PackState {
  status: "empty" | "loading" | "ready";
  name: string;
  /** Characters the pack's default font defines. */
  glyphs: number;
  /** The pack's private-use characters, in code order. */
  list: PackGlyph[];
  /** Changes whenever another pack is loaded, so previews redraw. */
  revision: number;
  load(file: File): Promise<void>;
  clear(): Promise<void>;
}

async function open(name: string, zip: Blob): Promise<Partial<PackState>> {
  const [bytes] = await Promise.all([zip.arrayBuffer(), loadEngine()]);
  const glyphs = loadPackFont(new Uint8Array(bytes));
  return { status: "ready", name, glyphs, list: listPackGlyphs(), revision: Date.now() };
}

export const usePack = create<PackState>((set, get) => ({
  status: "empty",
  name: "",
  glyphs: 0,
  list: [],
  revision: 0,

  async load(file) {
    const before = get().status;
    set({ status: "loading" });
    try {
      set(await open(file.name, file));
      stored("readwrite", (s) => s.put({ name: file.name, zip: file } satisfies Saved, KEY)).catch(() => {});
    } catch (e) {
      set({ status: before });
      throw e;
    }
  },

  async clear() {
    clearPackFont();
    set({ status: "empty", name: "", glyphs: 0, list: [], revision: Date.now() });
    await stored("readwrite", (s) => s.delete(KEY)).catch(() => {});
  },
}));

let restoring: Promise<void> | null = null;

/** Brings back the pack from the last session, once. */
export function restorePack(): Promise<void> {
  restoring ??= stored<Saved | undefined>("readonly", (s) => s.get(KEY))
    .then(async (saved) => {
      if (saved?.zip && usePack.getState().status === "empty") usePack.setState(await open(saved.name, saved.zip));
    })
    .catch(() => {});
  return restoring;
}

export interface DrawnTitle extends Omit<TitleArt, "png"> {
  /** Object URL of the drawn characters, or `null` when the title only shifts text. */
  url: string | null;
}

/** The pack-defined characters of a title, drawn; `null` when there are none. */
export function useTitleArt(title: string): DrawnTitle | null {
  const revision = usePack((s) => s.revision);
  const ready = usePack((s) => s.status === "ready");
  const [art, setArt] = useState<DrawnTitle | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` stands for the loaded pack
  useEffect(() => {
    if (!ready) {
      setArt(null);
      return;
    }
    let url: string | null = null;
    try {
      const { png, ...layout } = renderTitle(title);
      if (png) url = URL.createObjectURL(new Blob([png as BlobPart], { type: "image/png" }));
      setArt(layout.glyphs > 0 ? { ...layout, url } : null);
    } catch {
      setArt(null);
    }
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [title, ready, revision]);
  return art;
}

/** Private-use characters mean something only inside a pack's font. */
export const stripGlyphs = (text: string) => text.replace(/[-]/g, "");

/** Lets the user point at the server's resource pack. */
export function PackField() {
  const { t } = useTranslation();
  const { status, name, glyphs, load, clear } = usePack();
  const input = useRef<HTMLInputElement>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      await load(file);
      toast.success(t("assets.packLoaded", { count: usePack.getState().glyphs }));
    } catch (e) {
      toast.error(t(e instanceof EngineError ? `pixel.errors.${e.key}` : "assets.failed"));
    }
  };

  return (
    <div className="grid gap-1">
      <span className="text-xs text-muted-foreground">{t("assets.pack")}</span>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="sm" className="min-w-0 flex-1 justify-start" disabled={status === "loading"} onClick={() => input.current?.click()}>
          <FolderOpen />
          <span className="truncate">{status === "loading" ? t("assets.loading") : status === "ready" ? name : t("assets.packLoad")}</span>
        </Button>
        {status === "ready" && (
          <Button variant="ghost" size="icon-sm" title={t("assets.packClear")} aria-label={t("assets.packClear")} onClick={() => void clear()}>
            <X />
          </Button>
        )}
      </div>
      <span className="text-[11px] leading-snug text-muted-foreground/80">
        {status === "ready" ? t("assets.packInfo", { count: glyphs }) : t("assets.packHint")}
      </span>
      <input
        ref={input}
        type="file"
        accept=".zip"
        hidden
        onChange={(e) => {
          void onFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}

/** Adds pack characters to a title after the ones it already starts with, so clicks build the prefix in order. */
export function insertGlyph(title: string, glyph: string): string {
  const prefix = title.match(/^[\uE000-\uF8FF]*/)?.[0].length ?? 0;
  return title.slice(0, prefix) + glyph + title.slice(prefix);
}

/** Pictures at least this tall are menu backgrounds rather than icons. */
const BACKGROUND_HEIGHT = 40;
const ICONS_SHOWN = 96;

function GlyphThumb({ glyph, box }: { glyph: PackGlyph; box: number }) {
  const revision = usePack((s) => s.revision);
  const [url, setUrl] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` stands for the loaded pack
  useEffect(() => {
    let made: string | null = null;
    try {
      const { png } = renderTitle(String.fromCodePoint(glyph.code));
      if (png) made = URL.createObjectURL(new Blob([png as BlobPart], { type: "image/png" }));
    } catch {
      made = null;
    }
    setUrl(made);
    return () => {
      if (made) URL.revokeObjectURL(made);
    };
  }, [glyph.code, revision]);
  return url ? <img src={url} alt="" draggable={false} className="pixelated object-contain" style={{ width: box, height: box }} /> : <span style={{ width: box, height: box }} />;
}

const hex = (code: number) => `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
const signed = (n: number) => (n > 0 ? `+${n}` : String(n).replace("-", "\u2212"));

/** The pack's custom characters; a click hands one to `onInsert`. */
export function GlyphPalette({ onInsert }: { onInsert(glyph: string): void }) {
  const { t } = useTranslation();
  const list = usePack((s) => s.list);
  const [open, setOpen] = useState(false);
  if (list.length === 0) return null;

  const backgrounds = list.filter((g) => g.image && g.height >= BACKGROUND_HEIGHT);
  const icons = list.filter((g) => g.image && g.height < BACKGROUND_HEIGHT);
  const shifts = list.filter((g) => !g.image).sort((a, b) => a.advance - b.advance);
  const pick = (g: PackGlyph) => onInsert(String.fromCodePoint(g.code));
  const tile = "rounded-sm border outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring";
  const group = (label: string, children: React.ReactNode) => (
    <div className="grid gap-1">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <div className="flex max-h-40 flex-wrap gap-1 overflow-y-auto">{children}</div>
    </div>
  );

  return (
    <div className="grid gap-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="justify-self-start text-xs text-primary outline-none hover:underline focus-visible:underline">
        {t(open ? "assets.glyphsHide" : "assets.glyphsShow", { count: list.length })}
      </button>
      {open && (
        <div className="grid gap-2 rounded-md border p-2">
          <span className="text-[11px] leading-snug text-muted-foreground/80">{t("assets.glyphsHint")}</span>
          {backgrounds.length > 0 &&
            group(
              t("assets.glyphsBackgrounds"),
              backgrounds.map((g) => (
                <button key={g.code} type="button" title={`${hex(g.code)} · ${g.width}×${g.height}`} aria-label={hex(g.code)} onClick={() => pick(g)} className={cn(tile, "p-0.5")}>
                  <GlyphThumb glyph={g} box={56} />
                </button>
              )),
            )}
          {icons.length > 0 &&
            group(
              t("assets.glyphsIcons"),
              <>
                {icons.slice(0, ICONS_SHOWN).map((g) => (
                  <button key={g.code} type="button" title={`${hex(g.code)} · ${g.width}×${g.height}`} aria-label={hex(g.code)} onClick={() => pick(g)} className={cn(tile, "p-0.5")}>
                    <GlyphThumb glyph={g} box={24} />
                  </button>
                ))}
                {icons.length > ICONS_SHOWN && <span className="self-center px-1 text-[11px] text-muted-foreground">+{icons.length - ICONS_SHOWN}</span>}
              </>,
            )}
          {shifts.length > 0 &&
            group(
              t("assets.glyphsShifts"),
              shifts.map((g) => (
                <button key={g.code} type="button" title={hex(g.code)} onClick={() => pick(g)} className={cn(tile, "h-6 min-w-8 px-1 font-mono text-[11px]", g.advance < 0 ? "text-sky-400" : "text-amber-400")}>
                  {signed(g.advance)}
                </button>
              )),
            )}
        </div>
      )}
    </div>
  );
}
