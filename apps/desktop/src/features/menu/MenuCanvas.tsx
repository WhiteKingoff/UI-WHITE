import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ItemIcon, useHasIcon } from "@/features/assets/ItemIcon";
import { shortId } from "@/features/assets/mc";
import { stripGlyphs, useTitleArt } from "@/features/assets/pack";
import { cn } from "@/lib/utils";
import { McText } from "./mctext";
import { type Click, COLUMNS, isInvisibleItem, isPluginItem, type Item, itemsAt, type Menu, pluginItemId } from "./model";
import { clickOf } from "./simulate";

/** CSS pixels per GUI pixel. The vanilla container is 176 GUI pixels wide. */
const SCALE = 3;
const px = (n: number) => n * SCALE;

/** Stable hue per material, so the same item looks the same everywhere. */
function hue(text: string) {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h % 360;
}

/** Stack size the way the game draws it: white with a dark shadow, bottom right. */
function Amount({ amount }: { amount: number }) {
  if (amount <= 1) return null;
  return (
    <span className="absolute right-0 bottom-[-3px] font-mono text-[21px] leading-none font-bold text-white" style={{ textShadow: "3px 3px 0 #3f3f3f" }}>
      {amount}
    </span>
  );
}

/**
 * The game's icon when Minecraft's assets are loaded; otherwise a tile coloured
 * by material with its initials.
 */
function ItemTile({ item, play }: { item: Item; play?: boolean }) {
  const id = isPluginItem(item.material) ? pluginItemId(item.material) : shortId(item.material);
  const hasIcon = useHasIcon(id) && !isPluginItem(item.material);
  // An invisible button shows the background under it; the editor marks where it is.
  if (isInvisibleItem(item.material)) {
    return play ? null : <span className="absolute inset-0 border border-dashed border-sky-300/70 bg-sky-300/10" />;
  }
  if (hasIcon) {
    return (
      <span className="absolute inset-0">
        <ItemIcon material={id} size={px(16)} className="absolute inset-0" />
        {item.glow && <span className="absolute inset-0 bg-fuchsia-400/25 mix-blend-screen ring-2 ring-fuchsia-400/70 ring-inset" />}
        <Amount amount={item.amount} />
      </span>
    );
  }
  const initials = id.split("_").map((w) => w[0]).join("").slice(0, 3).toUpperCase();
  return (
    <span
      className={cn("absolute inset-0 grid place-items-center font-mono text-[13px] font-bold text-white", item.glow && "ring-2 ring-fuchsia-400/80 ring-inset")}
      style={{ background: `hsl(${hue(id)} 45% 38%)`, textShadow: "1px 1px 0 rgb(0 0 0 / 0.55)" }}
    >
      {initials}
      {item.amount > 1 && <span className="absolute right-0.5 bottom-0 text-[12px] leading-none">{item.amount}</span>}
    </span>
  );
}

