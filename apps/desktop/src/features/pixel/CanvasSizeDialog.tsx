import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { useEditor } from "./editor";
import { usePixel } from "./store";

const MAX = 4096;
type Mode = "canvas" | "slice";
type Side = "left" | "top" | "right" | "bottom";
const SIDES: Side[] = ["left", "top", "right", "bottom"];

const chip = (on: boolean) =>
  cn(
    "h-7 rounded-md border px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
    on ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted hover:text-foreground",
  );

const clampInt = (v: string, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));

/** The current picture with the 9-slice borders drawn over it. */
function SlicePreview({ border }: { border: Record<Side, number> }) {
  const editor = useEditor();
  const doc = usePixel((s) => s.doc);
  const ref = useRef<HTMLCanvasElement>(null);
  const w = doc?.width ?? 1;
  const h = doc?.height ?? 1;
  const scale = Math.max(1, Math.min(8, Math.floor(200 / Math.max(w, h))));
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = w;
    canvas.height = h;
    editor.doc.flush();
    canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(editor.doc.pixels(w, h)), w, h), 0, 0);
  }, [editor, w, h]);
  const line = "absolute border-primary/90";
  return (
    <div className="canvas-backdrop relative shrink-0 rounded border" style={{ width: w * scale, height: h * scale }}>
      <canvas ref={ref} className="absolute inset-0 [image-rendering:pixelated]" style={{ width: w * scale, height: h * scale }} />
      <span className={cn(line, "inset-y-0 border-l border-dashed")} style={{ left: border.left * scale }} />
      <span className={cn(line, "inset-y-0 border-l border-dashed")} style={{ left: (w - border.right) * scale }} />
      <span className={cn(line, "inset-x-0 border-t border-dashed")} style={{ top: border.top * scale }} />
      <span className={cn(line, "inset-x-0 border-t border-dashed")} style={{ top: (h - border.bottom) * scale }} />
    </div>
  );
}

/**
 * Changes the canvas size: plainly (pick where the old picture goes) or as a
 * 9-slice, where the corners stay as drawn and the edges stretch or repeat.
 */
export function CanvasSizeDialog({ open, onOpenChange }: { open: boolean; onOpenChange(open: boolean): void }) {
  const { t } = useTranslation();
  const editor = useEditor();
  const doc = usePixel((s) => s.doc);
  const [mode, setMode] = useState<Mode>("canvas");
  const [width, setWidth] = useState(16);
  const [height, setHeight] = useState(16);
  const [anchor, setAnchor] = useState<[number, number]>([1, 1]);
  const [border, setBorder] = useState<Record<Side, number>>({ left: 4, top: 4, right: 4, bottom: 4 });
  const [tile, setTile] = useState(false);

  // Start from the current size every time the dialog opens.
  useEffect(() => {
    if (!open || !doc) return;
    setWidth(doc.width);
    setHeight(doc.height);
    const b = Math.max(0, Math.min(4, Math.floor((Math.min(doc.width, doc.height) - 1) / 2)));
    setBorder({ left: b, top: b, right: b, bottom: b });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!doc) return null;
  const fits = border.left + border.right <= Math.min(doc.width, width) && border.top + border.bottom <= Math.min(doc.height, height);
  const valid = width >= 1 && height >= 1 && (mode === "canvas" || fits);

  const apply = () => {
    if (!valid) return;
    const ok = editor.act((d) => {
      if (mode === "slice") d.nineSlice(width, height, border, tile);
      else {
        // 0 = keep the left/top edge, 1 = centre, 2 = keep the right/bottom edge.
        const offset = (a: number, from: number, to: number) => (a === 0 ? 0 : a === 1 ? Math.floor((to - from) / 2) : to - from);
        d.resizeCanvas(width, height, offset(anchor[0], doc.width, width), offset(anchor[1], doc.height, height));
      }
    });
    if (ok) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            apply();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("pixel.resize.title")}</DialogTitle>
            <DialogDescription>{t("pixel.resize.current", { w: doc.width, h: doc.height })}</DialogDescription>
          </DialogHeader>

          <div className="flex gap-1.5">
            {(["canvas", "slice"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={chip(mode === m)}>
                {t(`pixel.resize.modes.${m}`)}
              </button>
            ))}
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">{t(`pixel.resize.hints.${mode}`)}</p>

          <div className="flex items-start gap-5">
            <div className="grid content-start gap-3">
              <div className="flex gap-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="cs-w">{t("pixel.resize.width")}</Label>
                  <Input id="cs-w" type="number" min={1} max={MAX} className="w-24 font-mono" value={width} onChange={(e) => setWidth(clampInt(e.target.value, 1, MAX))} />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="cs-h">{t("pixel.resize.height")}</Label>
                  <Input id="cs-h" type="number" min={1} max={MAX} className="w-24 font-mono" value={height} onChange={(e) => setHeight(clampInt(e.target.value, 1, MAX))} />
                </div>
              </div>

              {mode === "canvas" ? (
                <div className="grid gap-1.5">
                  <Label>{t("pixel.resize.anchor")}</Label>
                  <div className="grid w-fit grid-cols-3 gap-1">
                    {[0, 1, 2].flatMap((y) =>
                      [0, 1, 2].map((x) => {
                        const on = anchor[0] === x && anchor[1] === y;
                        return (
                          <button
                            key={`${x}${y}`}
                            type="button"
                            aria-label={t("pixel.resize.anchorAt", { x: x + 1, y: y + 1 })}
                            aria-pressed={on}
                            onClick={() => setAnchor([x, y])}
                            className={cn("size-7 rounded border outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "border-primary bg-primary" : "hover:bg-muted")}
                          />
                        );
                      }),
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <div className="grid gap-1.5">
                    <Label>{t("pixel.resize.border")}</Label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {SIDES.map((side) => (
                        <label key={side} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <span className="w-12">{t(`pixel.resize.sides.${side}`)}</span>
                          <Input
                            type="number"
                            min={0}
                            max={MAX}
                            aria-label={t(`pixel.resize.sides.${side}`)}
                            className="h-7 w-16 font-mono text-xs"
                            value={border[side]}
                            onChange={(e) => setBorder((b) => ({ ...b, [side]: clampInt(e.target.value, 0, MAX) }))}
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    {[false, true].map((on) => (
                      <button key={String(on)} type="button" aria-pressed={tile === on} onClick={() => setTile(on)} className={chip(tile === on)}>
                        {t(on ? "pixel.resize.tile" : "pixel.resize.stretch")}
                      </button>
                    ))}
                  </div>
                  {!fits && <p className="max-w-56 text-xs text-destructive">{t("pixel.resize.tooThick")}</p>}
                </>
              )}
            </div>
            {mode === "slice" && <SlicePreview border={border} />}
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("newProject.cancel")}
            </Button>
            <Button type="submit" disabled={!valid}>
              {t("pixel.resize.apply")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
