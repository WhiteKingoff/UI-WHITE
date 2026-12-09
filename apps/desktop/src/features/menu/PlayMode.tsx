import { ImageUp, RotateCcw, Timer, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { shortId, useMcAssets } from "@/features/assets/mc";
import { loadEngine, spriteToPng } from "@/features/pixel/engine";
import { api, type ProjectInfo } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { MenuCanvas } from "./MenuCanvas";
import { ItemTooltip, McText } from "./mctext";
import { type Action, type Click, type Condition, type Menu, MENUS_DIR, parseMenu } from "./model";
import {
  clickItem,
  commandIndex,
  type Cooldowns,
  defaultPlayer,
  type LogLine,
  type Outcome,
  resolveMenu,
  runActions,
  type TestPlayer,
  unknownPlaceholders,
  visibleItems,
} from "./simulate";
import { drawWorld, type World, WORLDS } from "./world";

const SCALES = [0, 1, 2, 3, 4] as const;
/** Lines of chat kept on screen, as in the game. */
const CHAT_LINES = 10;
/** How long a sound's subtitle stays up. */
const SUBTITLE_MS = 3000;
/** Menus opening menus that open menus: stop somewhere. */
const MAX_HOPS = 8;

interface Settings {
  player: TestPlayer;
  scale: (typeof SCALES)[number];
  world: World | "custom";
}

const storageKey = (project: string) => `uiwhite.playtest:${project}`;

function loadSettings(project: string): Settings {
  const base: Settings = { player: defaultPlayer(), scale: 0, world: "day" };
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(project)) ?? "null") as Partial<Settings> | null;
    // A custom picture lives only as long as the window, so it is not restored.
    return raw ? { ...base, ...raw, world: raw.world === "custom" ? "day" : (raw.world ?? "day"), player: { ...base.player, ...raw.player } } : base;
  } catch {
    return base;
  }
}

/** Every permission and placeholder the menus look at, for the test player's panel. */
function collect(menus: Menu[]) {
  const permissions = new Set<string>();
  const texts: string[] = [];
  const conditions = (list: Condition[]) => {
    for (const c of list) {
      if (c.type === "permission" && c.value.trim()) permissions.add(c.value.trim());
      else texts.push(c.value, c.other);
    }
  };
  const actions = (list: Action[]) => texts.push(...list.map((a) => a.value));
  for (const m of menus) {
    texts.push(m.title);
    actions(m.onOpen);
    actions(m.onClose);
    for (const item of m.items) {
      texts.push(item.name, ...item.lore);
      conditions(item.view);
      for (const click of Object.keys(item.actions) as Click[]) {
        actions(item.actions[click]);
        conditions(item.gates[click].conditions);
        actions(item.gates[click].deny);
      }
    }
  }
  return { permissions: [...permissions].sort(), texts };
}

/** `diamond_sword` → `Diamond Sword` when the game's names are not loaded. */
const titleCase = (id: string) => id.split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

function useTexture(project: string, name: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!name) {
      setUrl(null);
      return;
    }
    let made: string | null = null;
    let cancelled = false;
    (async () => {
      try {
        await loadEngine();
        const png = spriteToPng(await api.readFile(project, `sprites/textures/${name}.nxs`));
        if (cancelled) return;
        made = URL.createObjectURL(new Blob([png.slice()], { type: "image/png" }));
        setUrl(made);
      } catch {
        if (!cancelled) setUrl(null);
      }
    })();
    return () => {
      cancelled = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [project, name]);
  return url;
}

interface Entry extends LogLine {
  n: number;
  at: number;
}

/**
 * The menu as a player meets it on a server: over a world, with item tooltips,
 * clicks that run the scenarios, chat, and a made-up player to test conditions with.
 */
