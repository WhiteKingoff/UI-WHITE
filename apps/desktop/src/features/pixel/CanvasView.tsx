import { useEffect, useRef } from "react";
import { useResolvedTheme } from "@/app/theme";
import { alphaOf, pack } from "./color";
import type { Editor } from "./editor";
import { FLAG, SELECT_MODE, TOOL_CODE } from "./engine";
import { CanvasRenderer } from "./renderer";
import { HANDLES } from "./SelectionOverlay";
import { isSelectTool, usePixel } from "./store";
import { overlayOpen, typingInto } from "@/lib/hotkeys";

type Drag =
  | { kind: "pan"; x: number; y: number }
  | { kind: "pick"; secondary: boolean }
  | { kind: "stroke"; sx: number; sy: number; shape: Shape | null; freehand: boolean; lx: number; ly: number }
  | { kind: "scale"; hx: number; hy: number; box: [number, number, number, number]; rect: [number, number, number, number] }
  | { kind: "select"; lasso: boolean; mode: 0 | 1 | 2; sx: number; sy: number; x: number; y: number; points: number[]; shiftAtStart: boolean };

type Shape = "line" | "box" | "axis";

/** Shift while dragging: lines snap to 45° steps, boxes become squares, moves keep to one axis. */
function constrain(shape: Shape, sx: number, sy: number, x: number, y: number): [number, number] {
  const dx = x - sx;
  const dy = y - sy;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (shape === "axis") return ax >= ay ? [x, sy] : [sx, y];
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
  /** Where the last freehand stroke ended: Shift+click draws a straight line from there. */
  const lastPoint = useRef<[number, number] | null>(null);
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
    // Space on a focused button or in a dialog keeps its usual meaning.
    const typing = (e: KeyboardEvent) =>
      overlayOpen() || typingInto(e.target) || (e.target instanceof HTMLElement && e.target.closest("button, a, [role=switch], [role=checkbox], [role=tab]") !== null);
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space" && !typing(e)) {
        space.current = true;
        e.preventDefault();
      }
      if (e.code === "Escape" && drag.current?.kind === "stroke") {
        drag.current = null;
        editor.doc.strokeCancel();
        editor.changed();
      } else if (e.code === "Escape" && (drag.current?.kind === "select" || drag.current?.kind === "scale")) {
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

  /** The scale handle of the selection under the pointer, if the move tool is showing them. */
  const handleAt = (e: { clientX: number; clientY: number }): [number, number] | null => {
    const s = usePixel.getState();
    const r = rendererRef.current;
    const box = s.selectionBox;
    if (s.tool !== "move" || !box || !r) return null;
    const rect = canvasRef.current!.getBoundingClientRect();
    const near = (doc: number, origin: number, client: number) => Math.abs(origin + doc * r.zoom - client) <= 6;
    return (
      HANDLES.find(
        ([hx, hy]) => near(box[0] + (box[2] * hx) / 2, r.ox, e.clientX - rect.left) && near(box[1] + (box[3] * hy) / 2, r.oy, e.clientY - rect.top),
      ) ?? null
    );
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

    const handle = handleAt(e);
    if (handle && s.selectionBox && !e.altKey) {
      drag.current = { kind: "scale", hx: handle[0], hy: handle[1], box: s.selectionBox, rect: s.selectionBox };
      return;
    }
    if (tool === "text") {
      s.set({ textAt: [x, y] });
      return;
    }
    if (isSelectTool(tool)) {
      const mode = e.shiftKey ? SELECT_MODE.add : e.altKey ? SELECT_MODE.subtract : SELECT_MODE.replace;
      if (tool === "wand") editor.act((doc) => doc.selectWand(x, y, s.contiguous, mode));
      else drag.current = { kind: "select", lasso: tool === "lasso", mode, sx: x, sy: y, x, y, points: [x, y], shiftAtStart: e.shiftKey };
      return;
    }

    if (tool === "picker") {
      pick(x, y, secondary);
      drag.current = { kind: "pick", secondary };
      return;
    }
    if (tool === "fill") {
      // Shift fills the other way: every pixel of that colour, or only the touching ones.
      editor.act((doc) => doc.fill(x, y, color, e.shiftKey ? !s.contiguous : s.contiguous));
      return;
    }

    const flags =
      (s.round ? FLAG.round : 0) |
      (s.filled ? FLAG.filled : 0) |
      (s.pixelPerfect ? FLAG.pixelPerfect : 0) |
      (s.mirrorX && tool !== "move" && tool !== "gradient" ? FLAG.mirrorX : 0) |
      (s.mirrorY && tool !== "move" && tool !== "gradient" ? FLAG.mirrorY : 0) |
      (s.alphaLock && tool !== "move" ? FLAG.alphaLock : 0) |
      // The right button shades darker.
      (tool === "shade" && secondary ? FLAG.darken : 0) |
      (tool === "gradient" && s.gradientDither ? FLAG.dither : 0);
    const ink = tool === "eraser" ? pack(0, 0, 0, 255) : color;
    // A gradient runs from the button's colour to the other one.
    const ink2 = secondary ? s.primary : s.secondary;
    const freehand = tool === "pencil" || tool === "eraser" || tool === "dither" || tool === "shade";
    // Shift+click with a brush: a straight line from where the last stroke ended.
    const from = freehand && e.shiftKey && lastPoint.current ? lastPoint.current : null;
    const started = editor.act((doc) => {
      doc.strokeBegin(TOOL_CODE[tool], ink, s.size, flags, from ? from[0] : x, from ? from[1] : y, ink2);
      if (from) doc.strokeMove(x, y);
    });
    if (started) {
      const shape: Shape | null = tool === "line" || tool === "gradient" ? "line" : tool === "rect" || tool === "ellipse" ? "box" : tool === "move" ? "axis" : null;
      drag.current = { kind: "stroke", sx: x, sy: y, shape, freehand, lx: x, ly: y };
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
    if (!d) {
      const h = handleAt(e);
      e.currentTarget.style.cursor = !h ? "" : h[0] === 1 ? "ns-resize" : h[1] === 1 ? "ew-resize" : h[0] === h[1] ? "nwse-resize" : "nesw-resize";
    }
    if (d?.kind === "scale") {
      // The dragged edges follow the pointer; the opposite ones stay put.
      const rect = e.currentTarget.getBoundingClientRect();
      const edge = (client: number, origin: number) => Math.round((client - origin) / renderer.zoom);
      const [gx, gy] = [edge(e.clientX - rect.left, renderer.ox), edge(e.clientY - rect.top, renderer.oy)];
      let [x0, y0, x1, y1] = [d.box[0], d.box[1], d.box[0] + d.box[2], d.box[1] + d.box[3]];
      if (d.hx === 0) x0 = Math.min(gx, x1 - 1);
      if (d.hx === 2) x1 = Math.max(gx, x0 + 1);
      if (d.hy === 0) y0 = Math.min(gy, y1 - 1);
      if (d.hy === 2) y1 = Math.max(gy, y0 + 1);
      // Shift keeps the proportions: by the side that grew more, from the opposite corner or edge.
      if (e.shiftKey) {
        const [bw, bh] = [d.box[2], d.box[3]];
        const k = d.hx === 1 ? (y1 - y0) / bh : d.hy === 1 ? (x1 - x0) / bw : Math.max((x1 - x0) / bw, (y1 - y0) / bh);
        const [w, h] = [Math.max(1, Math.round(bw * k)), Math.max(1, Math.round(bh * k))];
        if (d.hx === 0) x0 = x1 - w;
        else if (d.hx === 2) x1 = x0 + w;
        else [x0, x1] = [d.box[0] + Math.round((bw - w) / 2), d.box[0] + Math.round((bw - w) / 2) + w];
        if (d.hy === 0) y0 = y1 - h;
        else if (d.hy === 2) y1 = y0 + h;
        else [y0, y1] = [d.box[1] + Math.round((bh - h) / 2), d.box[1] + Math.round((bh - h) / 2) + h];
      }
      d.rect = [x0, y0, x1 - x0, y1 - y0];
      s.set({ selectPreview: `M${x0} ${y0}H${x1}V${y1}H${x0}Z` });
      return;
    }
    const inside = !!doc && x >= 0 && y >= 0 && x < doc.width && y < doc.height;
    const hover = s.hover;
    if (inside ? !hover || hover[0] !== x || hover[1] !== y : hover !== null) s.set({ hover: inside ? [x, y] : null });

    const brush = s.tool === "pencil" || s.tool === "eraser" || s.tool === "dither" || s.tool === "shade" || s.tool === "line" || s.tool === "rect" || s.tool === "ellipse";
    renderer.cursor = { x, y, size: brush && !e.altKey ? s.size : 1 };
    renderer.invalidate();

    if (d?.kind === "pick") pick(x, y, d.secondary);
    // Shift pressed after the drag began makes the box square (Shift at the start means "add").
    const [bx, by] = d?.kind === "select" && !d.lasso && e.shiftKey && !d.shiftAtStart ? constrain("box", d.sx, d.sy, x, y) : [x, y];
    if (d?.kind === "select" && (d.x !== bx || d.y !== by || d.lasso)) {
      if (d.lasso && d.x === x && d.y === y) return;
      d.x = d.lasso ? x : bx;
      d.y = d.lasso ? y : by;
      let preview: string;
      if (d.lasso) {
        d.points.push(x, y);
        // Through pixel centres, like the outline the engine will fill.
        preview = `M${d.points.map((v) => v + 0.5).join(" ")}Z`;
      } else {
        const [x0, x1] = [Math.min(d.sx, d.x), Math.max(d.sx, d.x) + 1];
        const [y0, y1] = [Math.min(d.sy, d.y), Math.max(d.sy, d.y) + 1];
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
        d.lx = px;
        d.ly = py;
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
      if (d.freehand) lastPoint.current = [d.lx, d.ly];
    }
    if (d?.kind === "scale") {
      usePixel.getState().set({ selectPreview: null });
      const [x, y, w, h] = d.rect;
      if (d.rect.some((v, i) => v !== d.box[i])) editor.act((doc) => doc.scaleTo(x, y, w, h));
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

  // Wheel and pinch zoom; a touchpad sends many small steps, so they add up first.
  const wheel = useRef(0);
  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const renderer = rendererRef.current!;
    if (e.shiftKey) {
      renderer.pan(-(e.deltaY || e.deltaX), 0);
      return;
    }
    const lines = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1;
    wheel.current += e.deltaY * lines;
    if (Math.abs(wheel.current) < 40) return;
    const rect = e.currentTarget.getBoundingClientRect();
    renderer.zoomStep(wheel.current < 0 ? 1 : -1, e.clientX - rect.left, e.clientY - rect.top);
    wheel.current = 0;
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
