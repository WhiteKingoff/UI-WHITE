import { useEffect, useRef } from "react";
import type { Editor } from "./editor";
import { usePixel } from "./store";

/**
 * Outline of a selection mask as an SVG path in document pixels: one segment
 * for every run of edges between a selected and an unselected pixel.
 */
export function maskOutline(mask: Uint8Array, width: number, height: number): string {
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < width && y < height ? mask[y * width + x] : 0);
  let d = "";
  for (let y = 0; y <= height; y++) {
    for (let x = 0; x < width; x++) {
      if (at(x, y - 1) === at(x, y)) continue;
      const start = x;
      while (x + 1 < width && at(x + 1, y - 1) !== at(x + 1, y)) x++;
      d += `M${start} ${y}H${x + 1}`;
    }
  }
  for (let x = 0; x <= width; x++) {
    for (let y = 0; y < height; y++) {
      if (at(x - 1, y) === at(x, y)) continue;
      const start = y;
      while (y + 1 < height && at(x - 1, y + 1) !== at(x, y + 1)) y++;
      d += `M${x} ${start}V${y + 1}`;
    }
  }
  return d;
}

/** Scale handles of the selection box: 0 = its near edge, 1 = the middle, 2 = the far edge. */
export const HANDLES: [number, number][] = [
  [0, 0],
  [1, 0],
  [2, 0],
  [0, 1],
  [2, 1],
  [0, 2],
  [1, 2],
  [2, 2],
];

/** Marching ants around the selection and the shape being dragged out. */
export function SelectionOverlay({ editor }: { editor: Editor }) {
  const outline = usePixel((s) => s.selection);
  const preview = usePixel((s) => s.selectPreview);
  const box = usePixel((s) => (s.tool === "move" ? s.selectionBox : null));
  const group = useRef<SVGGElement>(null);

  // The view pans and zooms without React knowing, so follow it frame by frame.
  useEffect(() => {
    let frame = 0;
    const follow = () => {
      const r = editor.renderer;
      if (r && group.current) {
        const next = `translate(${r.ox} ${r.oy}) scale(${r.zoom})`;
        // Compared with the element, not a cached value: the group is recreated with each selection.
        if (group.current.getAttribute("transform") !== next) group.current.setAttribute("transform", next);
      }
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [editor]);

  if (!outline && !preview) return null;
  const ants = (d: string, key: string) => (
    <g key={key} fill="none" strokeWidth={1} vectorEffect="non-scaling-stroke" shapeRendering="crispEdges">
      <path d={d} stroke="#000" vectorEffect="non-scaling-stroke" />
      <path d={d} stroke="#fff" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" className="marching-ants" />
    </g>
  );
  return (
    <svg className="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
      <g ref={group}>
        {outline && ants(outline, "selection")}
        {preview && ants(preview, "preview")}
        {box && !preview && (
          // Zero-length strokes with square caps: handles that stay the same size at any zoom.
          <g strokeLinecap="square" fill="none">
            {[9, 7].map((width) => (
              <path
                key={width}
                d={HANDLES.map(([hx, hy]) => `M${box[0] + (box[2] * hx) / 2} ${box[1] + (box[3] * hy) / 2}h0`).join("")}
                stroke={width === 9 ? "#000" : "#fff"}
                strokeWidth={width}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>
        )}
      </g>
    </svg>
  );
}
