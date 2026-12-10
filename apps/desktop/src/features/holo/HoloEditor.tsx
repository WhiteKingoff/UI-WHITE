import { useApp } from "@/app/store";
import { useTypingMerge } from "@/lib/undo";
import { usePendingSave } from "@/lib/pending";
import { Box, Copy, FileOutput, Gamepad2, Pencil, Plus, Redo2, Ruler, Smile, Trash2, Trophy, Type, Undo2, User } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { formatHotkey } from "@/app/commands";
import { Check, Num, selectClass, Text } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Dialog as UiDialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FilesExportDialog } from "@/features/export/FilesExportDialog";
import { stripLegacy } from "@/features/menu/mctext";
import { drawWorld, type World, WORLDS } from "@/features/menu/world";
import { EngineError, exportHolograms, type HoloExportResult, loadEngine } from "@/features/pixel/engine";
import { IconButton, PanelTitle } from "@/features/pixel/controls";
import { firstToOpen, PresetsButton, PresetsIconButton } from "@/features/presets/PresetButtons";
import { ignoreEditorKey } from "@/lib/hotkeys";
import { api, errorText, type ProjectInfo } from "@/lib/ipc";
import { slugify } from "@/lib/targets";
import { cn } from "@/lib/utils";
import { HoloInspector } from "./HoloInspector";
import { HoloPreview } from "./HoloPreview";
import {
  BOARDS,
  HOLOGRAMS_DIR,
  type Hologram,
  type Leaderboard,
  type LineKind,
  leaderboardLines,
  newHologram,
  newLeaderboard,
  newLine,
  PERIODS,
  type Part,
  parseHologram,
  serializeHologram,
} from "./model";

const SAVE_DELAY_MS = 600;
const HISTORY_LIMIT = 100;
const isMac = navigator.platform.toLowerCase().includes("mac");
const holoPath = (id: string) => `${HOLOGRAMS_DIR}/${id}.json`;
const LINE_ICONS: Record<LineKind, typeof Type> = { text: Type, icon: Box, head: User, smallHead: Smile, entity: Ruler };