export function PlayMode({ project, start, ids, onClose }: { project: ProjectInfo; start: Menu; ids: string[]; onClose(): void }) {
  const { t } = useTranslation();
  const [settings, setSettings] = useState(() => loadSettings(project.path));
  const { player } = settings;
  const [menus, setMenus] = useState<Map<string, Menu> | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [last, setLast] = useState(start.id);
  const [cooldowns, setCooldowns] = useState<Cooldowns>({});
  const [log, setLog] = useState<Entry[]>([]);
  const [hover, setHover] = useState<number | null>(null);
  const [mouse, setMouse] = useState({ x: 0, y: 0 });
  const [now, setNow] = useState(() => Date.now());
  const [chat, setChat] = useState<string | null>(null);
  const [custom, setCustom] = useState<string | null>(null);
  const [viewport, setViewport] = useState({ w: 1200, h: 800 });
  const counter = useRef(0);
  const view = useRef<HTMLDivElement>(null);
  const chatInput = useRef<HTMLInputElement>(null);
  const pictureInput = useRef<HTMLInputElement>(null);
  const names = useMcAssets((s) => s.items);
  const nameIndex = useMcAssets((s) => s.index);

  useEffect(() => {
    localStorage.setItem(storageKey(project.path), JSON.stringify({ ...settings, world: settings.world === "custom" ? "day" : settings.world }));
  }, [project.path, settings]);
  const setPlayer = (patch: Partial<TestPlayer>) => setSettings((s) => ({ ...s, player: { ...s.player, ...patch } }));

  // Every menu of the project, the one being edited as it is on screen.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const loaded = new Map<string, Menu>();
      for (const id of ids) {
        if (id === start.id) continue;
        try {
          loaded.set(id, parseMenu(await api.readFile(project.path, `${MENUS_DIR}/${id}.json`), id));
        } catch {
          // A broken file is just not reachable here; the editor reports it when opened.
        }
      }
      loaded.set(start.id, start);
      if (!cancelled) setMenus(loaded);
    })();
    return () => {
      cancelled = true;
    };
  }, [project.path, ids, start]);

  const commands = useMemo(() => commandIndex([...(menus?.values() ?? [])]), [menus]);
  const world = useMemo(() => (settings.world === "custom" ? custom : drawWorld(settings.world)), [settings.world, custom]);
  useEffect(() => () => void (custom && URL.revokeObjectURL(custom)), [custom]);

  // A clock for cooldowns and subtitles.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setViewport({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const append = useCallback((lines: LogLine[]) => {
    if (lines.length === 0) return;
    const at = Date.now();
    setLog((old) => [...old, ...lines.map((l) => ({ ...l, n: counter.current++, at }))].slice(-200));
  }, []);

  /** Follows an outcome through menus closing and opening, the way the plugin would. */
  const apply = useCallback(
    (outcome: Outcome, from: string | null) => {
      if (!menus) return;
      const lines = [...outcome.log];
      // Commands along the way may change the player's money or permissions.
      let who = outcome.player ?? player;
      const run = (actions: Action[]) => {
        const done = runActions(actions, who, commands);
        if (done.player) who = done.player;
        lines.push(...done.log);
        return done;
      };
      let open = from;
      let next = outcome.next;
      for (let hop = 0; next !== undefined && hop < MAX_HOPS; hop++) {
        const target: string | null = next;
        next = undefined;
        if (target !== null && !menus.has(target)) {
          lines.push({ kind: "note", text: t("menu.play.missingMenu", { id: target }) });
          break;
        }
        if (open) run(menus.get(open)?.onClose ?? []);
        open = target;
        if (target === null) break;
        next = run(menus.get(target)?.onOpen ?? []).next;
      }
      if (who !== player) setSettings((s) => ({ ...s, player: who }));
      setCurrent(open);
      if (open) setLast(open);
      setHover(null);
      append(lines);
    },
    [menus, player, commands, append, t],
  );

  // Open the menu being edited once everything is loaded.
  const started = useRef(false);
  useEffect(() => {
    if (!menus || started.current) return;
    started.current = true;
    apply({ log: [], next: start.id }, null);
  }, [menus, apply, start.id]);

  const menu = current ? (menus?.get(current) ?? null) : null;
  const visible = useMemo(() => (menu ? visibleItems(menu, player) : new Map()), [menu, player]);
  const shown = useMemo(() => (menu ? resolveMenu(menu, player) : null), [menu, player]);
  const background = useTexture(project.path, menu?.background ?? null);

  const click = (slot: number, kind: Click) => {
    const item = visible.get(slot);
    if (!menu || !item) return;
    const result = clickItem(menu, item, kind, player, commands, cooldowns, Date.now());
    setCooldowns(result.cooldowns);
    apply(result, menu.id);
  };

  const say = (text: string) => {
    const line = text.trim();
    if (!line) return;
    if (line.startsWith("/")) {
      const target = commands.get(line.slice(1).split(/\s+/)[0].toLowerCase());
      if (target) apply({ log: [{ kind: "player", text: line }], next: target }, current);
      else append([{ kind: "player", text: line }, { kind: "note", text: t("menu.play.unknownCommand") }]);
    } else {
      append([{ kind: "chat", text: `<${player.name}> ${line}` }]);
    }
  };

  // Esc leaves, E closes the menu as in the game, T or / opens the chat.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target;
      const typing = target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      if (e.code === "Escape") {
        if (typing) (target as HTMLElement).blur();
        else onClose();
      } else if (typing) {
        return;
      } else if (e.code === "KeyE" && current) {
        apply({ log: [], next: null }, current);
      } else if (e.code === "KeyT" || e.key === "/") {
        setChat(e.key === "/" ? "/" : "");
      } else {
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [current, apply, onClose]);

  useEffect(() => {
    if (chat !== null) chatInput.current?.focus();
  }, [chat !== null]);

  const found = useMemo(() => collect([...(menus?.values() ?? [])]), [menus]);
  const placeholders = useMemo(() => {
    const used = unknownPlaceholders(found.texts, { ...player, placeholders: {} });
    return [...new Set([...used, ...Object.keys(player.placeholders)])].sort();
  }, [found, player]);

  const height = shown ? 114 + shown.rows * 18 : 0;
  const auto = Math.max(1, Math.min(4, Math.floor((viewport.h - 120) / Math.max(1, height)), Math.floor((viewport.w - 40) / 176)));
  const scale = settings.scale || auto;
  const hovered = hover !== null ? shown?.items.find((i) => i.slots[0] === hover) : undefined;
  const chatLines = log.filter((l) => l.kind === "chat").slice(-CHAT_LINES);
  const subtitles = log.filter((l) => l.kind === "sound" && now - l.at < SUBTITLE_MS).slice(-4);
  const waiting = Object.entries(cooldowns).filter(([, until]) => until > now);
  const displayName = (material: string) => {
    const id = shortId(material);
    const i = nameIndex.get(id);
    return i !== undefined ? names[i].name : titleCase(id);
  };

  return (
    <div className="fixed inset-0 z-50 flex bg-black" role="dialog" aria-label={t("menu.play.title")}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the game view only tracks the pointer for tooltips */}
      <div
        ref={view}
        className="relative min-w-0 flex-1 overflow-hidden"
        onMouseMove={(e) => setMouse({ x: e.clientX, y: e.clientY })}
        onContextMenu={(e) => e.preventDefault()}
      >
        {world && <img src={world} alt="" draggable={false} className="pixelated absolute inset-0 size-full object-cover" />}
        {/* The game darkens the world behind an open container. */}
        {shown && <div className="absolute inset-0 bg-gradient-to-b from-[#101010c0] to-[#101010d0]" />}

        {shown ? (
          <div className="absolute inset-0 grid place-items-center overflow-auto">
            <div style={{ zoom: scale / 3 }}>
              <MenuCanvas
                menu={shown}
                background={background}
                selected={null}
                shown={null}
                onSelect={() => {}}
                onCreate={() => {}}
                onMove={() => {}}
                onToggle={() => {}}
                play={{ onClick: click, onHover: setHover }}
              />
            </div>
          </div>
        ) : (
          menus && (
            <div className="absolute inset-0 grid place-items-center">
              <div className="grid justify-items-center gap-2 rounded-md bg-black/55 px-6 py-4 text-center font-mono text-white">
                <p>{t("menu.play.closed")}</p>
                <Button size="sm" variant="secondary" onClick={() => apply({ log: [], next: last }, null)}>
                  {t("menu.play.reopen", { id: last })}
                </Button>
                <p className="text-xs text-white/60">{t("menu.play.closedHint")}</p>
              </div>
            </div>
          )
        )}

        {hovered && (hovered.name || hovered.lore.length > 0 || hovered.material) && (
          // As in the game: 12 GUI pixels right of and above the cursor, flipped left near the edge.
          <div
            className="pointer-events-none fixed z-10"
            style={
              mouse.x > window.innerWidth - 320 - 400
                ? { right: window.innerWidth - mouse.x + 12 * scale, top: mouse.y - 12 * scale }
                : { left: mouse.x + 12 * scale, top: mouse.y - 12 * scale }
            }
          >
            <div className="max-w-[28rem]" style={{ zoom: Math.max(1, scale / 2) }}>
              <ItemTooltip name={hovered.name} lore={hovered.lore} fallbackName={displayName(hovered.material)} />
            </div>
          </div>
        )}

        <div className="pointer-events-none absolute right-3 bottom-3 grid justify-items-end gap-1">
          {subtitles.map((s) => (
            <div key={s.n} className="bg-black/60 px-2 py-0.5 font-mono text-sm text-white">
              ◀ {s.text} ▶
            </div>
          ))}
        </div>

        <div className="absolute bottom-2 left-2 grid w-[min(36rem,60%)] gap-0.5">
          {chatLines.map((l) => (
            <div key={l.n} className="bg-black/45 px-1.5 py-px font-mono text-[15px] leading-snug text-white [text-shadow:1px_1px_0_#3f3f3f]">
              <McText text={l.text} fallback="#FFFFFF" />
            </div>
          ))}
          {chat !== null ? (
            <form
              className="mt-1"
              onSubmit={(e) => {
                e.preventDefault();
                say(chat);
                setChat(null);
              }}
            >
              <input
                ref={chatInput}
                value={chat}
                maxLength={256}
                aria-label={t("menu.play.chat")}
                className="h-8 w-full bg-black/60 px-2 font-mono text-[15px] text-white outline-none"
                onChange={(e) => setChat(e.target.value)}
                onBlur={() => setChat(null)}
              />
            </form>
          ) : (
            <p className="mt-1 font-mono text-xs text-white/50">{t("menu.play.keys")}</p>
          )}
        </div>
      </div>

      <aside className="flex w-80 shrink-0 flex-col border-l bg-background text-foreground">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            {t("menu.play.title")}
            {current && <span className="ml-1.5 font-mono text-xs font-normal text-muted-foreground">{current}</span>}
          </span>
          <Button size="icon" variant="ghost" className="size-8" title={t("menu.play.exit")} onClick={onClose}>
            <X />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <section className="grid gap-2 border-b p-3">
            <h3 className="text-xs font-medium text-muted-foreground uppercase">{t("menu.play.player")}</h3>
            <div className="grid grid-cols-[minmax(0,1fr)_5.5rem_4rem] gap-2">
              <div className="grid gap-1">
                <Label htmlFor="play-name" className="text-xs">{t("menu.play.name")}</Label>
                <Input id="play-name" className="h-8" value={player.name} maxLength={16} onChange={(e) => setPlayer({ name: e.target.value })} />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="play-money" className="text-xs">{t("menu.play.money")}</Label>
                <Input id="play-money" className="h-8" type="number" value={player.money} onChange={(e) => setPlayer({ money: Number(e.target.value) || 0 })} />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="play-levels" className="text-xs">{t("menu.play.levels")}</Label>
                <Input id="play-levels" className="h-8" type="number" min={0} value={player.levels} onChange={(e) => setPlayer({ levels: Math.max(0, Number(e.target.value) || 0) })} />
              </div>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="play-perms" className="text-xs">{t("menu.play.permissions")}</Label>
              {found.permissions.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {found.permissions.map((perm) => {
                    const on = player.permissions.includes(perm);
                    return (
                      <button
                        key={perm}
                        type="button"
                        aria-pressed={on}
                        className={cn(
                          "h-6 rounded border px-1.5 font-mono text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          on ? "border-primary bg-primary/15 text-foreground" : "text-muted-foreground hover:bg-muted",
                        )}
                        onClick={() => setPlayer({ permissions: on ? player.permissions.filter((p) => p !== perm) : [...player.permissions, perm] })}
                      >
                        {perm}
                      </button>
                    );
                  })}
                </div>
              )}
              <Textarea
                id="play-perms"
                rows={2}
                className="min-h-0 font-mono text-xs"
                placeholder={t("menu.play.permissionsHint")}
                value={player.permissions.join("\n")}
                onChange={(e) => setPlayer({ permissions: e.target.value.split("\n") })}
                onBlur={() => setPlayer({ permissions: player.permissions.map((p) => p.trim()).filter(Boolean) })}
              />
            </div>
          </section>

          <section className="grid gap-2 border-b p-3">
            <h3 className="text-xs font-medium text-muted-foreground uppercase">{t("menu.play.placeholders")}</h3>
            {placeholders.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t("menu.play.placeholdersNone")}</p>
            ) : (
              placeholders.map((key) => (
                <div key={key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2">
                  <span className="truncate font-mono text-xs" title={`%${key}%`}>
                    %{key}%
                  </span>
                  <Input
                    className="h-7 font-mono text-xs"
                    value={player.placeholders[key] ?? ""}
                    placeholder="—"
                    onChange={(e) => {
                      const next = { ...player.placeholders };
                      if (e.target.value) next[key] = e.target.value;
                      else delete next[key];
                      setPlayer({ placeholders: next });
                    }}
                  />
                </div>
              ))
            )}
            <p className="text-[11px] leading-snug text-muted-foreground">{t("menu.play.builtIn")}</p>
          </section>

          <section className="grid gap-2 border-b p-3">
            <h3 className="text-xs font-medium text-muted-foreground uppercase">{t("menu.play.screen")}</h3>
            <div className="flex gap-1" role="group" aria-label={t("menu.play.guiScale")}>
              {SCALES.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={settings.scale === s}
                  title={t("menu.play.guiScale")}
                  className={cn(
                    "h-7 flex-1 rounded-md border text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    settings.scale === s ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted",
                  )}
                  onClick={() => setSettings((old) => ({ ...old, scale: s }))}
                >
                  {s === 0 ? t("menu.play.auto", { scale: auto }) : s}
                </button>
              ))}
            </div>
            <div className="flex gap-1" role="group" aria-label={t("menu.play.world")}>
              {WORLDS.map((w) => (
                <button
                  key={w}
                  type="button"
                  aria-pressed={settings.world === w}
                  className={cn(
                    "h-7 flex-1 rounded-md border text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    settings.world === w ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted",
                  )}
                  onClick={() => setSettings((old) => ({ ...old, world: w }))}
                >
                  {t(`menu.play.worlds.${w}`)}
                </button>
              ))}
              <Button
                size="icon"
                variant={settings.world === "custom" ? "secondary" : "outline"}
                className="size-7"
                title={t("menu.play.worlds.custom")}
                onClick={() => pictureInput.current?.click()}
              >
                <ImageUp />
              </Button>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" className="flex-1" disabled={waiting.length === 0} onClick={() => setCooldowns({})}>
                <Timer data-icon="inline-start" />
                {t("menu.play.resetCooldowns", { count: waiting.length })}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="flex-1"
                onClick={() => {
                  setCooldowns({});
                  setLog([]);
                  apply({ log: [], next: start.id }, null);
                }}
              >
                <RotateCcw data-icon="inline-start" />
                {t("menu.play.restart")}
              </Button>
            </div>
          </section>

          <section className="grid gap-1 p-3">
            <h3 className="text-xs font-medium text-muted-foreground uppercase">{t("menu.play.log")}</h3>
            {log.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t("menu.play.logEmpty")}</p>
            ) : (
              [...log]
                .reverse()
                .slice(0, 60)
                .map((l) => (
                  <div key={l.n} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2 text-xs">
                    <span className={cn("truncate", l.kind === "deny" || l.kind === "cooldown" || l.kind === "note" ? "text-amber-500" : "text-muted-foreground")}>
                      {t(`menu.play.kinds.${l.kind}`)}
                    </span>
                    <span className="min-w-0 font-mono break-words">
                      {l.kind === "chat" ? <McText text={l.text} fallback="currentColor" /> : l.kind === "cooldown" ? t("menu.play.seconds", { count: Number(l.text) }) : l.text}
                    </span>
                  </div>
                ))
            )}
          </section>
        </div>
      </aside>

      <input
        ref={pictureInput}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setCustom(URL.createObjectURL(file));
          setSettings((old) => ({ ...old, world: "custom" }));
        }}
      />
    </div>
  );
}
