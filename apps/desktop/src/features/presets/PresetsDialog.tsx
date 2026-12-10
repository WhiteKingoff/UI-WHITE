import { Boxes, Image, LayoutGrid, Loader2, MessageSquare, MonitorSmartphone, Plus, ScrollText } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useApp } from "@/app/store";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EngineError } from "@/features/pixel/engine";
import { errorText, type ProjectInfo } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import type { Art } from "./art";
import { contents, installDraft } from "./install";
import { CATEGORIES, type Category, type Draft, PRESETS, type Preset } from "./presets";

const CATEGORY_ICONS: Record<Category, typeof Boxes> = { kits: Boxes, menus: LayoutGrid, huds: MonitorSmartphone, holograms: ScrollText, dialogs: MessageSquare, art: Image };

/** The preset's first picture, scaled by whole pixels to fit the card. */
function Thumb({ art, fallback: Icon }: { art: Art | null; fallback: typeof Boxes }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !art) return;
    canvas.width = art.w;
    canvas.height = art.h;
    canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(art.rgba), art.w, art.h), 0, 0);
  }, [art]);
  if (!art) return <Icon className="size-8 text-muted-foreground/60" />;
  // Whole steps when the picture is small; scaled down to fit when it is bigger than the box.
  const fit = Math.min(160 / art.w, 72 / art.h);
  const k = fit >= 1 ? Math.floor(fit) : fit;
  return <canvas ref={ref} className="[image-rendering:pixelated]" style={{ width: art.w * k, height: art.h * k }} />;
}

/** The picture that shows the preset best: a menu background, then any texture, then an icon. */
function cover(d: Draft): Art | null {
  const bg = d.menus.find((m) => m.background)?.background;
  return (
    d.sprites.find((s) => s.kind === "texture" && s.name === bg)?.art ??
    d.sprites.find((s) => s.kind === "texture")?.art ??
    d.sprites.find((s) => s.kind === "icon")?.art ??
    null
  );
}

export function PresetsDialog({ project }: { project: ProjectInfo }) {
  const { t, i18n } = useTranslation();
  const open = useApp((s) => s.presetsOpen);
  const setOpen = useApp((s) => s.setPresetsOpen);
  const setMode = useApp((s) => s.setMode);
  const setPresetFocus = useApp((s) => s.setPresetFocus);
  const asked = useApp((s) => s.presetsCategory);
  const assetsChanged = useApp((s) => s.assetsChanged);
  const [category, setCategory] = useState<Category>("kits");
  const [busy, setBusy] = useState<string | null>(null);
  const ru = i18n.language.startsWith("ru");

  // Built when the dialog first opens (the backgrounds are drawn here) and kept,
  // so the cards stay while the dialog fades out.
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (!open) return;
    setOpened(true);
    setCategory(asked);
  }, [open, asked]);
  const built = useMemo(() => (opened ? PRESETS.map((p) => ({ preset: p, draft: p.build() })) : []), [opened]);
  const shown = built.filter((b) => b.preset.category === category);

  const install = async (preset: Preset, draft: Draft) => {
    setBusy(preset.id);
    try {
      const done = await installDraft(project.path, draft);
      setPresetFocus(done.focus);
      assetsChanged();
      setMode(done.mode);
      setOpen(false);
      const renamed = done.renamed.map((r) => `${r.from} → ${r.to}`).join(", ");
      toast.success(t("presets.installed", { name: ru ? preset.name.ru : preset.name.en, count: done.added.length }), {
        description: renamed ? t("presets.renamed", { list: renamed }) : undefined,
      });
    } catch (e) {
      toast.error(e instanceof EngineError ? t(`pixel.errors.${e.key}`) : errorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <DialogContent className="grid max-h-[85vh] grid-rows-[auto_minmax(0,1fr)] sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t("presets.title")}</DialogTitle>
          <DialogDescription>{t("presets.hint")}</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 grid-cols-[11rem_minmax(0,1fr)] gap-4">
          <nav className="grid content-start gap-0.5" aria-label={t("presets.title")}>
            {CATEGORIES.map((c) => {
              const Icon = CATEGORY_ICONS[c];
              const n = built.filter((b) => b.preset.category === c).length;
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={category === c}
                  className={cn(
                    "flex h-8 items-center gap-2 rounded-md px-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    category === c ? "bg-primary/15 text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                  onClick={() => setCategory(c)}
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="flex-1 truncate">{t(`presets.categories.${c}`)}</span>
                  <span className="font-mono text-[11px] opacity-60">{n}</span>
                </button>
              );
            })}
          </nav>
          <ul className="grid min-h-0 auto-rows-max grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3 overflow-y-auto pr-1">
            {shown.map(({ preset, draft }) => {
              const have = contents(draft);
              return (
                <li key={preset.id} className="flex flex-col overflow-hidden rounded-lg border bg-card">
                  <div className="canvas-backdrop grid h-24 place-items-center overflow-hidden border-b">
                    <Thumb art={cover(draft)} fallback={CATEGORY_ICONS[preset.category]} />
                  </div>
                  <div className="flex flex-1 flex-col gap-1.5 p-3">
                    <p className="text-sm font-medium">{ru ? preset.name.ru : preset.name.en}</p>
                    <p className="flex-1 text-xs leading-snug text-muted-foreground">{ru ? preset.about.ru : preset.about.en}</p>
                    <p className="font-mono text-[11px] text-muted-foreground/80">
                      {Object.entries(have)
                        .map(([kind, n]) => t(`presets.kinds.${kind}`, { n }))
                        .join(" · ")}
                    </p>
                    <Button size="sm" className="mt-1" disabled={busy !== null} onClick={() => void install(preset, draft)}>
                      {busy === preset.id ? <Loader2 data-icon="inline-start" className="animate-spin" /> : <Plus data-icon="inline-start" />}
                      {t("presets.add")}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  );
}
