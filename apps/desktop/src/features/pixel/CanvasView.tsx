import { useEffect, useRef } from "react";
import { useResolvedTheme } from "@/app/theme";
import { alphaOf, pack } from "./color";
import type { Editor } from "./editor";
import { FLAG, SELECT_MODE, TOOL_CODE } from "./engine";
import { CanvasRenderer } from "./renderer";
import { isSelectTool, usePixel } from "./store";

type Drag =
  | { kind: "pan"; x: number; y: number }
  | { kind: "pick"; secondary: boolean }
  | { kind: "stroke"; sx: number; sy: number; shape: "line" | "box" | null }
  | { kind: "select"; lasso: boolean; mode: 0 | 1 | 2; sx: number; sy: number; x: number; y: number; points: number[] };

/** Shift while dragging: lines snap to 45° steps, boxes become squares. */
function constrain(shape: "line" | "box", sx: number, sy: number, x: number, y: number): [number, number] {
  const dx = x - sx;
  const dy = y - sy;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (shape === "line") {
    if (ax > 2 * ay) return [x, sy];
    if (ay > 2 * ax) return [sx, y];
  }
  const d = Math.max(ax, ay);
  return [sx + Math.sign(dx || 1) * d, sy + Math.sign(dy || 1) * d];
}

export function CanvasView({ editor }: { editor: Editor }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const drag = useRef<Drag | null>(null);
  const space = useRef(false);
  const dark = useResolvedTheme() === "dark";
  const grid = usePixel((s) => s.grid);
  const mirrorX = usePixel((s) => s.mirrorX);
  const mirrorY = usePixel((s) => s.mirrorY);

  // Renderer lifetime = canvas element lifetime.
  useEffect(() => {
    const canvas = canvasRef.current!;
    const renderer = new CanvasRenderer(canvas, (zoom) => usePixel.getState().set({ zoom }));
    rendererRef.current = renderer;
    const observer = new ResizeObserver(() => renderer.resize());
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    const renderer = rendererRef.current!;
    editor.attach(renderer);
    return () => {
      if (editor.renderer === renderer) editor.renderer = null;
    };
  }, [editor]);

  useEffect(() => {
    const r = rendererRef.current!;
    Object.assign(r, { dark, grid, mirrorX, mirrorY });
    r.invalidate();
  }, [dark, grid, mirrorX, mirrorY]);

  // Space = temporary hand tool; Esc cancels the stroke in progress.
  useEffect(() => {
    const typing = (e: KeyboardEvent) =>
      e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space" && !typing(e)) {
        space.current = true;
        e.preventDefault();
      }
      if (e.code === "Escape" && drag.current?.kind === "stroke") {
        drag.current = null;
        editor.doc.strokeCancel();
        editor.changed();
      } else if (e.code === "Escape" && drag.current?.kind === "select") {
        drag.current = null;
        usePixel.getState().set({ selectPreview: null });
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") space.current = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [editor]);

  const at = (e: { clientX: number; clientY: number }): [number, number] => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return rendererRef.current!.toDoc(e.clientX - rect.left, e.clientY - rect.top);
  };

  const pick = (x: number, y: number, secondary: boolean) => {
    const color = editor.doc.pick(x, y);
    // Picking empty space keeps the current colour: nobody wants an invisible brush by accident.
    if (alphaOf(color) > 0) usePixel.getState().set(secondary ? { secondary: color } : { primary: color });
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    if (drag.current?.kind === "stroke") {
      // A second button during a stroke cancels it (Aseprite behaviour).
      drag.current = null;
      editor.doc.strokeCancel();
      editor.changed();
      return;
    }
    if (e.button === 1 || space.current) {
      drag.current = { kind: "pan", x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button !== 0 && e.button !== 2) return;

    const s = usePixel.getState();
    const secondary = e.button === 2;
    const color = secondary ? s.secondary : s.primary;
    // Alt is "subtract" for selection tools and the eyedropper for the rest.
    const tool = e.altKey && !isSelectTool(s.tool) ? "picker" : s.tool;
    const [x, y] = at(e);

    if (isSelectTool(tool)) {
      const mode = e.shiftKey ? SELECT_MODE.add : e.altKey ? SELECT_MODE.subtract : SELECT_MODE.replace;
      if (tool === "wand") editor.act((doc) => doc.selectWand(x, y, s.contiguous, mode));
      else drag.current = { kind: "select", lasso: tool === "lasso", mode, sx: x, sy: y, x, y, points: [x, y] };
      return;
    }

    if (tool === "picker") {
      pick(x, y, secondary);
      drag.current = { kind: "pick", secondary };
      return;
    }
    if (tool === "fill") {
      editor.act((doc) => doc.fill(x, y, color, s.contiguous));
      return;
    }

    const flags =
      (s.round ? FLAG.round : 0) |
      (s.filled ? FLAG.filled : 0) |
      (s.pixelPerfect ? FLAG.pixelPerfect : 0) |
      (s.mirrorX && tool !== "move" ? FLAG.mirrorX : 0) |
      (s.mirrorY && tool !== "move" ? FLAG.mirrorY : 0);
    const ink = tool === "eraser" ? pack(0, 0, 0, 255) : color;
    const started = editor.act((doc) => doc.strokeBegin(TOOL_CODE[tool], ink, s.size, flags, x, y));
    if (started) {
      const shape = tool === "line" ? "line" : tool === "rect" || tool === "ellipse" ? "box" : null;
      drag.current = { kind: "stroke", sx: x, sy: y, shape };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const renderer = rendererRef.current!;
    const d = drag.current;
    if (d?.kind === "pan") {
      renderer.pan(e.clientX - d.x, e.clientY - d.y);
      d.x = e.clientX;
      d.y = e.clientY;
      return;
    }

    const [x, y] = at(e);
    const s = usePixel.getState();
    const doc = s.doc;
    const inside = !!doc && x >= 0 && y >= 0 && x < doc.width && y < doc.height;
    const hover = s.hover;
    if (inside ? !hover || hover[0] !== x || hover[1] !== y : hover !== null) s.set({ hover: inside ? [x, y] : null });

    const brush = s.tool === "pencil" || s.tool === "eraser" || s.tool === "dither" || s.tool === "line" || s.tool === "rect" || s.tool === "ellipse";
    renderer.cursor = { x, y, size: brush && !e.altKey ? s.size : 1 };
    renderer.invalidate();

    if (d?.kind === "pick") pick(x, y, d.secondary);
    if (d?.kind === "select" && (d.x !== x || d.y !== y)) {
      d.x = x;
      d.y = y;
      let preview: string;
      if (d.lasso) {
        d.points.push(x, y);
        // Through pixel centres, like the outline the engine will fill.
        preview = `M${d.points.map((v) => v + 0.5).join(" ")}Z`;
      } else {
        const [x0, x1] = [Math.min(d.sx, x), Math.max(d.sx, x) + 1];
        const [y0, y1] = [Math.min(d.sy, y), Math.max(d.sy, y) + 1];
        preview = `M${x0} ${y0}H${x1}V${y1}H${x0}Z`;
      }
      s.set({ selectPreview: preview });
    }
    if (d?.kind === "stroke") {
      // Coalesced events keep fast strokes smooth instead of polygonal.
      const events = d.shape ? [e.nativeEvent] : (e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]);
      for (const ev of events.length ? events : [e.nativeEvent]) {
        let [px, py] = at(ev);
        if (d.shape && e.shiftKey) [px, py] = constrain(d.shape, d.sx, d.sy, px, py);
        editor.doc.strokeMove(px, py);
      }
      editor.paint();
    }
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === "stroke") {
      editor.doc.strokeEnd();
      editor.changed();
    }
    if (d?.kind === "select") {
      usePixel.getState().set({ selectPreview: null });
      const moved = d.points.length > 2 || d.x !== d.sx || d.y !== d.sy;
      editor.act((doc) => {
        // A plain click drops the selection, as in every editor.
        if (!moved) {
          if (d.mode === SELECT_MODE.replace) doc.selectNone();
        } else if (d.lasso) doc.selectLasso(d.points, d.mode);
        else doc.selectRect(d.sx, d.sy, d.x, d.y, d.mode);
      });
    }
  };

  const onPointerLeave = () => {
    const renderer = rendererRef.current;
    if (renderer && !drag.current) {
      renderer.cursor = null;
      renderer.invalidate();
      usePixel.getState().set({ hover: null });
    }
  };

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    rendererRef.current!.zoomStep(e.deltaY < 0 ? 1 : -1, e.clientX - rect.left, e.clientY - rect.top);
  };

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 size-full touch-none cursor-crosshair outline-none"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={onPointerLeave}
      onWheel={onWheel}
      onContextMenu={(e) => e.preventDefault()}
    />
  );
}
