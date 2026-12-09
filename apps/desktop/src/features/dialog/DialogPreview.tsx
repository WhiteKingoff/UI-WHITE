import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ItemIcon } from "@/features/assets/ItemIcon";
import { McText } from "@/features/menu/mctext";
import { cn } from "@/lib/utils";
import type { Button, Dialog, Input, Part } from "./model";

/** The game's screen at 1280×720 and GUI scale 3, in GUI pixels. */
const SCREEN = { w: 427, h: 240 };
const HEADER = 33;
const FOOTER = 33;

export interface LogLine {
  kind: "command" | "suggest" | "url" | "copy" | "dialog" | "close" | "stay";
  text: string;
}

const same = (a: Part, b: Part) => JSON.stringify(a) === JSON.stringify(b);

/** Where an input starts. */
function initialValue(i: Input): string {
  if (i.kind === "toggle") return i.initial === "true" ? "true" : "false";
  if (i.kind === "choice") return (i.options.find((o) => o.initial) ?? i.options[0])?.id ?? "";
  if (i.kind === "range") {
    const n = Number(i.initial);
    return String(Number.isFinite(n) && i.initial.trim() !== "" ? Math.min(i.end, Math.max(i.start, n)) : (i.start + i.end) / 2);
  }
  return i.initial;
}

/** What an input sends: toggles send their on/off text. */
const sent = (i: Input, value: string) => (i.kind === "toggle" ? (value === "true" ? i.onTrue : i.onFalse) : value);

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, ""));

