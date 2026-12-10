import { create } from "zustand";
import { persist } from "zustand/middleware";
import { type Color, pack } from "./color";
import type { DocState } from "./engine";
import type { Palette } from "./palettes";

export const TOOLS = ["move", "select", "lasso", "wand", "pencil", "eraser", "fill", "dither", "shade", "gradient", "line", "rect", "ellipse", "text", "picker"] as const;
export const TEXT_FONTS = ["sans-serif", "serif", "monospace"] as const;
/** Tools that change the selection instead of the pixels. */
export const isSelectTool = (tool: ToolId): tool is "select" | "lasso" | "wand" => tool === "select" || tool === "lasso" || tool === "wand";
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
  select: "M",
  lasso: "Q",
  wand: "W",
  dither: "D",
  shade: "S",
  gradient: "J",
  text: "T",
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
  /** Paint only over what is drawn, keeping its transparency. */
  alphaLock: boolean;
  /** Gradients as a two-colour ordered dither instead of a blend. */
  gradientDither: boolean;
  /** Outlines also fill the diagonal gaps. */
  outlineCorners: boolean;
  grid: boolean;
  paletteId: string;

  // Live editor state
  doc: DocState | null;
  /** Cursor position in document pixels, or null when outside the canvas. */
  hover: [number, number] | null;
  zoom: number;
  /** Outline of the selection as an SVG path in document pixels, or null. */
  selection: string | null;
  /** Outline of the selection shape being dragged out. */
  selectPreview: string | null;
  /** Bounds of the selection: x, y, width, height. */
  selectionBox: [number, number, number, number] | null;
  /** Where the text being typed will go (its top-left pixel). */
  textAt: [number, number] | null;
  textFont: (typeof TEXT_FONTS)[number];
  /** Font size in pixels. */
  textSize: number;
  /** True while the open sprite has changes that are not on disk yet. */
  unsaved: boolean;
  /** Show the previous frame faintly over the canvas. */
  onion: boolean;
  /** The animation is playing (Enter, as in Aseprite). Not saved. */
  playing: boolean;
  /** Tab hides the side panels so the canvas gets the whole window. Not saved. */
  panelsHidden: boolean;
  /** The keyboard shortcuts sheet (F1 or ?). */
  keysOpen: boolean;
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
      alphaLock: false,
      gradientDither: true,
      outlineCorners: false,
      grid: true,
      paletteId: "mc-gui",

      doc: null,
      hover: null,
      zoom: 1,
      selection: null,
      selectPreview: null,
      selectionBox: null,
      textAt: null,
      textFont: "sans-serif",
      textSize: 12,
      unsaved: false,
      onion: false,
      playing: false,
      panelsHidden: false,
      keysOpen: false,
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
        alphaLock: s.alphaLock,
        gradientDither: s.gradientDither,
        outlineCorners: s.outlineCorners,
        grid: s.grid,
        paletteId: s.paletteId,
        textFont: s.textFont,
        textSize: s.textSize,
        onion: s.onion,
      }),
    },
  ),
);
