import { useEffect, useRef, useState } from "react";
import { McText } from "@/features/menu/mctext";
import { fill as fillText, type TestPlayer } from "@/features/menu/simulate";
import { cn } from "@/lib/utils";
import { compassPicture, compassSteps, POINT_Y } from "./compass";
import { type Hud, type HudElement, isLonePlaceholder, type Side, type SpriteRef } from "./model";

export interface SpriteImage {
  url: string;
  width: number;
  height: number;
}

export const spriteKey = (r: SpriteRef) => `${r.kind}:${r.name}`;

/** The game's screen in GUI pixels: the window divided by the GUI scale, rounded up as the game does. */
export const guiSize = (screen: { w: number; h: number }, scale: number) => ({ w: Math.ceil(screen.w / scale), h: Math.ceil(screen.h / scale) });

/** Where an element's top-left corner lands, in GUI pixels. */
export const placeOf = (e: HudElement, gui: { w: number; h: number }) => ({ x: (e.anchorX / 100) * gui.w + e.x, y: (e.anchorY / 100) * gui.h + e.y });

/** How much of a bar shows, cut from the side it fills from. */
function clip(from: Side, shown: number) {
  const rest = `${((1 - shown) * 100).toFixed(2)}%`;
  switch (from) {
    case "left":
      return `inset(0 ${rest} 0 0)`;
    case "right":
      return `inset(0 0 0 ${rest})`;
    case "top":
      return `inset(0 0 ${rest} 0)`;
    case "bottom":
      return `inset(${rest} 0 0 0)`;
  }
}

/**
 * A made-up 8×8 face standing in for a skin: the real one is only known on the server.
 * The player's own face and a followed player's differ in hair, so both read apart.
 */
const FACE = ["HHHHHHHH", "HHHHHHHH", "HSSSSSSH", "SSSSSSSS", "SWESSEWS", "SSSNNSSS", "SSMMMMSS", "SSSSSSSS"];
const faces = new Map<string, string>();
function faceUrl(followed: boolean) {
  const key = followed ? "other" : "own";
  const known = faces.get(key);
  if (known) return known;
  const colors: Record<string, string> = {
    H: followed ? "#c9a64a" : "#3b2a1e",
    S: followed ? "#e0b48f" : "#c68e68",
    W: "#ffffff",
    E: followed ? "#2f6b3a" : "#3a4f9a",
    N: followed ? "#c49a7a" : "#a8735a",
    M: "#6b3b2f",
  };
  const canvas = document.createElement("canvas");
  canvas.width = 8;
  canvas.height = 8;
  const g = canvas.getContext("2d");
  if (!g) return "";
  FACE.forEach((row, y) => {
    [...row].forEach((c, x) => {
      g.fillStyle = colors[c];
      g.fillRect(x, y, 1, 1);
    });
  });
  const url = canvas.toDataURL();
  faces.set(key, url);
  return url;
}

/** The vanilla hotbar, hearts, food and experience: stand-ins drawn in CSS, to see what a HUD must avoid. */
function VanillaHud({ gui, k }: { gui: { w: number; h: number }; k: number }) {
  const left = gui.w / 2 - 91;
  const px = (n: number) => n * k;
  return (
    <div className="pointer-events-none absolute inset-0">
      <div className="absolute border-black/80 bg-black/45" style={{ left: px(left), top: px(gui.h - 22), width: px(182), height: px(22), borderWidth: px(1) }}>
        {Array.from({ length: 9 }, (_, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed row
            key={i}
            className={cn("absolute border-white/25", i === 0 && "border-white/90")}
            style={{ left: px(1 + i * 20), top: px(1), width: px(18), height: px(18), borderWidth: px(1) }}
          />
        ))}
      </div>
      <div className="absolute bg-black/60" style={{ left: px(left), top: px(gui.h - 29), width: px(182), height: px(5) }}>
        <div className="h-full bg-lime-400/90" style={{ width: "40%" }} />
      </div>
      {Array.from({ length: 10 }, (_, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed row
          key={`h${i}`}
          className="absolute rounded-[1px] bg-red-600 shadow-[0_0_0_1px_rgba(0,0,0,0.7)]"
          style={{ left: px(left + i * 8 + 1), top: px(gui.h - 38), width: px(7), height: px(7) }}
        />
      ))}
      {Array.from({ length: 10 }, (_, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed row
          key={`f${i}`}
          className="absolute rounded-[1px] bg-amber-700 shadow-[0_0_0_1px_rgba(0,0,0,0.7)]"
          style={{ left: px(gui.w / 2 + 91 - (i + 1) * 8), top: px(gui.h - 38), width: px(7), height: px(7) }}
        />
      ))}
      {/* Crosshair. */}
      <span className="absolute bg-white/80" style={{ left: px(gui.w / 2 - 4.5), top: px(gui.h / 2 - 0.5), width: px(9), height: px(1) }} />
      <span className="absolute bg-white/80" style={{ left: px(gui.w / 2 - 0.5), top: px(gui.h / 2 - 4.5), width: px(1), height: px(9) }} />
    </div>
  );
}

