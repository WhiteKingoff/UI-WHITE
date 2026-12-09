import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ItemIcon } from "@/features/assets/ItemIcon";
import { McText } from "@/features/menu/mctext";
import { cn } from "@/lib/utils";
import { type Action, type Click, fillSample, type Hologram, type Line, type Part, toLegacy } from "./model";

/** The game's view at GUI scale 3 of a 1280×720 window, in GUI pixels. */
const SCREEN = { w: 427, h: 240 };
/** GUI pixels per block at the distance the preview shows the hologram from. */
const BLOCK = 36;
const PLAYER = "Steve";

interface LogLine {
  kind: "command" | "console" | "message" | "connect" | "sound" | "page" | "none";
  text: string;
}

export function HoloPreview({
  hologram,
  page,
  world,
  play,
  selected,
  onSelect,
  onPage,
}: {
  hologram: Hologram;
  page: number;
  world: string;
  play: boolean;
  selected: Part;
  onSelect(p: Part): void;
  onPage(n: number): void;
}) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 800, h: 450 });
  const [log, setLog] = useState<LogLine[]>([]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setRoom({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!play) setLog([]);
  }, [play]);

  const k = Math.max(0.5, Math.min((room.w - 24) / SCREEN.w, (room.h - 24) / SCREEN.h));
  const px = (n: number) => n * k;
  const shown = hologram.pages[Math.min(page, hologram.pages.length - 1)] ?? { lines: [], actions: [] };
  const fill = (text: string) => fillSample(toLegacy(text), hologram.preview, PLAYER);

  const click = (c: Click) => {
    const actions = shown.actions.filter((a) => a.click === c);
    if (actions.length === 0) {
      setLog((l) => [...l.slice(-30), { kind: "none", text: t(`holo.clicks.${c}`) }]);
      return;
    }
    const pages = hologram.pages.length;
    let next = page;
    const lines: LogLine[] = [];
    for (const a of actions as Action[]) {
      const value = fill(a.value.trim());
      if (a.kind === "nextPage") next = (next + 1) % pages;
      else if (a.kind === "prevPage") next = (next - 1 + pages) % pages;
      else if (a.kind === "page") {
        const n = Number(a.value) - 1;
        if (Number.isInteger(n) && n >= 0 && n < pages) next = n;
      } else if (a.kind === "command") lines.push({ kind: "command", text: `/${value.replace(/^\//, "")}` });
      else lines.push({ kind: a.kind, text: value });
    }
    if (next !== page) {
      lines.push({ kind: "page", text: String(next + 1) });
      onPage(next);
    }
    setLog((l) => [...l.slice(-30), ...lines]);
  };

  const content = (line: Line) => {
    switch (line.kind) {
      case "text": {
        const text = fill(line.text);
        if (!text.trim()) return null;
        return (
          <span className="whitespace-pre bg-black/25" style={{ fontSize: px(8), lineHeight: `${px(9)}px`, padding: `0 ${px(1)}px` }}>
            <McText text={text} fallback="#FFFFFF" />
          </span>
        );
      }
      case "icon":
        return <ItemIcon material={line.material} size={px(16)} />;
      case "head":
        return <ItemIcon material="minecraft:player_head" size={px(24)} />;
      case "smallHead":
        return <ItemIcon material="minecraft:player_head" size={px(14)} />;
      case "entity":
        return (
          <span className="flex flex-col items-center" style={{ gap: px(1) }}>
            <ItemIcon material={`${line.material.trim().toLowerCase()}_spawn_egg`} size={px(20)} />
            <span className="bg-black/40 text-white/80" style={{ fontSize: px(6), padding: `0 ${px(1)}px` }}>
              {line.material.replace(/^minecraft:/, "")}
            </span>
          </span>
        );
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={box} className="grid min-h-0 flex-1 place-items-center overflow-hidden p-3">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: clicking empty space selects the hologram itself */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: the lines list is the keyboard route */}
        <div
          className="relative overflow-hidden text-white shadow-xl ring-1 ring-border"
          style={{ width: px(SCREEN.w), height: px(SCREEN.h) }}
          onClick={() => !play && onSelect(null)}
        >
          <img src={world} alt="" draggable={false} className="pixelated pointer-events-none absolute inset-0 size-full object-cover" />
          <div className="absolute inset-0 grid place-items-center overflow-y-auto">
            {/* biome-ignore lint/a11y/noStaticElementInteractions: holograms are clicked in the game */}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: as in the game, clicks only */}
            <div
              className={cn("flex flex-col items-center", hologram.downOrigin && "flex-col-reverse", play && "cursor-pointer")}
              style={{ padding: px(8) }}
              onClick={(e) => {
                if (!play) return;
                e.stopPropagation();
                click(e.shiftKey ? "shiftLeft" : "left");
              }}
              onContextMenu={(e) => {
                if (!play) return;
                e.preventDefault();
                click(e.shiftKey ? "shiftRight" : "right");
              }}
            >
              {shown.lines.map((line, index) => {
                const on = !play && selected?.line === index;
                return (
                  // biome-ignore lint/a11y/noStaticElementInteractions: the lines list is the keyboard route
                  // biome-ignore lint/a11y/useKeyWithClickEvents: as above
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
                    key={index}
                    className={cn("flex items-end justify-center", !play && "cursor-pointer hover:outline hover:outline-1 hover:outline-white/40", on && "outline outline-2 outline-orange-400")}
                    style={{ height: px(Math.max(0, line.height) * BLOCK), minWidth: px(24) }}
                    onClick={(e) => {
                      if (play) return;
                      e.stopPropagation();
                      onSelect({ line: index });
                    }}
                  >
                    {content(line)}
                  </div>
                );
              })}
            </div>
          </div>
          {hologram.pages.length > 1 && (
            <span className="absolute right-1 bottom-1 rounded bg-black/50 px-1 font-mono" style={{ fontSize: px(6) }}>
              {page + 1}/{hologram.pages.length}
            </span>
          )}
        </div>
      </div>
      {play && (
        <div className="h-28 shrink-0 overflow-y-auto border-t bg-card/60 px-3 py-2 font-mono text-xs">
          {log.length === 0 ? (
            <p className="text-muted-foreground">{t("holo.play.hint")}</p>
          ) : (
            log.map((line, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: log lines are positional
              <p key={i} className={cn(line.kind === "command" || line.kind === "console" ? "text-emerald-500" : "text-muted-foreground")}>
                {t(`holo.play.log.${line.kind}`, { text: line.text })}
              </p>
            ))
          )}
        </div>
      )}
    </div>
  );
}
