import { useApp } from "@/app/store";
import { useTypingMerge } from "@/lib/undo";
import { usePendingSave } from "@/lib/pending";
import { Box, CircleDot, FileOutput, Gamepad2, ListChecks, MessageSquare, MousePointerClick, Pencil, Plus, Redo2, SlidersHorizontal, SquareCheck, TextCursorInput, Trash2, Type, Undo2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { formatHotkey } from "@/app/commands";
import { Button } from "@/components/ui/button";
import { Dialog as UiDialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { drawWorld, type World, WORLDS } from "@/features/menu/world";
import { IconButton, PanelTitle } from "@/features/pixel/controls";
import { firstToOpen, PresetsButton, PresetsIconButton } from "@/features/presets/PresetButtons";
import { type DialogExportResult, type DialogPlugin, EngineError, exportDialogs, loadEngine } from "@/features/pixel/engine";
import { ignoreEditorKey } from "@/lib/hotkeys";
import { api, errorText, type ProjectInfo } from "@/lib/ipc";
import { slugify } from "@/lib/targets";
import { cn } from "@/lib/utils";
import { DialogExportDialog } from "./DialogExportDialog";
import { DialogInspector } from "./DialogInspector";
import { DialogPreview } from "./DialogPreview";
import { DIALOG_KINDS, DIALOGS_DIR, type Dialog, type DialogKind, type InputKind, newBody, newButton, newDialog, newInput, type Part, parseDialog, serializeDialog } from "./model";

const SAVE_DELAY_MS = 600;
const HISTORY_LIMIT = 100;
const isMac = navigator.platform.toLowerCase().includes("mac");
const dialogPath = (id: string) => `${DIALOGS_DIR}/${id}.json`;
const INPUT_ICONS: Record<InputKind, typeof Type> = { text: TextCursorInput, toggle: SquareCheck, choice: CircleDot, range: SlidersHorizontal };

function NewDialogDialog({ open, taken, onOpenChange, onCreate }: { open: boolean; taken: string[]; onOpenChange(open: boolean): void; onCreate(id: string, kind: DialogKind): void }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<DialogKind>("notice");
  useEffect(() => {
    if (open) setName("");
  }, [open]);
  const id = slugify(name, "");
  const exists = taken.includes(id);
  const valid = id.length > 0 && id.length <= 48 && !exists;
  return (
    <UiDialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) onCreate(id, kind);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("dialog.new")}</DialogTitle>
            <DialogDescription>{t("dialog.newHint")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="dialog-name">{t("newProject.name")}</Label>
            <Input id="dialog-name" autoFocus value={name} maxLength={48} placeholder="rules" onChange={(e) => setName(e.target.value)} />
            <p className={cn("font-mono text-xs", exists ? "text-destructive" : "text-muted-foreground")}>{exists ? t("pixel.nameTaken") : id ? dialogPath(id) : t("menu.idHint")}</p>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {DIALOG_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={cn("rounded-md border p-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring", kind === k ? "border-primary bg-primary/10" : "hover:bg-muted")}
              >
                <span className="block text-sm font-medium">{t(`dialog.kinds.${k}`)}</span>
                <span className="block text-[11px] leading-snug text-muted-foreground">{t(`dialog.kindHints.${k}`)}</span>
              </button>
            ))}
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
    </UiDialog>
  );
}

