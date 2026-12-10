import { useApp } from "@/app/store";
import { useTypingMerge } from "@/lib/undo";
import { usePendingSave } from "@/lib/pending";
import { Compass, FileOutput, Image, MonitorSmartphone, Play, Plus, Redo2, RectangleHorizontal, Trash2, Type, Undo2, UserRound } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { formatHotkey } from "@/app/commands";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { defaultPlayer } from "@/features/menu/simulate";
import { drawWorld, type World, WORLDS } from "@/features/menu/world";
import { IconButton, PanelTitle } from "@/features/pixel/controls";
import { firstToOpen, PresetsButton, PresetsIconButton } from "@/features/presets/PresetButtons";
import { EngineError, exportHuds, type HudExportResult, type HudPlugin, HUD_PLUGINS, loadEngine, spriteToPng } from "@/features/pixel/engine";
import { ignoreEditorKey } from "@/lib/hotkeys";
import { api, errorText, type ProjectInfo } from "@/lib/ipc";
import { slugify } from "@/lib/targets";
import { cn } from "@/lib/utils";
import { guiSize, HudCanvas, type SpriteImage, spriteKey } from "./HudCanvas";
import { HudExportDialog } from "./HudExportDialog";
import { HudInspector } from "./HudInspector";
import { type Hud, HUD_KINDS, type HudKind, HUDS_DIR, maxGuiScale, newElement, newHud, newPopup, parseHud, POPUP_TRIGGERS, type PopupTrigger, SCREENS, serializeHud, type SpriteKind, updateElement } from "./model";

const SAVE_DELAY_MS = 600;
const HISTORY_LIMIT = 100;
const isMac = navigator.platform.toLowerCase().includes("mac");
const hudPath = (id: string) => `${HUDS_DIR}/${id}.json`;
const stem = (file: string) => file.replace(/\.[^.]+$/, "");
const SPRITE_DIRS: Record<SpriteKind, string> = { texture: "sprites/textures", icon: "sprites/icons" };
const KIND_ICONS: Record<HudKind, typeof Image> = { image: Image, text: Type, bar: RectangleHorizontal, head: UserRound, compass: Compass };

