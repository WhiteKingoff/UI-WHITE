import { Circle, Clipboard, Download, SquareDashedBottom, FlipHorizontal, FlipHorizontal2, FlipVertical, FlipVertical2, Grid3x3, Maximize2, MessageSquareText, Redo2, RotateCcw, RotateCw, Square, SquareDashed, Undo2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { formatHotkey } from "@/app/commands";
import { cn } from "@/lib/utils";
import { CanvasSizeDialog } from "./CanvasSizeDialog";
import { alphaOf, withAlpha } from "./color";
import { IconButton, Track } from "./controls";
import { useEditor } from "./editor";
import { TURN } from "./engine";
import { isSelectTool, TEXT_FONTS, usePixel } from "./store";
import { NumberField } from "@/components/NumberField";

/** A labelled on/off switch. */
function Switch({ checked, onChange, children }: { checked: boolean; onChange(checked: boolean): void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex h-7 shrink-0 items-center gap-2 rounded-md px-1 text-xs whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
      <span className={cn("relative h-4 w-7 rounded-full transition-colors", checked ? "bg-primary" : "bg-muted-foreground/30")}>
        <span className={cn("absolute top-0.5 size-3 rounded-full bg-white shadow-sm transition-[left]", checked ? "left-3.5" : "left-0.5")} />
      </span>
    </button>
  );
}

// Narrow windows drop the captions; the controls keep their tooltips.
const Label = ({ children }: { children: React.ReactNode }) => <span className="hidden shrink-0 text-xs text-muted-foreground xl:inline">{children}</span>;
const Divider = () => <span className="mx-1 h-5 w-px shrink-0 bg-border" />;

/** A number in a small box with its unit after it. */
function NumberBox({ label, value, unit, min = 1, max, onChange }: { label: string; value: number; unit: string; min?: number; max: number; onChange(value: number): void }) {
  return (
    <>
      <NumberField
        bare
        type="text"
        inputMode="numeric"
        aria-label={label}
        className="h-7 w-10 shrink-0 rounded-md border bg-card text-center font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
        value={value}
        min={min}
        max={max}
        onCommit={onChange}
      />
      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{unit}</span>
    </>
  );
}

/** A pair of buttons sharing one frame. */
const pairClass = "flex shrink-0 items-center gap-0.5 rounded-md border bg-card p-0.5 [&>button]:size-6";

export function OptionsBar({
  onExport,
  onCopyTitle,
  onSymbol,
}: {
  onExport(scale: number): void;
  /** Absent where a title makes no sense (icons). */
  onCopyTitle?(): void;
  /** Icons only: shows how to type the icon in chat. */
  onSymbol?(): void;
}) {
  const { t } = useTranslation();
  const editor = useEditor();
  const s = usePixel();
  const [sizeOpen, setSizeOpen] = useState(false);
  const freehand = s.tool === "pencil" || s.tool === "eraser";
  const paints = freehand || s.tool === "dither" || s.tool === "line" || s.tool === "rect" || s.tool === "ellipse" || s.tool === "gradient";
  const selecting = isSelectTool(s.tool);
  const box = s.tool === "rect" || s.tool === "ellipse";
  const brush = freehand || box || s.tool === "line" || s.tool === "dither" || s.tool === "shade";
  const opacity = Math.round((alphaOf(s.primary) / 255) * 100);

  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b px-2">
      {/* Tool options scroll when the window is narrow; export and title stay in reach. */}
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
      <IconButton title={`${t("pixel.undo")} (${formatHotkey("mod+z")})`} disabled={!s.doc?.canUndo} onClick={() => editor.act((d) => void d.undo())}>
        <Undo2 />
      </IconButton>
      <IconButton title={`${t("pixel.redo")} (${formatHotkey("mod+shift+z")})`} disabled={!s.doc?.canRedo} onClick={() => editor.act((d) => void d.redo())}>
        <Redo2 />
      </IconButton>
      <Divider />

      {brush && (
        <>
          <Label>{t("pixel.size")}</Label>
          <Track label={t("pixel.size")} className="w-12 shrink-0" value={s.size} min={1} max={32} onChange={s.setSize} />
          <NumberBox label={t("pixel.size")} value={s.size} unit="px" max={64} onChange={(v) => s.setSize(v)} />
          <div className={pairClass}>
            <IconButton title={t("pixel.brushSquare")} active={!s.round} onClick={() => s.set({ round: false })}>
              <Square className="fill-current" />
            </IconButton>
            <IconButton title={t("pixel.brushRound")} active={s.round} onClick={() => s.set({ round: true })}>
              <Circle className="fill-current" />
            </IconButton>
          </div>
          <Divider />
        </>
      )}

      {s.tool === "move" && (
        <>
          <Label>{t("pixel.transform")}</Label>
          <div className={pairClass}>
            <IconButton title={t("pixel.flipX")} onClick={() => editor.act((d) => d.turn(TURN.flipX))}>
              <FlipHorizontal />
            </IconButton>
            <IconButton title={t("pixel.flipY")} onClick={() => editor.act((d) => d.turn(TURN.flipY))}>
              <FlipVertical />
            </IconButton>
            <IconButton title={t("pixel.turnLeft")} onClick={() => editor.act((d) => d.turn(TURN.left))}>
              <RotateCcw />
            </IconButton>
            <IconButton title={t("pixel.turnRight")} onClick={() => editor.act((d) => d.turn(TURN.right))}>
              <RotateCw />
            </IconButton>
          </div>
          <button
            type="button"
            title={t("pixel.outlineHint")}
            onClick={() => editor.act((d) => d.outline(s.primary, s.outlineCorners))}
            className="flex h-7 shrink-0 items-center gap-1.5 rounded-md border bg-card px-2 text-xs whitespace-nowrap outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          >
            <SquareDashedBottom className="size-3.5" />
            {t("pixel.outline")}
          </button>
          <Switch checked={s.outlineCorners} onChange={(outlineCorners) => s.set({ outlineCorners })}>
            {t("pixel.outlineCorners")}
          </Switch>
          <Divider />
        </>
      )}
      {s.tool === "text" && (
        <>
          <Label>{t("pixel.font")}</Label>
          <select
            aria-label={t("pixel.font")}
            value={s.textFont}
            onChange={(e) => s.set({ textFont: e.target.value as (typeof TEXT_FONTS)[number] })}
            className="h-7 shrink-0 rounded-md border bg-card px-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {TEXT_FONTS.map((font) => (
              <option key={font} value={font}>
                {t(`pixel.fonts.${font}`)}
              </option>
            ))}
          </select>
          <NumberBox label={t("pixel.size")} value={s.textSize} unit="px" min={4} max={128} onChange={(v) => s.set({ textSize: v })} />
          <Divider />
        </>
      )}

      <Label>{t("pixel.alpha")}</Label>
      <Track label={t("pixel.opacity")} className="w-12 shrink-0" value={alphaOf(s.primary)} max={255} onChange={(a) => s.set({ primary: withAlpha(s.primary, a) })} />
      <NumberBox
        label={t("pixel.opacity")}
        value={opacity}
        unit="%"
        min={0}
        max={100}
        onChange={(v) => s.set({ primary: withAlpha(s.primary, Math.round((v / 100) * 255)) })}
      />
      <Divider />

      <Label>{t("pixel.mirror")}</Label>
      <div className={pairClass}>
        <IconButton title={t("pixel.mirrorX")} active={s.mirrorX} onClick={() => s.set({ mirrorX: !s.mirrorX })}>
          <FlipHorizontal2 />
        </IconButton>
        <IconButton title={t("pixel.mirrorY")} active={s.mirrorY} onClick={() => s.set({ mirrorY: !s.mirrorY })}>
          <FlipVertical2 />
        </IconButton>
      </div>
      <IconButton title={t("pixel.grid")} active={s.grid} onClick={() => s.set({ grid: !s.grid })}>
        <Grid3x3 />
      </IconButton>

      {(paints || selecting || s.tool === "fill" || s.tool === "shade") && <Divider />}
      {paints && (
        <Switch checked={s.alphaLock} onChange={(alphaLock) => s.set({ alphaLock })}>
          {t("pixel.alphaLock")}
        </Switch>
      )}
      {s.tool === "gradient" && (
        <Switch checked={s.gradientDither} onChange={(gradientDither) => s.set({ gradientDither })}>
          {t("pixel.gradientDither")}
        </Switch>
      )}
      {(s.tool === "shade" || s.tool === "gradient") && (
        <span className="hidden shrink-0 text-[11px] whitespace-nowrap text-muted-foreground/80 2xl:inline">{t(`pixel.${s.tool}Hint`)}</span>
      )}
      {freehand && (
        <Switch checked={s.pixelPerfect} onChange={(pixelPerfect) => s.set({ pixelPerfect })}>
          {t("pixel.pixelPerfect")}
        </Switch>
      )}
      {box && (
        <Switch checked={s.filled} onChange={(filled) => s.set({ filled })}>
          {t("pixel.filled")}
        </Switch>
      )}
      {(s.tool === "fill" || s.tool === "wand") && (
        <Switch checked={s.contiguous} onChange={(contiguous) => s.set({ contiguous })}>
          {t("pixel.contiguous")}
        </Switch>
      )}
      {s.selection && (
        <button
          type="button"
          title={`${t("pixel.deselect")} (${formatHotkey("mod+d")})`}
          onClick={() => editor.act((d) => d.selectNone())}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-md border bg-card px-2 text-xs whitespace-nowrap outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          <SquareDashed className="size-3.5" />
          {t("pixel.deselect")}
        </button>
      )}
      {/* Long hints only where there is room; the tool's tooltip says the same. */}
      {selecting && <span className="hidden shrink-0 text-[11px] whitespace-nowrap text-muted-foreground/80 2xl:inline">{t("pixel.selectHint")}</span>}

      </div>

      <div className="flex shrink-0 items-center rounded-md border bg-card px-1">
        <Download className="mx-1 size-3.5 text-muted-foreground" />
        {[1, 2, 4, 8].map((scale) => (
          <button
            key={scale}
            type="button"
            title={t("pixel.exportPng", { scale })}
            onClick={() => onExport(scale)}
            className="h-7 rounded px-1 font-mono text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {scale}×
          </button>
        ))}
      </div>
      <button
        type="button"
        title={t("pixel.resize.hint")}
        aria-label={t("pixel.resize.button")}
        onClick={() => setSizeOpen(true)}
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-md border bg-card px-2.5 text-xs font-medium whitespace-nowrap outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Maximize2 className="size-3.5" />
        <span className="hidden 2xl:inline">{t("pixel.resize.button")}</span>
      </button>
      <CanvasSizeDialog open={sizeOpen} onOpenChange={setSizeOpen} />
      {onSymbol && (
        <button
          type="button"
          title={t("pixel.symbol.buttonHint")}
          aria-label={t("pixel.symbol.button")}
          onClick={onSymbol}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-md border bg-card px-2.5 text-xs font-medium whitespace-nowrap outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          <MessageSquareText className="size-3.5" />
          <span className="hidden 2xl:inline">{t("pixel.symbol.button")}</span>
        </button>
      )}
      {onCopyTitle && (
        <button
          type="button"
          title={t("pixel.copyTitleHint")}
          aria-label={t("pixel.copyTitle")}
          onClick={onCopyTitle}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-md border bg-card px-2.5 text-xs font-medium whitespace-nowrap outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Clipboard className="size-3.5" />
          <span className="hidden 2xl:inline">{t("pixel.copyTitle")}</span>
        </button>
      )}
    </div>
  );
}