export function HudCanvas({
  hud,
  sprites,
  screen,
  scale,
  world,
  vanilla,
  shown,
  player,
  selected,
  playing,
  onSelect,
  onMove,
}: {
  hud: Hud;
  sprites: Map<string, SpriteImage>;
  screen: { w: number; h: number };
  scale: number;
  world: string | null;
  vanilla: boolean;
  /** How full bars look, 0 to 1. */
  shown: number;
  player: TestPlayer;
  selected: string | null;
  /** A popup being played: it fades in, stays its time and goes. A new `run` restarts it. */
  playing: { seconds: number; run: number } | null;
  onSelect(id: string | null): void;
  /** The element's new offset, once a drag ends. */
  onMove(id: string, x: number, y: number): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 800, h: 450 });
  const [drag, setDrag] = useState<{ id: string; x0: number; y0: number; dx: number; dy: number } | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setRoom({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const gui = guiSize(screen, scale);
  // CSS pixels per GUI pixel: the whole screen fits the room.
  const k = Math.max(0.1, Math.min((room.w - 32) / gui.w, (room.h - 32) / gui.h));
  const px = (n: number) => n * k;
  const ordered = [...hud.elements].sort((a, b) => a.layer - b.layer);
  const chosen = hud.elements.find((e) => e.id === selected);

  const body = (e: HudElement) => {
    const s = e.scale;
    if (e.kind === "text") {
      const translate = e.align === "center" ? "-50%" : e.align === "right" ? "-100%" : "0";
      return (
        <span
          className="block whitespace-pre font-mono"
          style={{
            fontSize: px(8 * s),
            lineHeight: `${px(9 * s)}px`,
            transform: `translateX(${translate})`,
            textShadow: e.outline ? `0 0 ${px(1)}px #000, 0 0 ${px(1)}px #000` : `${px(1)}px ${px(1)}px 0 #3f3f3f`,
          }}
        >
          <McText text={fillText(e.text, player) || " "} fallback="#FFFFFF" />
        </span>
      );
    }
    if (e.kind === "compass") {
      // Hangs from its middle; the player faces north here.
      const steps = compassSteps(e.length, 180);
      const length = Math.max(2, Math.round(e.length));
      return (
        <span className="relative flex items-center" style={{ gap: px(Math.max(0, e.space)) }}>
          {steps.map((step, i) => {
            const size = px(16 * s * Math.max(0.05, 1 - step.t / length));
            return <img key={i} src={compassPicture(step.key)} alt="" draggable={false} className="pixelated block max-w-none" style={{ width: size, height: size }} />;
          })}
          <img
            src={compassPicture("point")}
            alt=""
            draggable={false}
            className="pixelated absolute left-1/2 max-w-none -translate-x-1/2"
            style={{ top: px(POINT_Y * s), width: px(16 * s), height: px(16 * s) }}
          />
        </span>
      );
    }
    if (e.kind === "head") {
      const size = px(8 * Math.min(16, Math.max(1, Math.round(s))));
      return <img src={faceUrl(isLonePlaceholder(e.skin))} alt="" draggable={false} className="pixelated block max-w-none" style={{ width: size, height: size }} />;
    }
    const img = e.sprite ? sprites.get(spriteKey(e.sprite)) : undefined;
    const bg = e.kind === "bar" && e.background ? sprites.get(spriteKey(e.background)) : undefined;
    if (!img) {
      return <span className="block border border-dashed border-white/70 bg-white/10" style={{ width: px(16 * s), height: px(16 * s) }} />;
    }
    const step = Math.max(1, e.segments);
    const part = Math.round(shown * step) / step;
    return (
      <span className="relative block" style={{ width: px(img.width * s), height: px(img.height * s) }}>
        {bg && <img src={bg.url} alt="" draggable={false} className="pixelated absolute top-0 left-0 max-w-none" style={{ width: px(bg.width * s), height: px(bg.height * s) }} />}
        <img
          src={img.url}
          alt=""
          draggable={false}
          className="pixelated absolute inset-0 size-full max-w-none"
          style={e.kind === "bar" ? { clipPath: clip(e.from, part) } : undefined}
        />
      </span>
    );
  };

  return (
    <div ref={box} className="grid min-h-0 flex-1 place-items-center overflow-hidden">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: clicking empty screen clears the selection */}
      <div
        className="relative overflow-hidden bg-black shadow-xl ring-1 ring-border"
        style={{ width: px(gui.w), height: px(gui.h) }}
        onPointerDown={(e) => e.target === e.currentTarget && onSelect(null)}
      >
        {world && <img src={world} alt="" draggable={false} className="pixelated pointer-events-none absolute inset-0 size-full object-cover" />}
        {vanilla && <VanillaHud gui={gui} k={k} />}

        {chosen && (
          // The point the selected element hangs from, and the way to it.
          <svg className="pointer-events-none absolute inset-0 size-full" aria-hidden>
            {(() => {
              const ax = px((chosen.anchorX / 100) * gui.w);
              const ay = px((chosen.anchorY / 100) * gui.h);
              const at = placeOf(chosen, gui);
              const dx = drag?.id === chosen.id ? drag.dx : 0;
              const dy = drag?.id === chosen.id ? drag.dy : 0;
              return (
                <>
                  <line x1={ax} y1={ay} x2={px(at.x + dx)} y2={px(at.y + dy)} stroke="#f97316" strokeDasharray="4 3" strokeWidth={1.5} />
                  <circle cx={ax} cy={ay} r={5} fill="#f97316" stroke="#000" strokeWidth={1} />
                </>
              );
            })()}
          </svg>
        )}

        {playing && (
          // How long the popup has left.
          <div key={`bar${playing.run}`} className="pointer-events-none absolute inset-x-0 top-0 z-[100] h-1 bg-white/10">
            <div className="h-full origin-left bg-orange-400" style={{ animation: `hud-popup-left ${playing.seconds}s linear forwards` }} />
          </div>
        )}
        {playing && (
          <style>{`@keyframes hud-popup-left{from{transform:scaleX(1)}to{transform:scaleX(0)}}@keyframes hud-popup{0%{opacity:0}6%{opacity:1}94%{opacity:1}100%{opacity:0}}`}</style>
        )}
        {ordered.map((e) => {
          const at = placeOf(e, gui);
          const moving = drag?.id === e.id;
          return (
            <div
              key={playing ? `${e.id}:${playing.run}` : e.id}
              role="button"
              tabIndex={0}
              aria-label={e.id}
              aria-pressed={e.id === selected}
              className={cn("absolute cursor-move outline-none", e.id === selected ? "ring-2 ring-orange-400 ring-offset-1 ring-offset-black/40" : "hover:ring-1 hover:ring-white/60")}
              style={{
                left: px(at.x + (moving ? drag.dx : 0)),
                top: px(at.y + (moving ? drag.dy : 0)),
                zIndex: 10 + e.layer,
                // A compass hangs from its middle.
                transform: e.kind === "compass" ? "translateX(-50%)" : undefined,
                animation: playing ? `hud-popup ${playing.seconds}s linear forwards` : undefined,
              }}
              onPointerDown={(ev) => {
                ev.stopPropagation();
                onSelect(e.id);
                ev.currentTarget.setPointerCapture(ev.pointerId);
                setDrag({ id: e.id, x0: ev.clientX, y0: ev.clientY, dx: 0, dy: 0 });
              }}
              onPointerMove={(ev) => {
                if (!moving) return;
                let dx = Math.round((ev.clientX - drag.x0) / k);
                let dy = Math.round((ev.clientY - drag.y0) / k);
                // Shift keeps the drag on one axis.
                if (ev.shiftKey) [dx, dy] = Math.abs(dx) >= Math.abs(dy) ? [dx, 0] : [0, dy];
                setDrag({ ...drag, dx, dy });
              }}
              onPointerUp={() => {
                if (moving && (drag.dx || drag.dy)) onMove(e.id, e.x + drag.dx, e.y + drag.dy);
                setDrag(null);
              }}
              onPointerCancel={() => setDrag(null)}
              onKeyDown={(ev) => {
                const step = ev.shiftKey ? 10 : 1;
                const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
                if (!move) return;
                ev.preventDefault();
                onMove(e.id, e.x + move[0], e.y + move[1]);
              }}
            >
              {body(e)}
            </div>
          );
        })}
        <span className="pointer-events-none absolute right-1 bottom-0.5 font-mono text-[10px] text-white/60">
          {screen.w}×{screen.h} · GUI {scale} · {gui.w}×{gui.h}
        </span>
      </div>
    </div>
  );
}
