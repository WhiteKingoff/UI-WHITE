import { ArrowLeft, ArrowRight, Copy, Film, Layers2, Pause, Play, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api, errorText } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { IconButton } from "./controls";
import { type Editor, useEditor } from "./editor";
import { TICK_MS } from "./engine";
import { usePixel } from "./store";
import { NumberField } from "@/components/NumberField";

/** One frame, small. Redrawn whenever the sprite changes. */
function FrameThumb({ index, revision }: { index: number; revision: number }) {
  const editor = useEditor();
  const canvas = useRef<HTMLCanvasElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the revision is what says the pixels changed
  useEffect(() => {
    const thumb = editor.doc.frameThumbnail(index, 40);
    if (!canvas.current || !thumb) return;
    canvas.current.width = thumb.width;
    canvas.current.height = thumb.height;
    canvas.current.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(thumb.rgba), thumb.width, thumb.height), 0, 0);
  }, [editor, index, revision]);
  return <canvas ref={canvas} className="size-full object-contain [image-rendering:pixelated]" />;
}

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

/** Frames of the open sprite: pick, add, reorder, time and play them. */
export function Timeline() {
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

  if (!doc) return null;
  const { frame, frames } = doc;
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

  return (
    <div className="flex h-[4.5rem] shrink-0 items-stretch gap-2 border-t bg-card/60 px-2 py-1.5">
      <div className="flex flex-col justify-between">
        <div className="flex items-center gap-0.5">
          <IconButton title={playing ? t("pixel.frames.pause") : t("pixel.frames.play")} disabled={count < 2} onClick={() => setPlaying((p) => !p)}>
            {playing ? <Pause /> : <Play />}
          </IconButton>
          <IconButton title={t("pixel.frames.duplicate")} onClick={() => editor.act((d) => d.addFrame(true))}>
            <Copy />
          </IconButton>
          <IconButton title={t("pixel.frames.add")} onClick={() => editor.act((d) => d.addFrame(false))}>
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
            title={t("pixel.frames.onion")}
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
        </div>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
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
          {t("pixel.frames.ms", { ticks })}
        </label>
      </div>

      <ol className="flex min-w-0 flex-1 items-stretch gap-1 overflow-x-auto">
        {frames.map((ms, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: frames are known by position
          <li key={index}>
            <button
              type="button"
              title={t("pixel.frames.frame", { n: index + 1, ms })}
              aria-pressed={index === frame}
              onClick={() => editor.act((d) => d.setFrame(index))}
              className={cn(
                "relative grid h-full w-12 place-items-center overflow-hidden rounded-md border bg-muted/50 p-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                index === frame ? "border-primary ring-1 ring-primary" : "hover:border-foreground/40",
              )}
            >
              <FrameThumb index={index} revision={doc.revision} />
              <span className="absolute right-0.5 bottom-0 font-mono text-[10px] text-muted-foreground">{index + 1}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