export function DialogEditor({ project }: { project: ProjectInfo }) {
  const { t } = useTranslation();
  const [ids, setIds] = useState<string[]>([]);
  const [others, setOthers] = useState<Map<string, Dialog>>(new Map());
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const openId = dialog?.id;
  useEffect(() => {
    if (openId) useApp.getState().rememberOpen("dialog", openId);
  }, [openId]);
  const [part, setPart] = useState<Part>(null);
  const [history, setHistory] = useState<{ undo: Dialog[]; redo: Dialog[] }>({ undo: [], redo: [] });
  const [saved, setSaved] = useState(true);
  const [loading, setLoading] = useState(true);
  const [newOpen, setNewOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [play, setPlay] = useState(false);
  const [world, setWorld] = useState<World>("day");
  const [exported, setExported] = useState<DialogExportResult | null>(null);
  const [plugin, setPlugin] = useState<DialogPlugin>(() => (project.manifest.targets.includes("dialogmaster") ? "dialogmaster" : "vanilla"));
  const worldUrl = useMemo(() => drawWorld(world), [world]);

  const live = useRef<{ dialog: Dialog | null; written: Dialog | null; timer: number }>({ dialog: null, written: null, timer: 0 });
  const fail = useCallback((e: unknown) => toast.error(e instanceof EngineError ? t(`pixel.errors.${e.key}`) : errorText(e)), [t]);

  const flush = useCallback(async () => {
    const state = live.current;
    window.clearTimeout(state.timer);
    const current = state.dialog;
    if (!current || current === state.written) return;
    try {
      await api.writeFile(project.path, dialogPath(current.id), serializeDialog(current));
      state.written = current;
      if (live.current.dialog === current) setSaved(true);
    } catch (e) {
      fail(e);
    }
  }, [project.path, fail]);
  usePendingSave(flush);

  const show = useCallback((next: Dialog | null) => {
    live.current.dialog = next;
    setDialog(next);
    if (next) setOthers((old) => new Map(old).set(next.id, next));
  }, []);

  const schedule = useCallback(() => {
    setSaved(false);
    window.clearTimeout(live.current.timer);
    live.current.timer = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  }, [flush]);

  const typingMerge = useTypingMerge();
  const commit = useCallback(
    (next: Dialog) => {
      const prev = live.current.dialog;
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
      const current = live.current.dialog;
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
    (loaded: Dialog) => {
      live.current.written = loaded;
      show(loaded);
      setHistory({ undo: [], redo: [] });
      setPart(null);
      setSaved(true);
    },
    [show],
  );

  const refresh = useCallback(async () => {
    const list = (await api.listFiles(project.path, DIALOGS_DIR))
      .filter((f) => f.name.endsWith(".json"))
      .map((f) => f.name.replace(/\.json$/, ""))
      .sort();
    setIds(list);
    return list;
  }, [project.path]);

  const open = useCallback(
    async (id: string) => {
      if (live.current.dialog?.id === id) return;
      try {
        await flush();
        adopt(parseDialog(await api.readFile(project.path, dialogPath(id)), id));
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
        const loaded = await Promise.all(list.map(async (id) => [id, parseDialog(await api.readFile(project.path, dialogPath(id)), id)] as const));
        if (cancelled) return;
        setOthers(new Map(loaded));
        const first = firstToOpen("dialog", list, (id) => id);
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
    // Once per mount; the parent remounts this per project.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const create = async (id: string, kind: DialogKind) => {
    try {
      await flush();
      const made = newDialog(id, kind);
      await api.writeFile(project.path, dialogPath(id), serializeDialog(made));
      adopt(made);
      setNewOpen(false);
      await refresh();
    } catch (e) {
      fail(e);
    }
  };

  const remove = async (id: string) => {
    try {
      if (live.current.dialog?.id === id) {
        window.clearTimeout(live.current.timer);
        live.current.written = null;
        show(null);
      }
      await api.deleteFile(project.path, dialogPath(id));
      setOthers((old) => {
        const next = new Map(old);
        next.delete(id);
        return next;
      });
      const list = await refresh();
      if (!live.current.dialog && list.length > 0) await open(list[0]);
    } catch (e) {
      fail(e);
    }
  };

  const runExport = async (to: DialogPlugin = plugin) => {
    try {
      await flush();
      await loadEngine();
      const all = await Promise.all(ids.map(async (id) => parseDialog(await api.readFile(project.path, dialogPath(id)), id)));
      setExported(exportDialogs(to, project.manifest.namespace, project.manifest.mcVersion, all));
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

  const addInput = (kind: InputKind) => {
    if (!dialog) return;
    commit({ ...dialog, inputs: [...dialog.inputs, { ...newInput(dialog, kind), label: t(`dialog.inputs.${kind}`) }] });
    setPart({ kind: "input", index: dialog.inputs.length });
  };

  const outline = (p: Part, icon: React.ReactNode, label: string) => {
    const on = JSON.stringify(p) === JSON.stringify(part);
    return (
      <li key={JSON.stringify(p)}>
        <button
          type="button"
          className={cn("flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left outline-none", on ? "bg-orange-400/20" : "hover:bg-muted")}
          onClick={() => {
            setPlay(false);
            setPart(p);
          }}
        >
          {icon}
          <span className="truncate text-xs">{label.replace(/[&§]([0-9a-fk-or]|#[0-9a-f]{6})/gi, "") || "—"}</span>
        </button>
      </li>
    );
  };
  const icon = (Icon: typeof Type) => <Icon className="size-3.5 shrink-0 text-muted-foreground" />;
  const otherIds = ids.filter((id) => id !== dialog?.id);

  return (
    <div className="grid h-full min-h-0 grid-cols-[14rem_minmax(0,1fr)_19rem]">
      <aside data-tour="list" className="flex min-h-0 flex-col border-r">
        <PanelTitle
          actions={
            <>
              <PresetsIconButton category="dialogs" />
              <IconButton title={t("dialog.new")} onClick={() => setNewOpen(true)}>
                <Plus />
              </IconButton>
            </>
          }
        >
          {t("modes.dialogs")}
        </PanelTitle>
        <ul className="max-h-48 overflow-y-auto p-1">
          {ids.map((id) => (
            <li key={id} className={cn("group flex h-8 items-center rounded-md", id === dialog?.id ? "bg-primary/15" : "hover:bg-muted")}>
              <button type="button" className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 text-left outline-none" onClick={() => void open(id)}>
                <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" />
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
                <IconButton title={t("dialog.delete")} className="mr-0.5 size-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => setConfirmDelete(id)}>
                  <Trash2 />
                </IconButton>
              )}
            </li>
          ))}
        </ul>
        {dialog && (
          <>
            <PanelTitle>{t("dialog.parts")}</PanelTitle>
            <ul className="min-h-0 flex-1 overflow-y-auto p-1">
              {outline(null, icon(Pencil), t("dialog.settings"))}
              {dialog.body.map((b, index) => outline({ kind: "body", index }, icon(b.kind === "item" ? Box : Type), b.text || b.material))}
              {dialog.inputs.map((i, index) => outline({ kind: "input", index }, icon(INPUT_ICONS[i.kind]), `${i.label || i.key} · $(${i.key})`))}
              {dialog.kind !== "list" && dialog.buttons.map((b, index) => outline({ kind: "button", index }, icon(MousePointerClick), b.label))}
              {dialog.kind === "list" && outline({ kind: "button", index: 0 }, icon(ListChecks), t("dialog.listButtons"))}
              {dialog.exit && outline({ kind: "exit" }, icon(MousePointerClick), dialog.exit.label)}
            </ul>
            <div className="grid grid-cols-2 gap-1 border-t p-2">
              <Button
                size="sm"
                variant="outline"
                className="h-7 justify-start"
                onClick={() => (commit({ ...dialog, body: [...dialog.body, newBody()] }), setPart({ kind: "body", index: dialog.body.length }))}
              >
                <Type data-icon="inline-start" />
                {t("dialog.bodyKinds.text")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 justify-start"
                onClick={() => (commit({ ...dialog, body: [...dialog.body, newBody("item")] }), setPart({ kind: "body", index: dialog.body.length }))}
              >
                <Box data-icon="inline-start" />
                {t("dialog.bodyKinds.item")}
              </Button>
              {(["text", "toggle", "choice", "range"] as const).map((kind) => {
                const Icon = INPUT_ICONS[kind];
                return (
                  <Button key={kind} size="sm" variant="outline" className="h-7 justify-start" onClick={() => addInput(kind)}>
                    <Icon data-icon="inline-start" />
                    {t(`dialog.inputs.${kind}`)}
                  </Button>
                );
              })}
              {dialog.kind === "multiAction" && (
                <Button
                  size="sm"
                  variant="outline"
                  className="col-span-2 h-7 justify-start"
                  onClick={() => (commit({ ...dialog, buttons: [...dialog.buttons, newButton()] }), setPart({ kind: "button", index: dialog.buttons.length }))}
                >
                  <MousePointerClick data-icon="inline-start" />
                  {t("dialog.addButton")}
                </Button>
              )}
            </div>
          </>
        )}
      </aside>

      <main className="flex min-h-0 min-w-0 flex-col">
        {dialog ? (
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
                {dialog.id} · {saved ? t("pixel.saved") : t("pixel.unsaved")}
              </span>
              <div className="flex-1" />
              <Button data-tour="export" size="sm" onClick={() => void runExport()}>
                <FileOutput data-icon="inline-start" />
                {t("menu.export")}
              </Button>
            </div>
            <div data-tour="stage" className="canvas-backdrop flex min-h-0 flex-1 flex-col">
              <DialogPreview
                dialog={dialog}
                all={others}
                world={worldUrl}
                play={play}
                selected={part}
                onSelect={setPart}
                onNavigate={(id) => void open(id)}
              />
            </div>
          </>
        ) : (
          <div className="canvas-backdrop grid flex-1 place-items-center">
            {!loading && (
              <div className="max-w-sm rounded-xl border bg-card/90 p-6 text-center shadow-sm backdrop-blur">
                <p className="font-medium">{t("dialog.emptyTitle")}</p>
                <p className="mt-1 text-sm text-muted-foreground">{t("dialog.emptyText")}</p>
                <div className="mt-4 flex justify-center gap-2">
                  <Button onClick={() => setNewOpen(true)}>
                    <Plus data-icon="inline-start" />
                    {t("dialog.new")}
                  </Button>
                  <PresetsButton category="dialogs" />
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      <aside data-tour="inspector" className="min-h-0 overflow-y-auto border-l">
        {dialog && <DialogInspector dialog={dialog} namespace={project.manifest.namespace} part={part} others={otherIds} onChange={commit} onSelect={setPart} />}
      </aside>

      <NewDialogDialog open={newOpen} taken={ids} onOpenChange={setNewOpen} onCreate={(id, kind) => void create(id, kind)} />
      <DialogExportDialog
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
