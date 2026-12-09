import { create } from "zustand";
import { persist } from "zustand/middleware";
import { type Color, pack } from "./color";
import type { DocState } from "./engine";
import type { Palette } from "./palettes";

export const TOOLS = ["pencil", "eraser", "fill", "line", "rect", "ellipse", "picker", "move"] as const;
export type ToolId = (typeof TOOLS)[number];

/** Layout-independent key codes, Aseprite-compatible. */
export const TOOL_KEYS: Record<ToolId, string> = {
  pencil: "B",
  eraser: "E",
  fill: "G",
  line: "L",
  rect: "U",
  ellipse: "O",
  picker: "I",
  move: "V",
};

interface PixelState {
  // Tool settings (persisted)
  tool: ToolId;
  primary: Color;
  secondary: Color;
  size: number;
  round: boolean;
  filled: boolean;
  contiguous: boolean;
  pixelPerfect: boolean;
  mirrorX: boolean;
  mirrorY: boolean;
  grid: boolean;
  paletteId: string;

  // Live editor state
  doc: DocState | null;
  /** Cursor position in document pixels, or null when outside the canvas. */
  hover: [number, number] | null;
  zoom: number;
  /** True while the open sprite has changes that are not on disk yet. */
  unsaved: boolean;
  projectPalettes: Palette[];

  set(patch: Partial<PixelState>): void;
  setSize(size: number): void;
  swapColors(): void;
}

export const usePixel = create<PixelState>()(
  persist(
    (set) => ({
      tool: "pencil",
      primary: pack(0, 0, 0),
      secondary: pack(255, 255, 255),
      size: 1,
      round: false,
      filled: false,
      contiguous: true,
      pixelPerfect: true,
      mirrorX: false,
      mirrorY: false,
      grid: true,
      paletteId: "mc-gui",

      doc: null,
      hover: null,
      zoom: 1,
      unsaved: false,
      projectPalettes: [],

      set: (patch) => set(patch),
      setSize: (size) => set({ size: Math.max(1, Math.min(64, Math.round(size))) }),
      swapColors: () => set((s) => ({ primary: s.secondary, secondary: s.primary })),
    }),
    {
      name: "ui-white.pixel",
      partialize: (s) => ({
        tool: s.tool,
        primary: s.primary,
        secondary: s.secondary,
        size: s.size,
        round: s.round,
        filled: s.filled,
        contiguous: s.contiguous,
        pixelPerfect: s.pixelPerfect,
        mirrorX: s.mirrorX,
        mirrorY: s.mirrorY,
        grid: s.grid,
        paletteId: s.paletteId,
      }),
    },
  ),
);