export function DialogPreview({
  dialog,
  all,
  world,
  play,
  selected,
  onSelect,
  onNavigate,
}: {
  dialog: Dialog;
  /** Every dialog of the project, for list buttons and links. */
  all: Map<string, Dialog>;
  world: string;
  play: boolean;
  selected: Part;
  onSelect(part: Part): void;
  onNavigate(id: string): void;
}) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 800, h: 450 });
  const [values, setValues] = useState<Record<string, string>>({});
  const [log, setLog] = useState<LogLine[]>([]);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setRoom({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // A fresh dialog starts with its inputs as authored.
  const inputsKey = JSON.stringify(dialog.inputs);
  useEffect(() => {
    setValues(Object.fromEntries(dialog.inputs.map((i) => [i.key, initialValue(i)])));
    setClosed(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialog.id, inputsKey]);
  useEffect(() => {
    if (!play) setClosed(false);
  }, [play]);

  const k = Math.max(0.5, Math.min((room.w - 24) / SCREEN.w, (room.h - 24) / SCREEN.h));
  const px = (n: number) => n * k;
  const text = { fontSize: px(8), lineHeight: `${px(9)}px` };

  const press = (b: Button) => {
    const fill = (s: string) =>
      s.replace(/\$\(([^)]*)\)/g, (_, key: string) => {
        const input = dialog.inputs.find((i) => i.key === key);
        return input ? sent(input, values[key] ?? "") : `$(${key})`;
      });
    const lines: LogLine[] = [];
    let leaves = true;
    switch (b.action) {
      case "command":
        lines.push({ kind: "command", text: `/${fill(b.value.trim().replace(/^\//, ""))}` });
        break;
      case "suggest":
        lines.push({ kind: "suggest", text: b.value });
        break;
      case "url":
        lines.push({ kind: "url", text: b.value });
        break;
      case "copy":
        lines.push({ kind: "copy", text: b.value });
        break;
      case "dialog":
        if (all.has(b.value)) {
          onNavigate(b.value);
          leaves = false;
        }
        lines.push({ kind: "dialog", text: b.value });
        break;
      default:
        break;
    }
    if (leaves) {
      const stays = dialog.afterAction === "none" && !dialog.pause;
      lines.push({ kind: stays ? "stay" : "close", text: dialog.afterAction === "waitForResponse" ? t("dialog.play.waiting") : "" });
      if (!stays) setClosed(true);
    }
    setLog((old) => [...old, ...lines].slice(-8));
  };

  /** A part that selects in edit mode and does its job in play mode. */
  const pick = (part: Part, children: React.ReactNode, key?: string) => (
    // biome-ignore lint/a11y/noStaticElementInteractions: edit-mode selection mirrors the inspector list
    // biome-ignore lint/a11y/useKeyWithClickEvents: the parts list is the keyboard route
    <div
      key={key}
      className={cn(!play && "cursor-pointer rounded-[2px]", !play && same(selected, part) ? "outline-2 outline-offset-2 outline-orange-400" : !play && "hover:outline-1 hover:outline-white/50")}
      onClick={(e) => {
        if (play) return;
        e.stopPropagation();
        onSelect(part);
      }}
    >
      {children}
    </div>
  );

  const mcButton = (b: Button, part: Part, key: string, onPress = () => press(b)) =>
    pick(
      part,
      <button
        type="button"
        title={b.tooltip ? b.tooltip.replace(/[&§][0-9a-fk-or]/gi, "") : undefined}
        tabIndex={play ? 0 : -1}
        onClick={() => play && onPress()}
        className="mc-button flex items-center justify-center truncate px-1"
        style={{ width: px(b.width), height: px(20), ...text, pointerEvents: play ? "auto" : "none" }}
      >
        <McText text={b.label || " "} fallback="#FFFFFF" />
      </button>,
      key,
    );

  const inputView = (i: Input, index: number) => {
    const value = values[i.key] ?? initialValue(i);
    const set = (v: string) => setValues((old) => ({ ...old, [i.key]: v }));
    const part: Part = { kind: "input", index };
    const label = <McText text={i.label || i.key} fallback="#FFFFFF" />;
    if (i.kind === "toggle") {
      return pick(
        part,
        <label className="flex items-center" style={{ gap: px(4), ...text, pointerEvents: play ? "auto" : "none" }}>
          <input type="checkbox" className="mc-check" checked={value === "true"} onChange={(e) => set(String(e.target.checked))} style={{ width: px(17), height: px(17) }} />
          <span className="mc-shadow">{label}</span>
        </label>,
      );
    }
    if (i.kind === "choice") {
      const options = i.options.length ? i.options : [{ id: "", display: "—", initial: true }];
      const at = Math.max(0, options.findIndex((o) => o.id === value));
      const shown = options[at];
      return pick(
        part,
        <button
          type="button"
          tabIndex={play ? 0 : -1}
          className="mc-button flex items-center justify-center truncate px-1"
          style={{ width: px(i.width), height: px(20), ...text, pointerEvents: play ? "auto" : "none" }}
          onClick={(e) => set(options[(at + (e.shiftKey ? options.length - 1 : 1)) % options.length].id)}
        >
          {i.labelVisible && (
            <>
              {label}
              <span className="whitespace-pre">: </span>
            </>
          )}
          <McText text={shown.display || shown.id} fallback="#FFFFFF" />
        </button>,
      );
    }
    if (i.kind === "range") {
      const n = Number(value);
      const span = i.end - i.start || 1;
      const ratio = Math.min(1, Math.max(0, (n - i.start) / span));
      return pick(
        part,
        <div className="mc-slider relative flex items-center justify-center" style={{ width: px(i.width), height: px(20), ...text }}>
          <span className="mc-handle absolute top-0 bottom-0" style={{ left: `calc(${ratio * 100}% - ${px(8) * ratio}px)`, width: px(8) }} />
          <span className="relative mc-shadow">
            {label}: {fmt(n)}
          </span>
          {play && (
            <input
              type="range"
              aria-label={i.label || i.key}
              className="absolute inset-0 cursor-pointer opacity-0"
              min={i.start}
              max={i.end}
              step={i.step > 0 ? i.step : "any"}
              value={n}
              onChange={(e) => set(e.target.value)}
            />
          )}
        </div>,
      );
    }
    return pick(
      part,
      <div className="flex flex-col" style={{ gap: px(2), ...text }}>
        {i.labelVisible && <span className="mc-shadow">{label}</span>}
        {i.lines > 1 ? (
          <textarea
            readOnly={!play}
            tabIndex={play ? 0 : -1}
            maxLength={i.maxLength}
            value={value}
            onChange={(e) => set(e.target.value)}
            className="mc-field resize-none font-mono outline-none"
            style={{ width: px(i.width), height: px(i.lines * 9 + 8), ...text, padding: px(3), pointerEvents: play ? "auto" : "none" }}
          />
        ) : (
          <input
            readOnly={!play}
            tabIndex={play ? 0 : -1}
            maxLength={i.maxLength}
            value={value}
            onChange={(e) => set(e.target.value)}
            className="mc-field font-mono outline-none"
            style={{ width: px(i.width), height: px(20), ...text, padding: `0 ${px(4)}px`, pointerEvents: play ? "auto" : "none" }}
          />
        )}
      </div>,
    );
  };

  // The buttons in the content area (multi-action, list) and in the footer.
  const listButtons: Button[] =
    dialog.kind === "list"
      ? dialog.dialogs.map((id) => {
          const target = all.get(id);
          return { label: target ? target.externalTitle || target.title : id, tooltip: "", width: dialog.buttons[0]?.width ?? 150, action: "dialog", value: id };
        })
      : [];
  const footer: { b: Button; part: Part }[] =
    dialog.kind === "notice"
      ? [{ b: dialog.buttons[0] ?? { label: t("dialog.ok"), tooltip: "", width: 150, action: "none", value: "" }, part: { kind: "button", index: 0 } }]
      : dialog.kind === "confirmation"
        ? [0, 1].map((index) => ({ b: dialog.buttons[index] ?? { label: index ? t("dialog.no") : t("dialog.yes"), tooltip: "", width: 150, action: "none", value: "" }, part: { kind: "button", index } as Part }))
        : dialog.exit
          ? [{ b: dialog.exit, part: { kind: "exit" } }]
          : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={box} className="grid min-h-0 flex-1 place-items-center overflow-hidden">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: clicking empty space selects the dialog itself */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: the parts list is the keyboard route */}
        <div
          className="mc-screen relative overflow-hidden text-white shadow-xl ring-1 ring-border"
          style={{ width: px(SCREEN.w), height: px(SCREEN.h) }}
          onClick={() => !play && onSelect(null)}
        >
          <img src={world} alt="" draggable={false} className="pixelated pointer-events-none absolute inset-0 size-full scale-105 object-cover blur-[3px]" />
          {closed ? (
            <div className="absolute inset-0 grid place-items-center bg-black/20">
              <button type="button" className="mc-button px-2" style={{ height: px(20), ...text }} onClick={() => setClosed(false)}>
                {t("dialog.play.reopen")}
              </button>
            </div>
          ) : (
            <div className="absolute inset-0 flex flex-col bg-black/50">
              <div className="flex shrink-0 items-center justify-center mc-shadow" style={{ height: px(HEADER), ...text }}>
                <McText text={dialog.title || " "} fallback="#FFFFFF" />
              </div>
              <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto border-y border-black/60 bg-black/25" style={{ gap: px(6), padding: `${px(6)}px 0` }}>
                {dialog.body.map((b, index) =>
                  b.kind === "item" ? (
                    // biome-ignore lint/suspicious/noArrayIndexKey: body parts are positional
                    <div key={index}>
                      {pick(
                        { kind: "body", index },
                        <div className="flex items-center" style={{ gap: px(4), ...text }}>
                          <span className="grid place-items-center" style={{ width: px(16), height: px(16) }}>
                            <ItemIcon material={b.material} size={px(16)} />
                          </span>
                          {b.text && (
                            <span className="mc-shadow" style={{ maxWidth: px(b.width) }}>
                              <McText text={b.text} fallback="#FFFFFF" />
                            </span>
                          )}
                        </div>,
                      )}
                    </div>
                  ) : (
                    // biome-ignore lint/suspicious/noArrayIndexKey: body parts are positional
                    <div key={index}>
                      {pick(
                        { kind: "body", index },
                        <p className="mc-shadow text-center break-words whitespace-pre-wrap" style={{ width: px(b.width), ...text }}>
                          <McText text={b.text || " "} fallback="#FFFFFF" />
                        </p>,
                      )}
                    </div>
                  ),
                )}
                {dialog.inputs.map((i, index) => (
                  <div key={i.key || index}>{inputView(i, index)}</div>
                ))}
                {(dialog.kind === "multiAction" || dialog.kind === "list") && (
                  <div className="grid" style={{ gridTemplateColumns: `repeat(${Math.max(1, dialog.columns)}, auto)`, gap: px(2) }}>
                    {dialog.kind === "multiAction"
                      ? dialog.buttons.map((b, index) => mcButton(b, { kind: "button", index }, String(index)))
                      : listButtons.map((b, index) => mcButton(b, { kind: "button", index: 0 }, String(index)))}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center justify-center" style={{ height: px(FOOTER), gap: px(8) }}>
                {footer.map(({ b, part }, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: footer buttons are positional
                  <div key={index}>{mcButton(b, part, String(index))}</div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      {play && (
        <div className="h-28 shrink-0 overflow-y-auto border-t bg-card/60 px-3 py-2 font-mono text-xs">
          {log.length === 0 ? (
            <p className="text-muted-foreground">{t("dialog.play.hint")}</p>
          ) : (
            log.map((line, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: log lines are positional
              <p key={i} className={cn(line.kind === "command" ? "text-emerald-500" : "text-muted-foreground")}>
                {t(`dialog.play.log.${line.kind}`, { text: line.text })}
              </p>
            ))
          )}
        </div>
      )}
    </div>
  );
}
