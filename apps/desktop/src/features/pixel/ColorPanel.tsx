import { ArrowLeftRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { alphaOf, type Color, hsvToRgb, pack, parseHex, rgbToHsv, toCss, toHex, unpack, withAlpha } from "./color";
import { IconButton, PanelTitle, Track } from "./controls";
import { usePixel } from "./store";

const HUE_RAMP = "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)";

/** A colour chip over a checkerboard, so transparency is visible. */
export function Swatch({ color, className }: { color: Color; className?: string }) {
  return (
    <span className={`checker block overflow-hidden ${className ?? ""}`}>
      <span className="block size-full" style={{ background: toCss(color) }} />
    </span>
  );
}

export function ColorPanel() {
  const { t } = useTranslation();
  const primary = usePixel((s) => s.primary);
  const secondary = usePixel((s) => s.secondary);
  const set = usePixel((s) => s.set);
  const swap = usePixel((s) => s.swapColors);

  // Hue and saturation live here: they are undefined for greys/black in RGB, and
  // re-deriving them from the colour would make the handles jump while dragging.
  const [hsv, setHsv] = useState(() => rgbToHsv(...(unpack(primary).slice(0, 3) as [number, number, number])));
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const square = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const [r, g, b] = unpack(primary);
    const [cr, cg, cb] = hsvToRgb(...hsv);
    if (r !== cr || g !== cg || b !== cb) setHsv(rgbToHsv(r, g, b));
    // Only react to outside changes of the colour (palette click, eyedropper, swap).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [primary]);

  const apply = (h: number, s: number, v: number) => {
    setHsv([h, s, v]);
    set({ primary: pack(...hsvToRgb(h, s, v), alphaOf(primary)) });
  };

  const dragSquare = (e: React.PointerEvent) => {
    const rect = square.current!.getBoundingClientRect();
    const s = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const v = 1 - Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    apply(hsv[0], s, v);
  };

  const commitHex = () => {
    const parsed = hexDraft === null ? null : parseHex(hexDraft);
    if (parsed !== null) set({ primary: parsed });
    setHexDraft(null);
  };

  const opaque = toCss(withAlpha(primary, 255));

  return (
    <section className="flex flex-col">
      <PanelTitle>{t("pixel.color")}</PanelTitle>
      <div className="flex flex-col gap-2.5 p-3">
        <div
          ref={square}
          role="presentation"
          className="relative h-32 cursor-crosshair touch-none rounded-md ring-1 ring-foreground/15"
          style={{
            background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv[0]} 100% 50%))`,
          }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            dragSquare(e);
          }}
          onPointerMove={(e) => e.buttons === 1 && dragSquare(e)}
        >
          <span
            className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.6)]"
            style={{ left: `${hsv[1] * 100}%`, top: `${(1 - hsv[2]) * 100}%` }}
          />
        </div>

        <Track
          label={t("pixel.hue")}
          value={Math.round(hsv[0])}
          max={359}
          background={HUE_RAMP}
          onChange={(h) => apply(h, hsv[1], hsv[2])}
        />
        <Track
          label={t("pixel.opacity")}
          className="checker"
          value={alphaOf(primary)}
          max={255}
          background={`linear-gradient(to right, transparent, ${opaque})`}
          onChange={(a) => set({ primary: withAlpha(primary, a) })}
        />

        <div className="flex items-center gap-2">
          <div className="relative size-9 shrink-0">
            <button
              type="button"
              title={t("pixel.secondary")}
              aria-label={t("pixel.secondary")}
              onClick={swap}
              className="absolute right-0 bottom-0 size-6 rounded-sm ring-1 ring-foreground/25 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Swatch color={secondary} className="size-full rounded-sm" />
            </button>
            <span title={t("pixel.primary")} className="absolute top-0 left-0 size-6 rounded-sm ring-2 ring-background">
              <Swatch color={primary} className="size-full rounded-sm ring-1 ring-foreground/25" />
            </span>
          </div>
          <IconButton title={`${t("pixel.swap")} (X)`} onClick={swap}>
            <ArrowLeftRight />
          </IconButton>
          <input
            aria-label="HEX"
            spellCheck={false}
            className="h-7 min-w-0 flex-1 rounded-md border bg-transparent px-2 font-mono text-xs uppercase outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value={hexDraft ?? toHex(primary)}
            onChange={(e) => setHexDraft(e.target.value)}
            onBlur={commitHex}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                setHexDraft(null);
                e.currentTarget.blur();
              }
            }}
          />
          <span className="w-9 text-right font-mono text-xs text-muted-foreground">
            {Math.round((alphaOf(primary) / 255) * 100)}%
          </span>
        </div>
      </div>
    </section>
  );
}
