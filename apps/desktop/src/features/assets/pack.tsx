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
import { clearPackFont, EngineError, loadEngine, loadPackFont, renderTitle, type TitleArt } from "@/features/pixel/engine";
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
  /** Changes whenever another pack is loaded, so previews redraw. */
  revision: number;
  load(file: File): Promise<void>;
  clear(): Promise<void>;
}

async function open(name: string, zip: Blob): Promise<Partial<PackState>> {
  const [bytes] = await Promise.all([zip.arrayBuffer(), loadEngine()]);
  const glyphs = loadPackFont(new Uint8Array(bytes));
  return { status: "ready", name, glyphs, revision: Date.now() };
}

export const usePack = create<PackState>((set, get) => ({
  status: "empty",
  name: "",
  glyphs: 0,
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
    set({ status: "empty", name: "", glyphs: 0, revision: Date.now() });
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
