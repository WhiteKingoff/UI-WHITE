import { useState } from "react";
import { ItemIcon, useHasIcon } from "@/features/assets/ItemIcon";
import { shortId } from "@/features/assets/mc";
import { cn } from "@/lib/utils";
import { stripLegacy } from "./mctext";
import { COLUMNS, type Item, itemAt, type Menu } from "./model";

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
function ItemTile({ item }: { item: Item }) {
  const id = item.head ? "player_head" : shortId(item.material);
  const hasIcon = useHasIcon(id);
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
  onSelect,
  onCreate,
  onMove,
  onToggle,
}: {
  menu: Menu;
  /** Object URL of the background texture, if one is set and loaded. */
  background: string | null;
  selected: number | null;
  onSelect(slot: number | null): void;
  onCreate(slot: number): void;
  onMove(from: number, to: number): void;
  /** Shift+click: add or remove the slot for the selected item. */
  onToggle(slot: number): void;
}) {
  const [dragOver, setDragOver] = useState<number | null>(null);
  const height = 114 + menu.rows * 18;
  const selectedItem = selected === null ? undefined : itemAt(menu, selected);

  return (
    <div
      className="relative shrink-0 select-none"
      style={{ width: px(176), height: px(height) }}
      onPointerDown={(e) => e.target === e.currentTarget && onSelect(null)}
    >
      {background ? (
        <img src={background} alt="" draggable={false} className="pixelated pointer-events-none absolute top-0 left-0 max-w-none origin-top-left" style={{ transform: `scale(${SCALE})` }} />
      ) : (
        <div className="pointer-events-none absolute inset-0 rounded-[9px] border-[3px] border-[#1b1b1b] bg-[#C6C6C6] shadow-[inset_3px_3px_0_#fff,inset_-3px_-3px_0_#555]" />
      )}

      <div
        className="pointer-events-none absolute truncate font-mono text-[15px] leading-none text-[#404040]"
        style={{ left: px(8), top: px(6), width: px(160) }}
      >
        {stripLegacy(menu.title)}
      </div>

      {Array.from({ length: menu.rows * COLUMNS }, (_, slot) => {
        const item = itemAt(menu, slot);
        const sameItem = !!item && item.id === selectedItem?.id;
        return (
          <button
            key={slot}
            type="button"
            draggable={!!item}
            aria-label={`${slot}${item ? ` · ${shortId(item.material)}` : ""}`}
            title={item ? `${shortId(item.material)} · ${slot}` : String(slot)}
            className={cn(
              "absolute outline-none",
              !background && "bg-[#8B8B8B] shadow-[inset_3px_3px_0_#373737,inset_-3px_-3px_0_#fff]",
              sameItem && "z-10 ring-2 ring-primary/70",
              slot === selected && "z-20 ring-[3px] ring-primary",
              dragOver === slot && "z-20 ring-[3px] ring-white",
              "hover:brightness-110 focus-visible:ring-[3px] focus-visible:ring-primary",
            )}
            style={{ left: px(7 + (slot % COLUMNS) * 18), top: px(17 + Math.floor(slot / COLUMNS) * 18), width: px(18), height: px(18) }}
            onClick={(e) => (e.shiftKey && selectedItem ? onToggle(slot) : onSelect(slot))}
            onDoubleClick={() => !item && onCreate(slot)}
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
              e.preventDefault();
              setDragOver(null);
              const from = Number(e.dataTransfer.getData("application/x-nx-slot"));
              if (Number.isInteger(from)) {
                onMove(from, slot);
                onSelect(slot);
              }
            }}
          >
            {item && (
              <span className="pointer-events-none absolute" style={{ inset: px(1) }}>
                <ItemTile item={item} />
              </span>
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