function NewHoloDialog({ open, taken, onOpenChange, onCreate }: { open: boolean; taken: string[]; onOpenChange(open: boolean): void; onCreate(h: Hologram): void }) {
  const { t, i18n } = useTranslation();
  const [name, setName] = useState("");
  const [top, setTop] = useState(false);
  const [lb, setLb] = useState<Leaderboard>(() => newLeaderboard("", ""));
  useEffect(() => {
    if (open) {
      setName("");
      setLb(newLeaderboard(t("holo.top.defaultTitle"), t("holo.top.defaultYou")));
    }
  }, [open, t]);
  const id = slugify(name, "");
  const exists = taken.includes(id);
  const valid = id.length > 0 && id.length <= 48 && !exists;
  const set = (patch: Partial<Leaderboard>) => setLb((x) => ({ ...x, ...patch }));
  const known = BOARDS.some((b) => b.id === lb.board);
  return (
    <UiDialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) onCreate(top ? newHologram(id, leaderboardLines(lb)) : newHologram(id, [newLine("text", t("holo.defaultTitle")), newLine("text", t("holo.defaultText"))]));
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("holo.new")}</DialogTitle>
            <DialogDescription>{t("holo.newHint")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="holo-name">{t("newProject.name")}</Label>
            <Input id="holo-name" autoFocus value={name} maxLength={48} placeholder="top_money" onChange={(e) => setName(e.target.value)} />
            <p className={cn("font-mono text-xs", exists ? "text-destructive" : "text-muted-foreground")}>{exists ? t("pixel.nameTaken") : id ? holoPath(id) : t("menu.idHint")}</p>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {[false, true].map((isTop) => (
              <button
                key={String(isTop)}
                type="button"
                aria-pressed={top === isTop}
                onClick={() => setTop(isTop)}
                className={cn("rounded-md border p-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring", top === isTop ? "border-primary bg-primary/10" : "hover:bg-muted")}
              >
                <span className="block text-sm font-medium">{t(isTop ? "holo.top.title" : "holo.plain")}</span>
                <span className="block text-[11px] leading-snug text-muted-foreground">{t(isTop ? "holo.top.hint" : "holo.plainHint")}</span>
              </button>
            ))}
          </div>
          {top && (
            <div className="grid gap-3 rounded-md border p-3">
              <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-2">
                <label className="grid gap-1">
                  <span className="text-xs text-muted-foreground">{t("holo.top.board")}</span>
                  <select className={selectClass} value={known ? lb.board : ""} onChange={(e) => set({ board: e.target.value || lb.board })}>
                    {BOARDS.map((b) => (
                      <option key={b.id} value={b.id}>
                        {i18n.language === "ru" ? b.ru : b.en}
                      </option>
                    ))}
                    {!known && <option value="">{t("holo.top.custom")}</option>}
                  </select>
                </label>
                <label className="grid gap-1">
                  <span className="text-xs text-muted-foreground">{t("holo.top.period")}</span>
                  <select className={selectClass} value={lb.period} onChange={(e) => set({ period: e.target.value as Leaderboard["period"] })}>
                    {PERIODS.map((p) => (
                      <option key={p} value={p}>
                        {t(`holo.top.periods.${p}`)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <Text label={t("holo.top.boardId")} hint={t("holo.top.boardHint")} value={lb.board} onChange={(board) => set({ board: board.replace(/[^A-Za-z0-9_]/g, "") })} />
              <Text label={t("holo.top.heading")} value={lb.title} onChange={(title) => set({ title })} />
              <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-2">
                <Num label={t("holo.top.rows")} value={lb.rows} min={1} max={30} onChange={(rows) => set({ rows: Math.round(rows) })} />
                <Text label={t("holo.top.row")} hint={t("holo.top.rowHint")} value={lb.row} onChange={(row) => set({ row })} />
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {lb.colors.map((c, i) => (
                  <Text
                    // biome-ignore lint/suspicious/noArrayIndexKey: four fixed places
                    key={i}
                    label={i < 3 ? t("holo.top.place", { n: i + 1 }) : t("holo.top.rest")}
                    value={c}
                    onChange={(v) => set({ colors: lb.colors.map((x, j) => (j === i ? v : x)) as Leaderboard["colors"] })}
                  />
                ))}
              </div>
              <Check label={t("holo.top.separators")} checked={lb.separators} onChange={(separators) => set({ separators })} />
              <Check label={t("holo.top.you")} checked={lb.you} onChange={(you) => set({ you })} />
              {lb.you && <Text label={t("holo.top.youText")} hint={t("holo.top.youHint")} value={lb.youText} onChange={(youText) => set({ youText })} />}
              <p className="text-[11px] leading-snug text-muted-foreground">{t("holo.top.needs")}</p>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("newProject.cancel")}
            </Button>
            <Button type="submit" disabled={!valid || (top && !lb.board)}>
              {t("newProject.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </UiDialog>
  );
}

export function HoloEditor({ project }: { project: ProjectInfo }) {
  const { t } = useTranslation();
  const [ids, setIds] = useState<string[]>([]);
  const [holo, setHolo] = useState<Hologram | null>(null);
  const openId = holo?.id;
  useEffect(() => {
    if (openId) useApp.getState().rememberOpen("hologram", openId);
  }, [openId]);
  const [page, setPage] = useState(0);
  const [part, setPart] = useState<Part>(null);
  const [history, setHistory] = useState<{ undo: Hologram[]; redo: Hologram[] }>({ undo: [], redo: [] });
  const [saved, setSaved] = useState(true);
  const [loading, setLoading] = useState(true);
  const [newOpen, setNewOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [play, setPlay] = useState(false);
  const [world, setWorld] = useState<World>("night");
  const [exported, setExported] = useState<HoloExportResult | null>(null);
  const worldUrl = useMemo(() => drawWorld(world), [world]);

  const live = useRef<{ holo: Hologram | null; written: Hologram | null; timer: number }>({ holo: null, written: null, timer: 0 });
  const fail = useCallback((e: unknown) => toast.error(e instanceof EngineError ? t(`pixel.errors.${e.key}`) : errorText(e)), [t]);

  const flush = useCallback(async () => {
    const state = live.current;
    window.clearTimeout(state.timer);
    const current = state.holo;
    if (!current || current === state.written) return;
    try {
      await api.writeFile(project.path, holoPath(current.id), serializeHologram(current));
      state.written = current;
      if (live.current.holo === current) setSaved(true);
    } catch (e) {
      fail(e);
    }
  }, [project.path, fail]);
  usePendingSave(flush);

  const show = useCallback((next: Hologram | null) => {
    live.current.holo = next;
    setHolo(next);
    if (next) setPage((p) => Math.min(p, next.pages.length - 1));
  }, []);

  const schedule = useCallback(() => {
    setSaved(false);
    window.clearTimeout(live.current.timer);
    live.current.timer = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  }, [flush]);

  const typingMerge = useTypingMerge();
  const commit = useCallback(
    (next: Hologram) => {
      const prev = live.current.holo;
      if (!prev || next === prev) return;
      if (typingMerge()) setHistory((h) => ({ ...h, redo: [] }));
      else setHistory((h) => ({ undo: [...h.undo.slice(-HISTORY_LIMIT + 1), prev], redo: [] }));
      show(next);
      schedule();
    },
    [show, schedule, typingMerge],
  );

  const travel = useCallback(
    (direction: "undo" | "redo") => {
      const current = live.current.holo;
      const other = direction === "undo" ? "redo" : "undo";
      const stack = history[direction];
      if (!current || stack.length === 0) return;
      setHistory({ ...history, [direction]: stack.slice(0, -1), [other]: [...history[other], current] });
      show(stack[stack.length - 1]);
      setPart(null);
      schedule();
    },
    [history, show, schedule],
  );

  const adopt = useCallback(
    (loaded: Hologram) => {
      live.current.written = loaded;
      show(loaded);
      setPage(0);
      setHistory({ undo: [], redo: [] });
      setPart(null);
      setSaved(true);
    },
    [show],
  );

  const refresh = useCallback(async () => {
    const list = (await api.listFiles(project.path, HOLOGRAMS_DIR))
      .filter((f) => f.name.endsWith(".json"))
      .map((f) => f.name.replace(/\.json$/, ""))
      .sort();
    setIds(list);
    return list;
  }, [project.path]);

  const open = useCallback(
    async (id: string) => {
      if (live.current.holo?.id === id) return;
      try {
        await flush();
        adopt(parseHologram(await api.readFile(project.path, holoPath(id)), id));
      } catch (e) {
        fail(e);
      }
    },
    [project.path, flush, adopt, fail],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await refresh();
        const first = firstToOpen("hologram", list, (id) => id);
        if (!cancelled && first) await open(first);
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
    // Once per mount; the parent remounts this per project.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const create = async (made: Hologram) => {
    try {
      await flush();
      await api.writeFile(project.path, holoPath(made.id), serializeHologram(made));
      adopt(made);
      setNewOpen(false);
      await refresh();
    } catch (e) {
      fail(e);
    }
  };

  const remove = async (id: string) => {
    try {
      if (live.current.holo?.id === id) {
        window.clearTimeout(live.current.timer);
        live.current.written = null;
        show(null);
      }
      await api.deleteFile(project.path, holoPath(id));
      const list = await refresh();
      if (!live.current.holo && list.length > 0) await open(list[0]);
    } catch (e) {
      fail(e);
    }
  };

  const runExport = async () => {
    try {
      await flush();
      await loadEngine();
      const all = await Promise.all(ids.map(async (id) => parseHologram(await api.readFile(project.path, holoPath(id)), id)));
      setExported(exportHolograms(all));
    } catch (e) {
      fail(e);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (ignoreEditorKey(e, mod)) return;
      if (mod && e.code === "KeyZ") travel(e.shiftKey ? "redo" : "undo");
      else if (mod && e.code === "KeyY") travel("redo");
      else if (mod && e.code === "KeyS") void flush();
      else if (!mod && e.code === "KeyP") setPlay((p) => !p);
      else if (!mod && e.code === "Escape") setPart(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [travel, flush]);

  useEffect(() => {
    if (!confirmDelete) return;
    const timer = window.setTimeout(() => setConfirmDelete(null), 2500);
    return () => window.clearTimeout(timer);
  }, [confirmDelete]);

  const current = holo?.pages[page];
  const setLines = (lines: Hologram["pages"][number]["lines"]) => holo && commit({ ...holo, pages: holo.pages.map((p, i) => (i === page ? { ...p, lines } : p)) });
  const addLine = (kind: LineKind) => {
    if (!holo || !current) return;
    const at = part ? part.line + 1 : current.lines.length;
    setLines([...current.lines.slice(0, at), newLine(kind, kind === "text" ? t("holo.newLine") : ""), ...current.lines.slice(at)]);
    setPart({ line: at });
  };
  const addPage = (copy: boolean) => {
    if (!holo || !current) return;
    const fresh = copy ? structuredClone(current) : { lines: [newLine("text", t("holo.pageN", { n: holo.pages.length + 1 }))], actions: [] };
    commit({ ...holo, pages: [...holo.pages.slice(0, page + 1), fresh, ...holo.pages.slice(page + 1)] });
    setPage(page + 1);
    setPart(null);
  };
  const removePage = () => {
    if (!holo || holo.pages.length < 2) return;
    commit({ ...holo, pages: holo.pages.filter((_, i) => i !== page) });
    setPage(Math.max(0, page - 1));
    setPart(null);
  };

  return (
    <div className="grid h-full min-h-0 grid-cols-[14rem_minmax(0,1fr)_19rem]">
      <aside data-tour="list" className="flex min-h-0 flex-col border-r">
        <PanelTitle
          actions={
            <>
              <PresetsIconButton category="holograms" />
              <IconButton title={t("holo.new")} onClick={() => setNewOpen(true)}>
                <Plus />
              </IconButton>
            </>
          }
        >
          {t("modes.holograms")}
        </PanelTitle>
        <ul className="max-h-48 overflow-y-auto p-1">
          {ids.map((id) => (
            <li key={id} className={cn("group flex h-8 items-center rounded-md", id === holo?.id ? "bg-primary/15" : "hover:bg-muted")}>
              <button type="button" className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 text-left outline-none" onClick={() => void open(id)}>
                <Trophy className="size-3.5 shrink-0 text-muted-foreground" />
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
                <IconButton title={t("holo.delete")} className="mr-0.5 size-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => setConfirmDelete(id)}>
                  <Trash2 />
                </IconButton>
              )}
            </li>
          ))}
        </ul>
        {holo && current && (
          <>
            <PanelTitle>{t("holo.lines")}</PanelTitle>
            <ul className="min-h-0 flex-1 overflow-y-auto p-1">
              <li>
                <button
                  type="button"
                  className={cn("flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left outline-none", part === null ? "bg-orange-400/20" : "hover:bg-muted")}
                  onClick={() => (setPlay(false), setPart(null))}
                >
                  <Pencil className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate text-xs">{t("holo.settings")}</span>
                </button>
              </li>
              {current.lines.map((line, index) => {
                const Icon = LINE_ICONS[line.kind];
                const label = line.kind === "text" ? stripLegacy(line.text) : line.kind === "icon" || line.kind === "entity" ? line.material.replace(/^minecraft:/, "") : line.skin;
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
                  <li key={index}>
                    <button
                      type="button"
                      className={cn("flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left outline-none", part?.line === index ? "bg-orange-400/20" : "hover:bg-muted")}
                      onClick={() => (setPlay(false), setPart({ line: index }))}
                    >
                      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate text-xs">{label.trim() || (line.kind === "text" && line.text.trim() ? "────────" : t("holo.blank"))}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="grid grid-cols-2 gap-1 border-t p-2">
              {(["text", "icon", "head", "smallHead", "entity"] as const).map((kind) => {
                const Icon = LINE_ICONS[kind];
                return (
                  <Button key={kind} size="sm" variant="outline" className={cn("h-7 justify-start", kind === "entity" && "col-span-2")} onClick={() => addLine(kind)}>
                    <Icon data-icon="inline-start" />
                    {t(`holo.kinds.${kind}`)}
                  </Button>
                );
              })}
            </div>
          </>
        )}
      </aside>

      <main className="flex min-h-0 min-w-0 flex-col">
        {holo ? (
          <>
            <div className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
              <IconButton title={`${t("pixel.undo")} (${formatHotkey("mod+z")})`} disabled={history.undo.length === 0} onClick={() => travel("undo")}>
                <Undo2 />
              </IconButton>
              <IconButton title={`${t("pixel.redo")} (${formatHotkey("mod+shift+z")})`} disabled={history.redo.length === 0} onClick={() => travel("redo")}>
                <Redo2 />
              </IconButton>
              <div className="mx-1 h-5 w-px bg-border" />
              <div data-tour="play" className="flex rounded-md border p-0.5">
                <button type="button" aria-pressed={!play} onClick={() => setPlay(false)} className={cn("flex h-6 items-center gap-1 rounded px-2 text-xs", !play ? "bg-primary/15" : "text-muted-foreground hover:bg-muted")}>
                  <Pencil className="size-3.5" />
                  {t("dialog.edit")}
                </button>
                <button
                  type="button"
                  aria-pressed={play}
                  title={`${t("dialog.play.title")} (P)`}
                  onClick={() => setPlay(true)}
                  className={cn("flex h-6 items-center gap-1 rounded px-2 text-xs", play ? "bg-primary/15" : "text-muted-foreground hover:bg-muted")}
                >
                  <Gamepad2 className="size-3.5" />
                  {t("dialog.play.title")}
                </button>
              </div>
              <div className="ml-1 flex items-center gap-1" role="group" aria-label={t("menu.play.world")}>
                {WORLDS.map((w) => (
                  <button
                    key={w}
                    type="button"
                    aria-pressed={world === w}
                    className={cn("h-7 rounded-md border px-2 text-xs", world === w ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted")}
                    onClick={() => setWorld(w)}
                  >
                    {t(`menu.play.worlds.${w}`)}
                  </button>
                ))}
              </div>
              <span className="ml-2 truncate font-mono text-xs text-muted-foreground">
                {holo.id} · {saved ? t("pixel.saved") : t("pixel.unsaved")}
              </span>
              <div className="flex-1" />
              <Button data-tour="export" size="sm" onClick={() => void runExport()}>
                <FileOutput data-icon="inline-start" />
                {t("menu.export")}
              </Button>
            </div>
            <div data-tour="pages" className="flex h-9 shrink-0 items-center gap-1 border-b px-2">
              <span className="mr-1 text-xs text-muted-foreground">{t("holo.pages")}</span>
              {holo.pages.map((_, i) => (
                <button
                  // biome-ignore lint/suspicious/noArrayIndexKey: pages are positional
                  key={i}
                  type="button"
                  aria-pressed={page === i}
                  onClick={() => (setPage(i), setPart(null))}
                  className={cn("h-6 min-w-6 rounded-md border px-1.5 font-mono text-xs", page === i ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted")}
                >
                  {i + 1}
                </button>
              ))}
              <IconButton title={t("holo.addPage")} onClick={() => addPage(false)}>
                <Plus />
              </IconButton>
              <IconButton title={t("holo.copyPage")} onClick={() => addPage(true)}>
                <Copy />
              </IconButton>
              <IconButton title={t("holo.removePage")} disabled={holo.pages.length < 2} onClick={removePage}>
                <Trash2 />
              </IconButton>
            </div>
            <div data-tour="stage" className="canvas-backdrop flex min-h-0 flex-1 flex-col">
              <HoloPreview hologram={holo} page={page} world={worldUrl} play={play} selected={part} onSelect={setPart} onPage={setPage} />
            </div>
          </>
        ) : (
          <div className="canvas-backdrop grid flex-1 place-items-center">
            {!loading && (
              <div className="max-w-sm rounded-xl border bg-card/90 p-6 text-center shadow-sm backdrop-blur">
                <p className="font-medium">{t("holo.emptyTitle")}</p>
                <p className="mt-1 text-sm text-muted-foreground">{t("holo.emptyText")}</p>
                <div className="mt-4 flex justify-center gap-2">
                  <Button onClick={() => setNewOpen(true)}>
                    <Plus data-icon="inline-start" />
                    {t("holo.new")}
                  </Button>
                  <PresetsButton category="holograms" />
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      <aside data-tour="inspector" className="min-h-0 overflow-y-auto border-l">{holo && <HoloInspector hologram={holo} page={page} part={part} onChange={commit} onSelect={setPart} />}</aside>

      <NewHoloDialog open={newOpen} taken={ids} onOpenChange={setNewOpen} onCreate={(h) => void create(h)} />
      <FilesExportDialog
        project={project.path}
        title={t("holo.exportTitle")}
        description={t("holo.exportHint")}
        dir="export"
        zipName={`${project.manifest.namespace}-holograms.zip`}
        commandsLabel={t("holo.commands")}
        result={exported}
        onClose={() => setExported(null)}
      />
    </div>
  );
}
