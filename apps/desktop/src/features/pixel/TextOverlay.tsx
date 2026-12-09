import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Color } from "./color";
import type { Editor } from "./editor";
import { usePixel } from "./store";

export interface TextArt {
  w: number;
  h: number;
  rgba: Uint8Array;
}

/**
 * Draws a line of text as hard-edged pixels in one colour, cropped to the ink.
 * The browser's smoothing is cut off at half coverage, so letters stay crisp.
 */
export function rasterize(text: string, font: string, size: number, color: Color): TextArt | null {
  if (!text.trim()) return null;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const spec = `${size}px ${font}`;
  ctx.font = spec;
  const m = ctx.measureText(text);
  const ascent = Math.ceil(m.fontBoundingBoxAscent ?? size);
  const width = Math.min(4096, Math.ceil(m.width) + 4);
  const height = Math.min(4096, ascent + Math.ceil(m.fontBoundingBoxDescent ?? size / 4) + 2);
  canvas.width = width;
  canvas.height = height;
  ctx.font = spec; // resizing a canvas resets its state
  ctx.fillStyle = "#fff";
  ctx.fillText(text, 2, ascent + 1);
  const src = ctx.getImageData(0, 0, width, height).data;

  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (src[(y * width + x) * 4 + 3] < 128) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  if (x1 < x0) return null;
  const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
  const ink = [color & 255, (color >>> 8) & 255, (color >>> 16) & 255, color >>> 24];
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (src[((y + y0) * width + x + x0) * 4 + 3] >= 128) rgba.set(ink, (y * w + x) * 4);
    }
  }
  return { w, h, rgba };
}

/** The text being typed: a field above the clicked pixel and a live preview on the canvas. */
function TextBox({ editor, at }: { editor: Editor; at: [number, number] }) {
  const { t } = useTranslation();
  const font = usePixel((s) => s.textFont);
  const size = usePixel((s) => s.textSize);
  const color = usePixel((s) => s.primary);
  const [text, setText] = useState("");
  const anchor = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const art = useMemo(() => rasterize(text, font, size, color), [text, font, size, color]);
  const pending = useRef<TextArt | null>(null);
  pending.current = art;

  useEffect(() => {
    const canvas = preview.current;
    if (!canvas || !art) return;
    canvas.width = art.w;
    canvas.height = art.h;
    canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(art.rgba), art.w, art.h), 0, 0);
  }, [art]);

  // The view pans and zooms without React knowing, so follow it frame by frame.
  useEffect(() => {
    let frame = 0;
    const follow = () => {
      const r = editor.renderer;
      if (r && anchor.current) {
        anchor.current.style.transform = `translate(${r.ox + at[0] * r.zoom}px, ${r.oy + at[1] * r.zoom}px)`;
        if (preview.current) preview.current.style.width = `${preview.current.width * r.zoom}px`;
      }
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [editor, at]);

  // Leaving the field in any way puts the text down; only Esc throws it away.
  useEffect(
    () => () => {
      const done = pending.current;
      pending.current = null;
      if (done && editor.alive) editor.act((doc) => doc.paste(at[0], at[1], done.w, done.h, done.rgba));
    },
    [editor, at],
  );

  const close = () => {
    if (usePixel.getState().textAt === at) usePixel.getState().set({ textAt: null });
  };

  return (
    <div ref={anchor} className="pointer-events-none absolute top-0 left-0">
      {art && <canvas ref={preview} className="absolute top-0 left-0 max-w-none [image-rendering:pixelated]" />}
      <input
        autoFocus
        value={text}
        placeholder={t("pixel.textPlaceholder")}
        onChange={(e) => setText(e.target.value)}
        onBlur={close}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") pending.current = null;
          if (e.key === "Escape" || e.key === "Enter") {
            // Emptied before closing, so the cleanup above has nothing stale to draw.
            if (e.key === "Escape") setText("");
            close();
          }
        }}
        className="pointer-events-auto absolute bottom-2 left-0 h-7 w-56 rounded-md border bg-card px-2 text-xs shadow-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
    </div>
  );
}

export function TextOverlay({ editor }: { editor: Editor }) {
  const at = usePixel((s) => s.textAt);
  const tool = usePixel((s) => s.tool);
  useEffect(() => {
    if (tool !== "text") usePixel.getState().set({ textAt: null });
  }, [tool]);
  return at && <TextBox key={`${at[0]},${at[1]}`} editor={editor} at={at} />;
}
