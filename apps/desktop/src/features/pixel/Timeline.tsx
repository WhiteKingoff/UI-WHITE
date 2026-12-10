import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Copy, CopyPlus, Eye, EyeOff, Film, ImagePlus, Layers2, Lock, LockOpen, Merge, Pause, Play, Plus, SquarePlus, Trash, Trash2 } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api, errorText } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { formatHotkey } from "@/app/commands";
import { IconButton, Track } from "./controls";
import { type Editor, useEditor } from "./editor";
import { TICK_MS } from "./engine";
import { usePixel } from "./store";
import { NumberField } from "@/components/NumberField";

/**
 * The frame before the current one, faint, over the canvas: where things were,
 * to draw the next step of a movement. Follows the view like the selection does.
 */
export function OnionSkin({ editor }: { editor: Editor }) {
  const on = usePixel((s) => s.onion);
  const doc = usePixel((s) => s.doc);
  const canvas = useRef<HTMLCanvasElement>(null);
  const previous = doc && doc.frames.length > 1 ? (doc.frame + doc.frames.length - 1) % doc.frames.length : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the revision is what says the pixels changed
  useEffect(() => {
    if (!on || previous === null || !doc || !canvas.current) return;
    const rgba = editor.doc.renderFrame(previous);
    canvas.current.width = doc.width;
    canvas.current.height = doc.height;
    canvas.current.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(rgba), doc.width, doc.height), 0, 0);
  }, [editor, on, previous, doc?.revision, doc?.width, doc?.height]);

  useEffect(() => {
    if (!on) return;
    let frame = 0;
    const follow = () => {
      const r = editor.renderer;
      if (r && canvas.current) {
        const next = `translate(${r.ox}px, ${r.oy}px) scale(${r.zoom})`;
        if (canvas.current.style.transform !== next) canvas.current.style.transform = next;
      }
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [editor, on]);

  if (!on || previous === null) return null;
  return (
    <canvas
      ref={canvas}
      aria-hidden="true"
      className="pointer-events-none absolute top-0 left-0 origin-top-left opacity-30 [image-rendering:pixelated]"
    />
  );
}

/**
 * The timeline, as in Aseprite: layers are rows (top layer first), frames are
 * columns, and every cell is that layer in that frame. Clicking a cell picks
 * both; the toolbar above acts on the current frame and the current layer.
 */
export function Timeline({ onImportLayer }: { onImportLayer(): void }) {
  const { t } = useTranslation();
  const editor = useEditor();
  const doc = usePixel((s) => s.doc);
  const onion = usePixel((s) => s.onion);
  const set = usePixel((s) => s.set);
  const playing = usePixel((s) => s.playing);
  const setPlaying = (next: boolean | ((p: boolean) => boolean)) => {
    const value = typeof next === "function" ? next(usePixel.getState().playing) : next;
    usePixel.getState().set({ playing: value });
  };

  // Playback steps through the frames with each one's own duration; it is not an edit.
  useEffect(() => {
    if (!playing) return;
    let timer = 0;
    // Drawing while it plays: stop, or the next frame switch would cancel the stroke.
    const stop = (e: PointerEvent) => {
      if (e.target instanceof HTMLCanvasElement) {
        window.clearTimeout(timer);
        setPlaying(false);
      }
    };
    window.addEventListener("pointerdown", stop, true);
    const step = () => {
      const state = editor.doc.state();
      if (state.frames.length < 2) {
        setPlaying(false);
        return;
      }
      const next = (state.frame + 1) % state.frames.length;
      editor.act((d) => d.setFrame(next));
      timer = window.setTimeout(step, state.frames[next]);
    };
    timer = window.setTimeout(step, editor.doc.state().frames[editor.doc.state().frame]);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", stop, true);
    };
  }, [editor, playing]);
  // Another sprite: its own animation starts stopped.
  useEffect(() => () => usePixel.getState().set({ playing: false }), [editor]);

  const [renaming, setRenaming] = useState<number | null>(null);
  // Which cels hold pixels; recomputed when the pixels or the grid change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision and sizes say when the cels changed
  const cels = useMemo(() => (doc ? editor.doc.celMap() : []), [editor, doc?.revision, doc?.layers.length, doc?.frames.length]);

  if (!doc) return null;
  const { frame, frames, active } = doc;
  const top = doc.layers.length - 1;
  const layer = doc.layers[active];
  const count = frames.length;
  const ticks = Math.max(1, Math.round(frames[frame] / TICK_MS));

  const exportStrip = async () => {
    try {
      await editor.save();
      const png = editor.doc.exportStrip();
      const mcmeta = new TextEncoder().encode(editor.doc.animationMcmeta());
      // One "save as": the .mcmeta goes next to the PNG, named after it, as the game wants.
      const saved = await api.exportFile(`${editor.name}.png`, png, [{ suffix: ".mcmeta", bytes: mcmeta }]);
      if (!saved) return;
      toast.success(t("pixel.frames.exported", { path: saved }));
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const pick = (l: number, f: number) => {
    if (l !== active) editor.act((d) => d.setActive(l));
    if (f !== frame) {
      set({ playing: false });
      editor.act((d) => d.setFrame(f));
    }
  };
  const rows = doc.layers.map((l, index) => ({ l, index })).reverse();

  return (
    <div data-tour="timeline" className="flex max-h-[16rem] shrink-0 flex-col border-t bg-card/60">
      <div className="flex h-9 shrink-0 items-center gap-0.5 overflow-x-auto border-b px-1.5 [scrollbar-width:none]">
        <IconButton title={`${playing ? t("pixel.frames.pause") : t("pixel.frames.play")} (Enter)`} disabled={count < 2} onClick={() => setPlaying((p) => !p)}>
          {playing ? <Pause /> : <Play />}
        </IconButton>
        <IconButton title={`${t("pixel.frames.duplicate")} (Alt+N)`} onClick={() => editor.act((d) => d.addFrame(true))}>
          <Copy />
        </IconButton>
        <IconButton title={`${t("pixel.frames.add")} (Alt+B)`} onClick={() => editor.act((d) => d.addFrame(false))}>
          <Plus />
        </IconButton>
        <IconButton title={`${t("pixel.frames.left")} · ${t("shift.toStart")}`} disabled={frame === 0} onClick={(e) => editor.act((d) => d.moveFrame(frame, e.shiftKey ? 0 : frame - 1))}>
          <ArrowLeft />
        </IconButton>
        <IconButton title={`${t("pixel.frames.right")} · ${t("shift.toEnd")}`} disabled={frame === count - 1} onClick={(e) => editor.act((d) => d.moveFrame(frame, e.shiftKey ? count - 1 : frame + 1))}>
          <ArrowRight />
        </IconButton>
        <IconButton title={t("pixel.frames.delete")} disabled={count === 1} onClick={() => editor.act((d) => d.removeFrame(frame))}>
          <Trash2 />
        </IconButton>
        <IconButton
          title={`${t("pixel.frames.onion")} (F3)`}
          aria-pressed={onion}
          className={cn(onion && "bg-primary/15 text-primary")}
          disabled={count < 2}
          onClick={() => set({ onion: !onion })}
        >
          <Layers2 />
        </IconButton>
        <IconButton title={t("pixel.frames.export")} disabled={count < 2} onClick={() => void exportStrip()}>
          <Film />
        </IconButton>
        <label className="ml-1 flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
          {t("pixel.frames.duration")}
          <NumberField
            bare
            min={10}
            max={60000}
            step={50}
            value={frames[frame]}
            onCommit={(ms) => editor.act((d) => d.setFrameDuration(frame, ms))}
            className="h-6 w-16 rounded border bg-background px-1 font-mono text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <span className="hidden xl:inline">{t("pixel.frames.ms", { ticks })}</span>
        </label>

        <span className="flex-1" />
        <span className="ml-1 hidden shrink-0 text-xs whitespace-nowrap text-muted-foreground xl:inline">{t("pixel.layerOpacity")}</span>
        <Track label={t("pixel.layerOpacity")} className="w-20 shrink-0" value={layer.opacity} max={255} onChange={(v) => editor.act((d) => d.setLayerOpacity(active, v))} />
        <span className="w-9 shrink-0 text-right font-mono text-xs text-muted-foreground">{Math.round((layer.opacity / 255) * 100)}%</span>
      </div>

      <div className="min-h-0 overflow-auto">
        <div className="grid w-max min-w-full" style={{ gridTemplateColumns: `13.5rem repeat(${count}, 1.75rem) 1fr` }}>
          {/* Frame numbers; the current frame's column is lit all the way down. */}
          {/* The layer column's head holds the layer buttons, as Aseprite's does. */}
          <div className="sticky top-0 left-0 z-20 flex h-7 items-center justify-between border-r border-b bg-card px-0.5 [&>button]:size-6">
            <IconButton title={`${t("pixel.layerAdd")} (Shift+N)`} onClick={() => editor.act((d) => d.addLayer())}>
              <SquarePlus />
            </IconButton>
            <IconButton title={t("pixel.layerFromPng")} onClick={onImportLayer}>
              <ImagePlus />
            </IconButton>
            <IconButton title={`${t("pixel.layerDuplicate")} (${formatHotkey("mod+j")})`} onClick={() => editor.act((d) => d.duplicateLayer(active))}>
              <CopyPlus />
            </IconButton>
            <IconButton title={`${t("pixel.layerUp")} · ${t("shift.toTop")}`} disabled={active === top} onClick={(e) => editor.act((d) => d.moveLayer(active, e.shiftKey ? top : active + 1))}>
              <ArrowUp />
            </IconButton>
            <IconButton title={`${t("pixel.layerDown")} · ${t("shift.toBottom")}`} disabled={active === 0} onClick={(e) => editor.act((d) => d.moveLayer(active, e.shiftKey ? 0 : active - 1))}>
              <ArrowDown />
            </IconButton>
            <IconButton title={`${t("pixel.layerMerge")} (${formatHotkey("mod+e")})`} disabled={active === 0} onClick={() => editor.act((d) => d.mergeDown(active))}>
              <Merge />
            </IconButton>
            <IconButton title={t("pixel.layerDelete")} disabled={doc.layers.length === 1} onClick={() => editor.act((d) => d.removeLayer(active))}>
              <Trash />
            </IconButton>
          </div>
          {frames.map((ms, f) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: frames are known by position
              key={f}
              type="button"
              title={t("pixel.frames.frame", { n: f + 1, ms })}
              aria-pressed={f === frame}
              onClick={() => pick(active, f)}
              className={cn(
                "sticky top-0 z-10 h-7 border-b font-mono text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                f === frame ? "bg-primary/25 text-foreground" : "bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {f + 1}
            </button>
          ))}
          <div className="sticky top-0 h-7 border-b bg-card" />

          {rows.map(({ l, index }) => (
            <Fragment key={l.id}>
              <div
                className={cn(
                  "sticky left-0 z-10 flex h-7 items-center gap-0.5 border-r pr-1 pl-0.5",
                  index === active ? "bg-primary/20" : "bg-card hover:bg-muted",
                )}
              >
                <IconButton title={l.visible ? t("pixel.layerHide") : t("pixel.layerShow")} onClick={() => editor.act((d) => d.setLayerVisible(index, !l.visible))}>
                  {l.visible ? <Eye /> : <EyeOff className="opacity-50" />}
                </IconButton>
                <IconButton
                  title={l.locked ? t("pixel.layerUnlock") : t("pixel.layerLock")}
                  className={cn(!l.locked && "opacity-40 hover:opacity-100")}
                  onClick={() => editor.act((d) => d.setLayerLocked(index, !l.locked))}
                >
                  {l.locked ? <Lock /> : <LockOpen />}
                </IconButton>
                {renaming === l.id ? (
                  <input
                    autoFocus
                    aria-label={t("pixel.layerRename")}
                    defaultValue={l.name}
                    maxLength={64}
                    className="h-6 min-w-0 flex-1 rounded border bg-background px-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onFocus={(e) => e.currentTarget.select()}
                    onBlur={(e) => {
                      const name = e.currentTarget.value;
                      setRenaming(null);
                      if (name.trim() && name !== l.name) editor.act((d) => d.setLayerName(index, name));
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                      if (e.key === "Escape") setRenaming(null);
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    title={t("pixel.layerRenameHint")}
                    className={cn("h-full min-w-0 flex-1 truncate px-1 text-left text-xs outline-none", !l.visible && "text-muted-foreground")}
                    onClick={() => editor.act((d) => d.setActive(index))}
                    onDoubleClick={() => setRenaming(l.id)}
                  >
                    {l.name}
                  </button>
                )}
              </div>
              {frames.map((_, f) => {
                const filled = cels[index]?.[f] ?? false;
                const here = index === active && f === frame;
                return (
                  <button
                    // biome-ignore lint/suspicious/noArrayIndexKey: cels are known by position
                    key={f}
                    type="button"
                    aria-label={t("pixel.cel", { layer: l.name, n: f + 1 })}
                    data-filled={filled || undefined}
                    aria-pressed={here}
                    onClick={() => pick(index, f)}
                    className={cn(
                      "grid h-7 place-items-center border-b border-border/40 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                      f === frame && "bg-primary/10",
                      index === active && "bg-primary/10",
                      here && "bg-primary/30 ring-1 ring-primary ring-inset",
                      !here && "hover:bg-muted",
                    )}
                  >
                    {/* As in Aseprite: a filled dot where the layer has pixels in this frame, a hollow one where it is empty. */}
                    <span
                      className={cn(
                        "size-2.5 rounded-full",
                        filled ? "bg-foreground/80" : "border border-muted-foreground/50",
                        here && filled && "bg-primary",
                        !l.visible && "opacity-40",
                      )}
                    />
                  </button>
                );
              })}
              <div className={cn("h-7 border-b border-border/40", index === active && "bg-primary/10")} />
            </Fragment>
          ))}
        </div>
      </div>
    </div>
  );
}
