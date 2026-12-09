import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { isValidSpriteName } from "./SpriteList";
import { renderTag, TAG_PRESETS, TAG_SHAPES, type TagArt, type TagOptions, unsupported } from "./tag";

const START: TagOptions = { text: "VIP", height: 9, shape: "rounded", plate: "#f5b301", ink: "#3b2a00", outline: false, shade: true, shadow: false };

/** The tag drawn with hard pixels, `scale` screen pixels to one of its own. */
function TagCanvas({ art, scale, className }: { art: TagArt; scale: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = art.w;
    canvas.height = art.h;
    canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(art.rgba), art.w, art.h), 0, 0);
  }, [art]);
  return <canvas ref={ref} className={cn("[image-rendering:pixelated]", className)} style={{ width: art.w * scale, height: art.h * scale }} />;
}

const chip = (on: boolean) =>
  cn(
    "rounded-md border px-2.5 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
    on ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted hover:text-foreground",
  );

export function TagDialog({
  open,
  taken,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  taken: string[];
  onOpenChange(open: boolean): void;
  onCreate(name: string, art: TagArt): void;
}) {
  const { t } = useTranslation();
  const [o, setO] = useState<TagOptions>(START);
  const [name, setName] = useState("");
  const set = (patch: Partial<TagOptions>) => setO((prev) => ({ ...prev, ...patch }));
  const art = useMemo(() => renderTag(o), [o]);
  const missing = unsupported(o.text);

  // The file is named after the text unless the user typed a name of their own.
  const auto = `tag ${o.text.trim().toLowerCase()}`.trim();
  const fileName = (name.trim() || auto).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
  const exists = taken.some((x) => x.toLowerCase() === fileName.toLowerCase());
  const valid = !!art && isValidSpriteName(fileName) && !exists;

  useEffect(() => {
    if (open) setName("");
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && art) onCreate(fileName, art);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("pixel.tag.title")}</DialogTitle>
            <DialogDescription>{t("pixel.tag.hint")}</DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 rounded-lg border bg-black/40 p-4">
            <div className="flex min-h-[72px] items-center justify-center overflow-hidden">
              {art ? <TagCanvas art={art} scale={Math.max(2, Math.min(8, Math.floor(430 / art.w)))} /> : <span className="text-sm text-muted-foreground">{t("pixel.tag.empty")}</span>}
            </div>
            {art && (
              // Everything at GUI scale 2: letters 14 px tall, the tag at 2×.
              <div className="grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5 font-mono text-sm text-white">
                <span className="text-[11px] text-white/50">{t("pixel.tag.chat")}</span>
                <div className="flex items-center gap-1.5 rounded bg-black/50 px-2 py-1">
                  <TagCanvas art={art} scale={2} />
                  <span>Steve: gg</span>
                </div>
                <span className="text-[11px] text-white/50">{t("pixel.tag.tab")}</span>
                {/* A row of the player list: grey bar, head, name, ping bars. */}
                <div className="flex w-64 items-center gap-1.5 bg-white/15 px-0.5 py-px">
                  <span className="size-4 shrink-0 bg-[#6b4a2f] shadow-[inset_0_-6px_0_#c69c6d]" />
                  <TagCanvas art={art} scale={2} />
                  <span className="flex-1 truncate">Steve</span>
                  <span className="flex h-3.5 items-end gap-px pr-0.5">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <span key={n} className="w-0.5 bg-[#3f3]" style={{ height: n * 2 + 4 }} />
                    ))}
                  </span>
                </div>
                <span className="text-[11px] text-white/50">{t("pixel.tag.head")}</span>
                {/* The name tag over a player: a dark box above the head. */}
                <div className="flex w-fit flex-col items-center gap-1 pl-6">
                  <div className="flex items-center gap-1.5 bg-black/40 px-1 py-px">
                    <TagCanvas art={art} scale={2} />
                    <span>Steve</span>
                  </div>
                  <span className="size-8 bg-[#6b4a2f] shadow-[inset_0_-14px_0_#c69c6d]" />
                </div>
              </div>
            )}
          </div>

          <div className="grid gap-1.5">
            <Label>{t("pixel.tag.presets")}</Label>
            <div className="flex flex-wrap gap-1.5">
              {TAG_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => set({ text: p.text, plate: p.plate, ink: p.ink })}
                  className="rounded-md border px-2 py-1 font-mono text-[11px] font-semibold outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring"
                  style={{ background: p.plate, color: p.ink }}
                >
                  {p.text}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="tag-text">{t("pixel.tag.text")}</Label>
              <Input id="tag-text" autoFocus value={o.text} maxLength={24} onChange={(e) => set({ text: e.target.value })} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="tag-name">{t("newProject.name")}</Label>
              <Input id="tag-name" value={name} placeholder={auto} maxLength={60} aria-invalid={exists} onChange={(e) => setName(e.target.value)} />
            </div>
          </div>
          {missing.length > 0 && <p className="-mt-2 text-xs text-destructive">{t("pixel.tag.unsupported", { chars: missing.join(" ") })}</p>}
          {exists && <p className="-mt-2 text-xs text-destructive">{t("pixel.nameTaken")}</p>}

          <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
            <div className="grid gap-1.5">
              <Label>{t("pixel.tag.shape")}</Label>
              <div className="flex gap-1.5">
                {TAG_SHAPES.map((shape) => (
                  <button key={shape} type="button" aria-pressed={o.shape === shape} onClick={() => set({ shape })} className={chip(o.shape === shape)}>
                    {t(`pixel.tag.shapes.${shape}`)}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label>{t("pixel.height")}</Label>
              <div className="flex gap-1.5">
                {([7, 9] as const).map((height) => (
                  <button
                    key={height}
                    type="button"
                    disabled={o.shape === "none"}
                    aria-pressed={o.height === height}
                    onClick={() => set({ height })}
                    className={cn(chip(o.height === height), "font-mono disabled:opacity-40")}
                  >
                    {height} px
                  </button>
                ))}
              </div>
            </div>
            <label className="grid gap-1.5 text-sm">
              <Label>{t("pixel.tag.plate")}</Label>
              <input type="color" aria-label={t("pixel.tag.plate")} disabled={o.shape === "none"} value={o.plate} onChange={(e) => set({ plate: e.target.value })} className="h-7 w-12 rounded border bg-transparent disabled:opacity-40" />
            </label>
            <label className="grid gap-1.5 text-sm">
              <Label>{t("pixel.tag.ink")}</Label>
              <input type="color" aria-label={t("pixel.tag.ink")} value={o.ink} onChange={(e) => set({ ink: e.target.value })} className="h-7 w-12 rounded border bg-transparent" />
            </label>
          </div>

          <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
            {(["outline", "shade", "shadow"] as const).map((key) => (
              <label key={key} className={cn("flex items-center gap-2", key !== "shadow" && o.shape === "none" && "opacity-40")}>
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  disabled={key !== "shadow" && o.shape === "none"}
                  checked={o[key]}
                  onChange={(e) => set({ [key]: e.target.checked })}
                />
                {t(`pixel.tag.${key}`)}
              </label>
            ))}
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
