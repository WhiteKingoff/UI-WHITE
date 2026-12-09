import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { BACKGROUND_THEMES, type BackgroundArt, type BackgroundOptions, renderBackground, SLOT_STYLES } from "./menuBackground";
import { isValidSpriteName } from "./SpriteList";

const START: BackgroundOptions = { rows: 3, ...BACKGROUND_THEMES[1], slots: "bevel", banner: false, inventory: true, rounded: true };

function Preview({ art }: { art: BackgroundArt }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = art.w;
    canvas.height = art.h;
    canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(art.rgba), art.w, art.h), 0, 0);
  }, [art]);
  return <canvas ref={ref} className="[image-rendering:pixelated]" style={{ width: art.w * 2, height: art.h * 2 }} />;
}

const chip = (on: boolean) =>
  cn(
    "rounded-md border px-2.5 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
    on ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted hover:text-foreground",
  );

/** A chest menu background drawn from a few choices, as a starting point for painting. */
export function BackgroundDialog({
  open,
  taken,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  taken: string[];
  onOpenChange(open: boolean): void;
  onCreate(name: string, art: BackgroundArt): void;
}) {
  const { t } = useTranslation();
  const [o, setO] = useState<BackgroundOptions>(START);
  const [name, setName] = useState("");
  const set = (patch: Partial<BackgroundOptions>) => setO((prev) => ({ ...prev, ...patch }));
  const art = useMemo(() => renderBackground(o), [o]);

  const auto = useMemo(() => {
    const base = t("pixel.background.defaultName", { rows: o.rows });
    let n = 1;
    let candidate = base;
    while (taken.some((x) => x.toLowerCase() === candidate.toLowerCase())) candidate = `${base} ${++n}`;
    return candidate;
  }, [o.rows, taken, t]);
  const fileName = name.trim() || auto;
  const exists = taken.some((x) => x.toLowerCase() === fileName.toLowerCase());
  const valid = isValidSpriteName(fileName) && !exists;

  useEffect(() => {
    if (open) setName("");
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) onCreate(fileName, art);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("pixel.background.title")}</DialogTitle>
            <DialogDescription>{t("pixel.background.hint")}</DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-5">
            <div className="grid place-items-center rounded-lg border bg-black/40 p-3">
              <Preview art={art} />
            </div>

            <div className="grid content-start gap-3">
              <div className="grid gap-1.5">
                <Label>{t("pixel.background.rows")}</Label>
                <div className="flex gap-1">
                  {[1, 2, 3, 4, 5, 6].map((rows) => (
                    <button key={rows} type="button" aria-pressed={o.rows === rows} onClick={() => set({ rows })} className={cn(chip(o.rows === rows), "w-8 px-0 font-mono")}>
                      {rows}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-1.5">
                <Label>{t("pixel.background.theme")}</Label>
                <div className="flex flex-wrap gap-1.5">
                  {BACKGROUND_THEMES.map((theme) => {
                    const on = o.panel === theme.panel && o.slot === theme.slot && o.outline === theme.outline;
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        title={t(`pixel.background.themes.${theme.id}`)}
                        aria-label={t(`pixel.background.themes.${theme.id}`)}
                        aria-pressed={on}
                        onClick={() => set({ panel: theme.panel, slot: theme.slot, outline: theme.outline })}
                        className={cn("grid size-8 place-items-center rounded-md border-2 outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "border-primary" : "border-transparent")}
                        style={{ background: theme.panel }}
                      >
                        <span className="size-3.5 rounded-sm border" style={{ background: theme.slot, borderColor: theme.outline }} />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap gap-4">
                {(["panel", "slot", "outline"] as const).map((key) => (
                  <label key={key} className="grid gap-1.5">
                    <Label>{t(`pixel.background.${key}`)}</Label>
                    <input type="color" aria-label={t(`pixel.background.${key}`)} value={o[key]} onChange={(e) => set({ [key]: e.target.value })} className="h-7 w-12 rounded border bg-transparent" />
                  </label>
                ))}
              </div>

              <div className="grid gap-1.5">
                <Label>{t("pixel.background.slots")}</Label>
                <div className="flex gap-1.5">
                  {SLOT_STYLES.map((slots) => (
                    <button key={slots} type="button" aria-pressed={o.slots === slots} onClick={() => set({ slots })} className={chip(o.slots === slots)}>
                      {t(`pixel.background.slotStyles.${slots}`)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-1.5 text-sm">
                {(["inventory", "banner", "rounded"] as const).map((key) => (
                  <label key={key} className="flex items-center gap-2">
                    <input type="checkbox" className="size-4 accent-primary" checked={o[key]} onChange={(e) => set({ [key]: e.target.checked })} />
                    {t(`pixel.background.${key}`)}
                  </label>
                ))}
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="bg-name">{t("newProject.name")}</Label>
                <Input id="bg-name" value={name} placeholder={auto} maxLength={60} aria-invalid={exists} onChange={(e) => setName(e.target.value)} />
                {exists && <p className="text-xs text-destructive">{t("pixel.nameTaken")}</p>}
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("newProject.cancel")}
            </Button>
            <Button type="submit" disabled={!valid}>
              {t("newProject.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