function NewHudDialog({ open, taken, onOpenChange, onCreate }: { open: boolean; taken: string[]; onOpenChange(open: boolean): void; onCreate(id: string): void }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  useEffect(() => {
    if (open) setName("");
  }, [open]);
  const id = slugify(name, "");
  const exists = taken.includes(id);
  const valid = id.length > 0 && id.length <= 48 && !exists;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) onCreate(id);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("hud.new")}</DialogTitle>
            <DialogDescription>{t("hud.newHint")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="hud-name">{t("newProject.name")}</Label>
            <Input id="hud-name" autoFocus value={name} maxLength={48} placeholder="main" onChange={(e) => setName(e.target.value)} />
            <p className={cn("font-mono text-xs", exists ? "text-destructive" : "text-muted-foreground")}>{exists ? t("pixel.nameTaken") : id ? hudPath(id) : t("menu.idHint")}</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("newProject.cancel")}
            </Button>
            <Button type="submit" disabled={!valid}>
              {t("newProject.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function HudEditor({ project }: { project: ProjectInfo }) {
  const { t } = useTranslation();
  const [ids, setIds] = useState<string[]>([]);
  const [hud, setHud] = useState<Hud | null>(null);
  const openId = hud?.id;
  useEffect(() => {
    if (openId) useApp.getState().rememberOpen("hud", openId);
  }, [openId]);
  const [selected, setSelected] = useState<string | null>(null);
  const [history, setHistory] = useState<{ undo: Hud[]; redo: Hud[] }>({ undo: [], redo: [] });
  const [saved, setSaved] = useState(true);
  const [loading, setLoading] = useState(true);
  const [newOpen, setNewOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [spriteNames, setSpriteNames] = useState<{ texture: string[]; icon: string[] }>({ texture: [], icon: [] });
  const [images, setImages] = useState<Map<string, SpriteImage>>(new Map());
  const [screen, setScreen] = useState<{ w: number; h: number }>(SCREENS[2]);
  const [scale, setScale] = useState(3);
  const [world, setWorld] = useState<World>("day");
  const [vanilla, setVanilla] = useState(true);
  const [shown, setShown] = useState(0.7);
  const [plugin, setPlugin] = useState<HudPlugin>(() => HUD_PLUGINS.find((p) => project.manifest.targets.includes(p)) ?? "betterhud");
  const [exported, setExported] = useState<HudExportResult | null>(null);
  const [playing, setPlaying] = useState<{ seconds: number; run: number } | null>(null);
  const player = useMemo(defaultPlayer, []);
  const worldUrl = useMemo(() => drawWorld(world), [world]);

  const live = useRef<{ hud: Hud | null; written: Hud | null; timer: number }>({ hud: null, written: null, timer: 0 });
  const fail = useCallback((e: unknown) => toast.error(e instanceof EngineError ? t(`pixel.errors.${e.key}`) : errorText(e)), [t]);

  const flush = useCallback(async () => {
    const state = live.current;
    window.clearTimeout(state.timer);
    const current = state.hud;
    if (!current || current === state.written) return;
    try {
      await api.writeFile(project.path, hudPath(current.id), serializeHud(current));
      state.written = current;
      if (live.current.hud === current) setSaved(true);
    } catch (e) {
      fail(e);
    }
  }, [project.path, fail]);
  usePendingSave(flush);

  const show = useCallback((next: Hud | null) => {
    live.current.hud = next;
    setHud(next);
  }, []);

  const typingMerge = useTypingMerge();
  const commit = useCallback(
    (next: Hud) => {
      const prev = live.current.hud;
      if (!prev || next === prev) return;
      if (typingMerge()) setHistory((h) => ({ ...h, redo: [] }));
      else setHistory((h) => ({ undo: [...h.undo.slice(-HISTORY_LIMIT + 1), prev], redo: [] }));
      show(next);
      setSaved(false);
      window.clearTimeout(live.current.timer);
      live.current.timer = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [show, flush, typingMerge],
  );

  const travel = useCallback(
    (direction: "undo" | "redo") => {
      const current = live.current.hud;
      const other = direction === "undo" ? "redo" : "undo";
      const stack = history[direction];
      if (!current || stack.length === 0) return;
      setHistory({ ...history, [direction]: stack.slice(0, -1), [other]: [...history[other], current] });
      show(stack[stack.length - 1]);
      setSaved(false);
      window.clearTimeout(live.current.timer);
      live.current.timer = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [history, show, flush],
  );

  const refresh = useCallback(async () => {
    const list = (await api.listFiles(project.path, HUDS_DIR)).filter((f) => f.name.endsWith(".json")).map((f) => stem(f.name));
    setIds([...list].sort());
    return list;
  }, [project.path]);

  const adopt = useCallback(
    (loaded: Hud) => {
      live.current.written = loaded;
      show(loaded);
      setHistory({ undo: [], redo: [] });
      setSelected(null);
      setSaved(true);
    },
    [show],
  );

  const open = useCallback(
    async (id: string) => {
      if (live.current.hud?.id === id) return;
      try {
        await flush();
        adopt(parseHud(await api.readFile(project.path, hudPath(id)), id));
      } catch (e) {
        fail(e);
      }
    },
    [project.path, flush, adopt, fail],
  );

  // The HUD list and the project's sprites; the latest HUD opens.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [list, textures, icons] = await Promise.all([
          refresh(),
          api.listFiles(project.path, SPRITE_DIRS.texture),
          api.listFiles(project.path, SPRITE_DIRS.icon),
        ]);
        if (cancelled) return;
        const names = (files: { name: string }[]) => files.filter((f) => f.name.toLowerCase().endsWith(".nxs")).map((f) => stem(f.name)).sort();
        setSpriteNames({ texture: names(textures), icon: names(icons) });
        const first = firstToOpen("hud", list, (id) => id);
        if (first) await open(first);
      } catch (e) {
        if (!cancelled) fail(e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      void flush();
    };
    // Runs once per mount; the parent remounts this component per project.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pictures of the sprites the HUD uses, loaded once each.
  const loaded = useRef(new Set<string>());
  useEffect(() => {
    if (!hud) return;
    const wanted = hud.elements.flatMap((e) => [e.sprite, e.background]).filter((r) => r !== null);
    for (const r of wanted) {
      const key = spriteKey(r);
      if (loaded.current.has(key)) continue;
      loaded.current.add(key);
      (async () => {
        try {
          await loadEngine();
          const png = spriteToPng(await api.readFile(project.path, `${SPRITE_DIRS[r.kind]}/${r.name}.nxs`));
          const url = URL.createObjectURL(new Blob([png.slice()], { type: "image/png" }));
          const size = await new Promise<{ width: number; height: number }>((resolve, reject) => {
            const img = new window.Image();
            img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
            img.onerror = reject;
            img.src = url;
          });
          setImages((old) => new Map(old).set(key, { url, ...size }));
        } catch {
          // A missing sprite shows as a dashed box; export reports it.
        }
      })();
    }
  }, [hud, project.path]);
  // The latest pictures, so leaving the editor frees them all (not the empty first set).
  const imagesRef = useRef(images);
  imagesRef.current = images;
  useEffect(
    () => () => {
      for (const img of imagesRef.current.values()) URL.revokeObjectURL(img.url);
    },
    [],
  );

  const create = async (id: string) => {
    try {
      await flush();
      const made = newHud(id);
      await api.writeFile(project.path, hudPath(id), serializeHud(made));
      adopt(made);
      setNewOpen(false);
      await refresh();
    } catch (e) {
      fail(e);
    }
  };

  const remove = async (id: string) => {
    try {
      if (live.current.hud?.id === id) {
        window.clearTimeout(live.current.timer);
        live.current.written = null;
        show(null);
      }
      await api.deleteFile(project.path, hudPath(id));
      const list = await refresh();
      if (!live.current.hud && list.length > 0) await open(list[0]);
    } catch (e) {
      fail(e);
    }
  };

  const add = (kind: HudKind) => {
    if (!hud) return;
    // New elements start in the middle of the screen, where they are easy to find.
    // A compass keeps its place at the top, like BetterHud's own.
    const fresh = newElement(hud, kind);
    const placed = kind === "compass" ? fresh : { ...fresh, x: kind === "text" ? 0 : -8, y: -8 };
    setPlaying(null);
    commit({ ...hud, elements: [...hud.elements, placed] });
    setSelected(placed.id);
  };

  const runExport = async (to: HudPlugin = plugin) => {
    try {
      await flush();
      await loadEngine();
      const huds = await Promise.all(ids.map(async (id) => parseHud(await api.readFile(project.path, hudPath(id)), id)));
      const refs = new Map<string, { kind: SpriteKind; name: string }>();
      for (const h of huds) for (const e of h.elements) for (const r of [e.sprite, e.background]) if (r) refs.set(spriteKey(r), r);
      const sprites = (
        await Promise.all(
          [...refs.values()].map((r) =>
            api.readFile(project.path, `${SPRITE_DIRS[r.kind]}/${r.name}.nxs`).then(
              (nxs) => ({ ...r, nxs }),
              () => null,
            ),
          ),
        )
      ).filter((s) => s !== null);
      setExported(exportHuds(to, project.manifest.namespace, huds, sprites));
    } catch (e) {
      fail(e);
    }
  };

  const element = hud?.elements.find((e) => e.id === selected);
  const maxScale = maxGuiScale(screen.w, screen.h);
  const gui = guiSize(screen, Math.min(scale, maxScale));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (ignoreEditorKey(e, mod)) return;
      const current = live.current.hud;
      if (!current) return;
      if (mod && e.code === "KeyZ") travel(e.shiftKey ? "redo" : "undo");
      else if (mod && e.code === "KeyY") travel("redo");
      else if (mod && e.code === "KeyS") void flush();
      else if (!mod && (e.code === "Delete" || e.code === "Backspace") && selected && current.elements.some((x) => x.id === selected)) {
        commit({ ...current, elements: current.elements.filter((x) => x.id !== selected) });
        setSelected(null);
      }
      else if (!mod && e.code === "Escape") setSelected(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [travel, flush, commit, selected]);

  // A played popup ends by itself; switching HUDs stops it.
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => setPlaying(null), playing.seconds * 1000 + 50);
    return () => window.clearTimeout(timer);
  }, [playing]);
  useEffect(() => setPlaying(null), [hud?.id]);

  useEffect(() => {
    if (!confirmDelete) return;
    const timer = window.setTimeout(() => setConfirmDelete(null), 2500);
    return () => window.clearTimeout(timer);
  }, [confirmDelete]);

  const segmented = "h-7 rounded-md border px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring";
  const on = (active: boolean) => (active ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted");

  return (
    <div className="grid h-full min-h-0 grid-cols-[13rem_minmax(0,1fr)_19rem]">
      <aside data-tour="list" className="flex min-h-0 flex-col border-r">
        <PanelTitle
          actions={
            <>
              <PresetsIconButton category="huds" />
              <IconButton title={t("hud.new")} onClick={() => setNewOpen(true)}>
                <Plus />
              </IconButton>
            </>
          }
        >
          {t("modes.hud")}
        </PanelTitle>
        <ul className="p-1">
          {ids.map((id) => (
            <li key={id} className={cn("group flex h-8 items-center rounded-md", id === hud?.id ? "bg-primary/15" : "hover:bg-muted")}>
              <button type="button" className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 text-left outline-none" onClick={() => void open(id)}>
                <MonitorSmartphone className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate font-mono text-xs">{id}</span>
              </button>
              {confirmDelete === id ? (
                <button
                  type="button"
                  className="mr-1 h-6 rounded bg-destructive/20 px-1.5 text-xs font-medium text-destructive outline-none"
                  onClick={() => {
                    setConfirmDelete(null);
                    void remove(id);
                  }}
                >
                  {t("pixel.deleteConfirm")}
                </button>
              ) : (
                <IconButton title={t("hud.delete")} className="mr-0.5 size-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => setConfirmDelete(id)}>
                  <Trash2 />
                </IconButton>
              )}
            </li>
          ))}
        </ul>
        {hud && (
          <>
            <PanelTitle>{t("hud.elements")}</PanelTitle>
            <ul className="min-h-0 flex-1 overflow-y-auto p-1">
              {[...hud.elements]
                .sort((a, b) => b.layer - a.layer)
                .map((e) => {
                  const Icon = KIND_ICONS[e.kind];
                  return (
                    <li key={e.id}>
                      <button
                        type="button"
                        className={cn("flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left outline-none", e.id === selected ? "bg-orange-400/20" : "hover:bg-muted")}
                        onClick={() => setSelected(e.id)}
                      >
                        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate font-mono text-xs">{e.id}</span>
                      </button>
                    </li>
                  );
                })}
            </ul>
          </>
        )}
      </aside>

      <main className="flex min-h-0 min-w-0 flex-col">
        {hud ? (
          <>
            <div className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
              <IconButton title={`${t("pixel.undo")} (${formatHotkey("mod+z")})`} disabled={history.undo.length === 0} onClick={() => travel("undo")}>
                <Undo2 />
              </IconButton>
              <IconButton title={`${t("pixel.redo")} (${formatHotkey("mod+shift+z")})`} disabled={history.redo.length === 0} onClick={() => travel("redo")}>
                <Redo2 />
              </IconButton>
              <div className="mx-1 h-5 w-px bg-border" />
              <div data-tour="add" className="flex items-center">
                {HUD_KINDS.map((kind) => {
                  const Icon = KIND_ICONS[kind];
                  return (
                    <Button key={kind} size="sm" variant="ghost" className="h-8" onClick={() => add(kind)}>
                      <Icon data-icon="inline-start" />
                      {t(`hud.kinds.${kind}`)}
                    </Button>
                  );
                })}
              </div>
              <span className="ml-2 truncate font-mono text-xs text-muted-foreground">
                {hud.id} · {hud.popup ? `${t("hud.popup.badge")} · ` : ""}
                {saved ? t("pixel.saved") : t("pixel.unsaved")}
              </span>
              {hud.popup && (
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-2 h-7"
                  disabled={!(hud.popup.seconds > 0)}
                  onClick={() => setPlaying({ seconds: hud.popup?.seconds ?? 3, run: Date.now() })}
                >
                  <Play data-icon="inline-start" />
                  {t("hud.popup.play")}
                </Button>
              )}
              <div className="flex-1" />
              <Button data-tour="export" size="sm" onClick={() => void runExport()}>
                <FileOutput data-icon="inline-start" />
                {t("menu.export")}
              </Button>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-2 py-1.5">
              <select
                aria-label={t("hud.screen")}
                className="h-7 rounded-md border bg-background px-1.5 text-xs"
                value={`${screen.w}x${screen.h}`}
                onChange={(e) => {
                  const [w, h] = e.target.value.split("x").map(Number);
                  setScreen({ w, h });
                  setScale((s) => Math.min(s, maxGuiScale(w, h)));
                }}
              >
                {SCREENS.map((s) => (
                  <option key={`${s.w}x${s.h}`} value={`${s.w}x${s.h}`}>
                    {s.w}×{s.h}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-1" role="group" aria-label={t("hud.guiScale")}>
                <span className="text-xs text-muted-foreground">{t("hud.guiScale")}</span>
                {Array.from({ length: maxScale }, (_, i) => i + 1).map((s) => (
                  <button key={s} type="button" aria-pressed={scale === s} className={cn(segmented, on(scale === s))} onClick={() => setScale(s)}>
                    {s}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1" role="group" aria-label={t("menu.play.world")}>
                {WORLDS.map((w) => (
                  <button key={w} type="button" aria-pressed={world === w} className={cn(segmented, on(world === w))} onClick={() => setWorld(w)}>
                    {t(`menu.play.worlds.${w}`)}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <input type="checkbox" checked={vanilla} onChange={(e) => setVanilla(e.target.checked)} />
                {t("hud.vanilla")}
              </label>
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                {t("hud.preview")}
                <input type="range" min={0} max={1} step={0.01} value={shown} className="w-24" onChange={(e) => setShown(Number(e.target.value))} />
                <span className="w-8 font-mono">{Math.round(shown * 100)}%</span>
              </label>
            </div>
            <div data-tour="stage" className="canvas-backdrop flex min-h-0 flex-1">
              <HudCanvas
                hud={hud}
                sprites={images}
                screen={screen}
                scale={Math.min(scale, maxScale)}
                world={worldUrl}
                vanilla={vanilla}
                shown={shown}
                player={player}
                selected={selected}
                playing={playing}
                onSelect={setSelected}
                onMove={(id, x, y) => commit(updateElement(hud, id, { x, y }))}
              />
            </div>
          </>
        ) : (
          <div className="canvas-backdrop grid flex-1 place-items-center">
            {!loading && (
              <div className="max-w-sm rounded-xl border bg-card/90 p-6 text-center shadow-sm backdrop-blur">
                <p className="font-medium">{t("hud.emptyTitle")}</p>
                <p className="mt-1 text-sm text-muted-foreground">{t("hud.emptyText")}</p>
                <div className="mt-4 flex justify-center gap-2">
                  <Button onClick={() => setNewOpen(true)}>
                    <Plus data-icon="inline-start" />
                    {t("hud.new")}
                  </Button>
                  <PresetsButton category="huds" />
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      <aside data-tour="inspector" className="min-h-0 overflow-y-auto border-l">
        {hud &&
          (element ? (
            <HudInspector
              key={element.id}
              element={element}
              taken={hud.elements.filter((e) => e.id !== element.id).map((e) => e.id)}
              sprites={spriteNames}
              gui={gui}
              onChange={(patch) => commit(updateElement(hud, element.id, patch))}
              onRename={(id) => {
                commit(updateElement(hud, element.id, { id }));
                setSelected(id);
              }}
              onDuplicate={() => {
                const copy = { ...structuredClone(element), id: newElement(hud, element.kind).id, x: element.x + 4, y: element.y + 4 };
                commit({ ...hud, elements: [...hud.elements, copy] });
                setSelected(copy.id);
              }}
              onDelete={() => {
                commit({ ...hud, elements: hud.elements.filter((e) => e.id !== element.id) });
                setSelected(null);
              }}
            />
          ) : (
            <div className="grid gap-4 p-3 text-sm">
              <div className="grid gap-2">
                <span className="text-xs font-medium text-muted-foreground uppercase">{t("hud.popup.title")}</span>
                <div className="grid grid-cols-2 gap-1" role="group" aria-label={t("hud.popup.title")}>
                  {([false, true] as const).map((isPopup) => (
                    <button
                      key={String(isPopup)}
                      type="button"
                      aria-pressed={Boolean(hud.popup) === isPopup}
                      className={cn(segmented, "h-8", on(Boolean(hud.popup) === isPopup))}
                      onClick={() => commit({ ...hud, popup: isPopup ? (hud.popup ?? newPopup()) : null })}
                    >
                      {isPopup ? t("hud.popup.popup") : t("hud.popup.always")}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] leading-snug text-muted-foreground">{hud.popup ? t("hud.popup.popupHint") : t("hud.popup.alwaysHint")}</p>
                {hud.popup && (
                  <>
                    <label className="grid gap-1">
                      <span className="text-xs text-muted-foreground">{t("hud.popup.trigger")}</span>
                      <select
                        className="h-8 w-full rounded-md border bg-background px-1.5 text-sm"
                        value={hud.popup.trigger}
                        onChange={(e) => hud.popup && commit({ ...hud, popup: { ...hud.popup, trigger: e.target.value as PopupTrigger } })}
                      >
                        {POPUP_TRIGGERS.map((trigger) => (
                          <option key={trigger} value={trigger}>
                            {t(`hud.popup.triggers.${trigger}`)}
                          </option>
                        ))}
                      </select>
                      <span className="text-[11px] leading-snug text-muted-foreground">{t(`hud.popup.triggerHints.${hud.popup.trigger}`, { id: `${project.manifest.namespace}_${hud.id}` })}</span>
                    </label>
                    <label className="grid gap-1">
                      <span className="text-xs text-muted-foreground">{t("hud.popup.seconds")}</span>
                      <Input
                        type="number"
                        className="h-8"
                        min={0.5}
                        max={600}
                        step={0.5}
                        value={hud.popup.seconds}
                        onChange={(e) => {
                          const seconds = Number(e.target.value);
                          if (hud.popup && e.target.value.trim() !== "" && Number.isFinite(seconds)) commit({ ...hud, popup: { ...hud.popup, seconds: Math.min(600, Math.max(0.5, seconds)) } });
                        }}
                      />
                    </label>
                  </>
                )}
              </div>
              <div className="grid gap-2">
                <p className="font-medium">{t("hud.howTitle")}</p>
                <p className="text-xs leading-relaxed text-muted-foreground">{t("hud.how")}</p>
              </div>
            </div>
          ))}
      </aside>

      <NewHudDialog open={newOpen} taken={ids} onOpenChange={setNewOpen} onCreate={(id) => void create(id)} />
      <HudExportDialog
        project={project.path}
        namespace={project.manifest.namespace}
        result={exported}
        plugin={plugin}
        onPlugin={(next) => {
          setPlugin(next);
          void runExport(next);
        }}
        onClose={() => setExported(null)}
      />
    </div>
  );
}
