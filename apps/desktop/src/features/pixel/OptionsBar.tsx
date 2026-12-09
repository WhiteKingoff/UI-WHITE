import {
  Circle,
  Download,
  FlipHorizontal2,
  FlipVertical2,
  Grid3x3,
  Redo2,
  Scan,
  Square,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatHotkey } from "@/app/commands";
import { cn } from "@/lib/utils";
import { IconButton, Track } from "./controls";
import { useEditor } from "./editor";
import { usePixel } from "./store";

function Toggle({ active, onClick, children }: { active: boolean; onClick(): void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "h-7 rounded-md px-2 text-xs font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
        active ? "bg-primary/20 text-foreground ring-1 ring-primary/60" : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

const Divider = () => <span className="mx-1 h-5 w-px shrink-0 bg-border" />;

export function OptionsBar({ onExport }: { onExport(scale: number): void }) {
  const { t } = useTranslation();
  const editor = useEditor();
  const s = usePixel();
  const brush = s.tool === "pencil" || s.tool === "eraser" || s.tool === "line" || s.tool === "rect" || s.tool === "ellipse";
  const freehand = s.tool === "pencil" || s.tool === "eraser";
  const box = s.tool === "rect" || s.tool === "ellipse";
  const view = () => editor.renderer;

  return (
    <div className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b px-2">
      <IconButton
        title={`${t("pixel.undo")} (${formatHotkey("mod+z")})`}
        disabled={!s.doc?.canUndo}
        onClick={() => editor.act((d) => void d.undo())}
      >
        <Undo2 />
      </IconButton>
      <IconButton
        title={`${t("pixel.redo")} (${formatHotkey("mod+shift+z")})`}
        disabled={!s.doc?.canRedo}
        onClick={() => editor.act((d) => void d.redo())}
      >
        <Redo2 />
      </IconButton>
      <Divider />

      {brush && (
        <>
          <span className="text-xs text-muted-foreground">{t("pixel.size")}</span>
          <Track label={t("pixel.size")} className="w-24" value={s.size} min={1} max={32} onChange={s.setSize} />
          <input
            aria-label={t("pixel.size")}
            className="h-7 w-10 rounded-md border bg-transparent text-center font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value={s.size}
            inputMode="numeric"
            onChange={(e) => s.setSize(Number(e.target.value.replace(/\D/g, "")) || 1)}
          />
          <IconButton title={t("pixel.brushSquare")} active={!s.round} onClick={() => s.set({ round: false })}>
            <Square />
          </IconButton>
          <IconButton title={t("pixel.brushRound")} active={s.round} onClick={() => s.set({ round: true })}>
            <Circle />
          </IconButton>
          <Divider />
        </>
      )}
      {freehand && (
        <Toggle active={s.pixelPerfect} onClick={() => s.set({ pixelPerfect: !s.pixelPerfect })}>
          {t("pixel.pixelPerfect")}
        </Toggle>
      )}
      {box && (
        <Toggle active={s.filled} onClick={() => s.set({ filled: !s.filled })}>
          {t("pixel.filled")}
        </Toggle>
      )}
      {s.tool === "fill" && (
        <Toggle active={s.contiguous} onClick={() => s.set({ contiguous: !s.contiguous })}>
          {t("pixel.contiguous")}
        </Toggle>
      )}
      {(freehand || box || s.tool === "fill") && <Divider />}

      <IconButton title={t("pixel.mirrorX")} active={s.mirrorX} onClick={() => s.set({ mirrorX: !s.mirrorX })}>
        <FlipHorizontal2 />
      </IconButton>
      <IconButton title={t("pixel.mirrorY")} active={s.mirrorY} onClick={() => s.set({ mirrorY: !s.mirrorY })}>
        <FlipVertical2 />
      </IconButton>
      <IconButton title={t("pixel.grid")} active={s.grid} onClick={() => s.set({ grid: !s.grid })}>
        <Grid3x3 />
      </IconButton>

      <div className="flex-1" />

      <IconButton title={t("pixel.zoomOut")} onClick={() => view()?.zoomStep(-1)}>
        <ZoomOut />
      </IconButton>
      <span className="w-12 text-center font-mono text-xs text-muted-foreground">{Math.round(s.zoom * 100)}%</span>
      <IconButton title={t("pixel.zoomIn")} onClick={() => view()?.zoomStep(1)}>
        <ZoomIn />
      </IconButton>
      <IconButton title={`${t("pixel.fit")} (${formatHotkey("mod+0")})`} onClick={() => view()?.fit()}>
        <Scan />
      </IconButton>
      <Divider />
      <span className="text-xs text-muted-foreground">PNG</span>
      {[1, 2, 4, 8].map((scale) => (
        <button
          key={scale}
          type="button"
          title={t("pixel.exportPng", { scale })}
          onClick={() => onExport(scale)}
          className="flex h-7 items-center gap-1 rounded-md px-1.5 font-mono text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {scale === 1 && <Download className="size-3.5" />}
          {scale}×
        </button>
      ))}
    </div>
  );
}