export function MenuCanvas({
  menu,
  background,
  selected,
  shown,
  accent,
  onSelect,
  onCreate,
  onMove,
  onToggle,
  onBackgroundMove,
  play,
  zoom = 1,
}: {
  /** How much the canvas is scaled on screen, so a drag moves the background by the right amount. */
  zoom?: number;
  menu: Menu;
  /** Object URL of the background texture, if one is set and loaded. */
  background: string | null;
  selected: number | null;
  /** Id of the state being edited: it is drawn in its slots instead of the first one. */
  shown: string | null;
  /** Marks the selected slot in orange, as the source of the scenario beside it. */
  accent?: boolean;
  onSelect(slot: number | null): void;
  onCreate(slot: number): void;
  onMove(from: number, to: number): void;
  /** Shift+click: add or remove the slot for the selected item. */
  onToggle(slot: number): void;
  /** Alt+drag: the background's new offset, once the drag ends. */
  onBackgroundMove?(x: number, y: number): void;
  /** Playing instead of editing: slots take clicks the way the game does, nothing can be moved. */
  play?: { onClick(slot: number, click: Click): void; onHover(slot: number | null): void };
}) {
  const { t } = useTranslation();
  const [dragOver, setDragOver] = useState<number | null>(null);
  const [backgroundSize, setBackgroundSize] = useState<{ width: number; height: number } | null>(null);
  // Alt+drag in progress: where it started and how far the background has moved.
  const [drag, setDrag] = useState<{ x0: number; y0: number; dx: number; dy: number } | null>(null);
  const clampOffset = (n: number) => Math.min(256, Math.max(-256, n));
  const bgX = clampOffset(menu.backgroundX + (drag?.dx ?? 0));
  const bgY = clampOffset(menu.backgroundY + (drag?.dy ?? 0));
  const height = 114 + menu.rows * 18;
  // The menu's own background, where it reaches past the window.
  const bg = background && backgroundSize ? { x: menu.backgroundX, y: menu.backgroundY, ...backgroundSize } : null;
  const selectedItem = shown === null ? undefined : menu.items.find((i) => i.id === shown);
  // Characters from the server pack's font: usually the menu's own background.
  const art = useTitleArt(menu.title);
  const custom = !!background || !!art?.url;

  return (
    <div
      className="relative shrink-0 select-none"
      style={{
        width: px(176),
        height: px(height),
        // Pack backgrounds are often larger than the window: make room so nothing is cut off.
        marginTop: px(Math.max(0, -(6 + (art?.y ?? 0)), -(bg?.y ?? 0))),
        marginLeft: px(Math.max(0, -(8 + (art?.x ?? 0)), -(bg?.x ?? 0))),
        marginRight: px(Math.max(0, 8 + (art?.x ?? 0) + (art?.width ?? 0) - 176, bg ? bg.x + bg.width - 176 : 0)),
        marginBottom: px(Math.max(0, 6 + (art?.y ?? 0) + (art?.height ?? 0) - height, bg ? bg.y + bg.height - height : 0)),
      }}
      onPointerDown={(e) => e.target === e.currentTarget && onSelect(null)}
      // Alt+drag anywhere moves the background, slots included, without touching items.
      onPointerDownCapture={(e) => {
        if (!e.altKey || !background || !onBackgroundMove) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ x0: e.clientX, y0: e.clientY, dx: 0, dy: 0 });
      }}
      onPointerMove={(e) => drag && setDrag({ ...drag, dx: Math.round((e.clientX - drag.x0) / (SCALE * zoom)), dy: Math.round((e.clientY - drag.y0) / (SCALE * zoom)) })}
      onPointerUp={() => {
        if (!drag) return;
        if (drag.dx || drag.dy) onBackgroundMove?.(bgX, bgY);
        setDrag(null);
      }}
      onPointerCancel={() => setDrag(null)}
      onDragStartCapture={(e) => e.altKey && e.preventDefault()}
    >
      {custom ? (
        background && (
        <img
          src={background}
          alt=""
          draggable={false}
          className={cn("pixelated pointer-events-none absolute max-w-none origin-top-left", drag && "opacity-80 outline outline-1 outline-primary")}
          style={{ left: px(bgX), top: px(bgY), transform: `scale(${SCALE})` }}
          onLoad={(e) => setBackgroundSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
        />
        )
      ) : (
        <div className="pointer-events-none absolute inset-0 rounded-[9px] border-[3px] border-[#1b1b1b] bg-[#C6C6C6] shadow-[inset_3px_3px_0_#fff,inset_-3px_-3px_0_#555]" />
      )}

      {art?.url && (
        <img
          src={art.url}
          alt=""
          draggable={false}
          className="pixelated pointer-events-none absolute max-w-none"
          style={{ left: px(8 + art.x), top: px(6 + art.y), width: px(art.width), height: px(art.height) }}
        />
      )}
      <div
        className="pointer-events-none absolute truncate font-mono text-[15px] leading-none"
        style={{ left: px(8 + (art?.textX ?? 0)), top: px(6), maxWidth: px(168) }}
      >
        <McText text={stripGlyphs(menu.title)} fallback="#404040" />
      </div>

      {Array.from({ length: menu.rows * COLUMNS }, (_, slot) => {
        const states = itemsAt(menu, slot);
        const item: Item | undefined = selectedItem?.slots.includes(slot) ? selectedItem : states[0];
        const sameItem = !!item && item.id === selectedItem?.id;
        return (
          <button
            key={slot}
            type="button"
            draggable={!play && !!item}
            aria-label={`${slot}${item ? ` · ${shortId(item.material)}` : ""}`}
            title={play ? undefined : item ? `${shortId(item.material)} · ${slot}` : `${slot} · ${t("menu.slotEmptyHint")}`}
            className={cn(
              "group absolute outline-none",
              play && "cursor-default",
              !custom && "bg-[#8B8B8B] shadow-[inset_3px_3px_0_#373737,inset_-3px_-3px_0_#fff]",
              sameItem && "z-10 ring-2 ring-primary/70",
              slot === selected && (accent ? "z-20 ring-[3px] ring-orange-400" : "z-20 ring-[3px] ring-primary"),
              dragOver === slot && "z-20 ring-[3px] ring-white",
              !play && "hover:brightness-110 focus-visible:ring-[3px] focus-visible:ring-primary",
            )}
            style={{ left: px(7 + (slot % COLUMNS) * 18), top: px(17 + Math.floor(slot / COLUMNS) * 18), width: px(18), height: px(18) }}
            onClick={(e) => !play && (e.shiftKey && selectedItem ? onToggle(slot) : onSelect(slot))}
            onDoubleClick={() => !play && !item && onCreate(slot)}
            onMouseDown={(e) => {
              const click = play && clickOf(e.button, e.shiftKey);
              if (!click) return;
              e.preventDefault();
              play.onClick(slot, click);
            }}
            onContextMenu={(e) => play && e.preventDefault()}
            onMouseEnter={() => play?.onHover(slot)}
            onMouseLeave={() => play?.onHover(null)}
            onDragStart={(e) => {
              e.dataTransfer.setData("application/x-nx-slot", String(slot));
              e.dataTransfer.effectAllowed = "move";
              onSelect(slot);
            }}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes("application/x-nx-slot")) {
                e.preventDefault();
                setDragOver(slot);
              }
            }}
            onDragLeave={() => setDragOver((s) => (s === slot ? null : s))}
            onDrop={(e) => {
              // Only slot-to-slot moves end here; library drops go on to the editor.
              const raw = e.dataTransfer.getData("application/x-nx-slot");
              if (raw === "") return;
              e.preventDefault();
              e.stopPropagation();
              setDragOver(null);
              const from = Number(raw);
              if (Number.isInteger(from)) {
                onMove(from, slot);
                onSelect(slot);
              }
            }}
          >
            {item && (
              <span className="pointer-events-none absolute" style={{ inset: px(1) }}>
                <ItemTile item={item} play={!!play} />
              </span>
            )}
            {/* An empty slot says it can take an item: a "+" on hover, and on the selected one. */}
            {!play && !item && (
              <span
                className={cn(
                  "pointer-events-none absolute inset-0 grid place-items-center font-mono text-[28px] leading-none font-bold text-white opacity-0 group-hover:opacity-60",
                  slot === selected && "opacity-80",
                )}
                style={{ textShadow: "2px 2px 0 rgb(0 0 0 / 0.5)" }}
              >
                +
              </span>
            )}
            {/* The game's hover highlight: a white wash over the slot, item included. */}
            {play && <span className="pointer-events-none absolute bg-white/45 opacity-0 group-hover:opacity-100" style={{ inset: px(1) }} />}
            {!play && states.length > 1 && (
              <span className="pointer-events-none absolute top-0 left-0 z-10 bg-primary px-1 font-mono text-[10px] leading-[14px] text-primary-foreground">{states.length}</span>
            )}
          </button>
        );
      })}

      {/* The player's own inventory: shown for context, not editable. */}
      {!background &&
        Array.from({ length: 36 }, (_, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed grid
            key={i}
            className="pointer-events-none absolute bg-[#8B8B8B] opacity-60 shadow-[inset_3px_3px_0_#373737,inset_-3px_-3px_0_#fff]"
            style={{
              left: px(7 + (i % COLUMNS) * 18),
              top: px(menu.rows * 18 + 30 + Math.floor(i / COLUMNS) * 18 + (i >= 27 ? 4 : 0)),
              width: px(18),
              height: px(18),
            }}
          />
        ))}
    </div>
  );
}
