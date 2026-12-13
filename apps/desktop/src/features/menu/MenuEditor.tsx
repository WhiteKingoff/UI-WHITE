import { useTypingMerge } from "@/lib/undo";
import { usePendingSave } from "@/lib/pending";
import { ChevronDown, ChevronUp, ClipboardPaste, Copy, CopyPlus, FileInput, FileOutput, Gamepad2, LayoutGrid, Maximize, Minus, Plus, Redo2, Search, Trash2, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { formatHotkey } from "@/app/commands";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useApp } from "@/app/store";
import { IconButton, PanelTitle } from "@/features/pixel/controls";
import { firstToOpen, PresetsButton, PresetsIconButton } from "@/features/presets/PresetButtons";
import { DELIVERIES, type Delivery, EngineError, EXPORT_TARGET, type ExportResult, exportMenus, importDeluxeMenus, importGuiPack, loadEngine, MENU_PLUGINS, type MenuPlugin, spriteToPng } from "@/features/pixel/engine";
import { draggedKind, droppedAsset, installAsset } from "@/features/library/store";
import { ignoreEditorKey } from "@/lib/hotkeys";
import { api, errorText, type ProjectInfo } from "@/lib/ipc";
import { slugify } from "@/lib/targets";
import { cn } from "@/lib/utils";
import { restoreMcAssets } from "@/features/assets/mc";
import { restorePack } from "@/features/assets/pack";
import { ExportDialog } from "./ExportDialog";
import { ImportDialog, type ImportSummary } from "./ImportDialog";
import { loadSymbols } from "./symbols";
import { FlowPanel } from "./Flow";
import templates from "./templates.json";
import { ItemInspector, MenuSettings } from "./Inspector";
import { MenuCanvas } from "./MenuCanvas";
import { PlayMode } from "./PlayMode";
import { addState, clearSlot, type Item, itemsAt, type Menu, MENUS_DIR, moveSlot, moveState, newItem, isInvisibleItem, isPluginItem, newMenu, pluginItemId, nextFreeSlot, normalizeMenu, parseMenu, pasteItem, plainText, serializeMenu, setRows, toggleSlot, updateItem } from "./model";
import { ItemIcon, useHasIcon } from "@/features/assets/ItemIcon";
import { shortId } from "@/features/assets/mc";

const SAVE_DELAY_MS = 600;
const HISTORY_LIMIT = 100;
const isMac = navigator.platform.toLowerCase().includes("mac");
const menuPath = (id: string) => `${MENUS_DIR}/${id}.json`;
const stem = (file: string) => file.replace(/\.[^.]+$/, "");
/** Library assets the menu editor takes: a texture becomes the background, a menu joins the project. */
const MENU_DROPS = ["texture", "menu"] as const;

/** Starting points taken from real server menus (see scripts/scan-to-templates.mjs). */
const TEMPLATES = templates as unknown as { key: string; name: { ru: string; en: string }; menu: Menu }[];

/** Screen zoom steps for the menu canvas; "fit" picks the largest that fits. */
const ZOOMS = [0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2] as const;

/** A labelled icon button for the floating slot bar: the label shows from lg up. */
function PillButton({ label, keys, children, ...props }: React.ComponentProps<"button"> & { label: string; keys: string }) {
  return (
    <button
      type="button"
      title={`${label} (${keys})`}
      aria-label={label}
      className="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35 [&_svg]:size-3.5"
      {...props}
    >
      {children}
      <span className="hidden lg:inline">{label}</span>
    </button>
  );
}

function RowIcon({ material }: { material: string }) {
  const id = shortId(material);
  const has = useHasIcon(id);
  if (isInvisibleItem(material)) return <span className="size-4 shrink-0 rounded-sm border border-dashed border-sky-300/70" />;
  return has && !isPluginItem(material) ? <ItemIcon material={id} size={20} /> : <span className="size-4 rounded-sm bg-muted-foreground/40" />;
}

/** Every item of the menu as a list, as layers are in a drawing program: search, pick, see where it sits. */
function ItemList({
  menu,
  selected,
  shown,
  label,
  slotsOf,
  onPick,
}: {
  menu: Menu;
  selected: number | null;
  shown: string | null;
  label(item: Item): string;
  slotsOf(item: Item): number[];
  onPick(item: Item): void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const rows = [...menu.items]
    .sort((a, b) => Math.min(...a.slots) - Math.min(...b.slots) || a.priority - b.priority)
    .filter((i) => !q || label(i).toLowerCase().includes(q) || i.material.includes(q) || i.slots.some((s) => String(s) === q));
  return (
    <>
      <div className="relative shrink-0 px-2 pb-2">
        <Search className="pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("menu.itemSearch")} aria-label={t("menu.itemSearch")} className="h-8 pl-7 text-xs" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
        {rows.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs leading-snug text-muted-foreground">{menu.items.length === 0 ? t("menu.itemsEmpty") : t("menu.itemsNone")}</p>
        ) : (
          rows.map((i) => {
            const slots = slotsOf(i);
            const active = i.id === shown || (shown === null && selected !== null && i.slots.includes(selected));
            return (
              <button
                key={i.id}
                type="button"
                aria-pressed={active}
                onClick={() => onPick(i)}
                className={cn(
                  "flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active ? "bg-primary/15 text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <RowIcon material={i.material} />
                <span className="min-w-0 flex-1 truncate">{label(i)}</span>
                {i.view.length > 0 && <span title={t("menu.stateConditional")} className="size-1.5 shrink-0 rounded-full bg-amber-400" />}
                <span className="shrink-0 font-mono text-[10px] opacity-60">{slots.length > 1 ? `${slots[0]}+${slots.length - 1}` : slots[0]}</span>
              </button>
            );
          })
        )}
      </div>
    </>
  );
}

function NewMenuDialog({
  open,
  taken,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  taken: string[];
  onOpenChange(open: boolean): void;
  onCreate(id: string, title: string, template: Menu | null): void;
}) {
  const { t, i18n } = useTranslation();
  const [name, setName] = useState("");
  const [templateKey, setTemplateKey] = useState("");
  useEffect(() => {
    if (open) {
      setName("");
      setTemplateKey("");
    }
  }, [open]);
  const template = TEMPLATES.find((entry) => entry.key === templateKey) ?? null;
  // A template brings its own id and title, so the name may stay empty; keeping
  // the id keeps the links between templates working.
  const id = slugify(name, "") || (template?.menu.id ?? "");
  const exists = taken.includes(id);
  const valid = id.length > 0 && id.length <= 48 && !exists;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) onCreate(id, name.trim() || (template?.menu.title ?? id), template?.menu ?? null);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("menu.new")}</DialogTitle>
            <DialogDescription>{t("menu.newHint")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="menu-name">{t("newProject.name")}</Label>
            <Input
              id="menu-name"
              autoFocus
              value={name}
              maxLength={48}
              placeholder={template ? template.menu.title : "Daily rewards"}
              onChange={(e) => setName(e.target.value)}
            />
            <p className={cn("font-mono text-xs", exists ? "text-destructive" : "text-muted-foreground")}>
              {exists ? t("pixel.nameTaken") : id ? `${MENUS_DIR}/${id}.json · /${id}` : t("menu.idHint")}
            </p>
          </div>
          <div className="grid gap-1.5">
            <Label>{t("menu.template")}</Label>
            <div className="flex flex-wrap gap-1.5">
              {[null, ...TEMPLATES].map((entry) => (
                <button
                  key={entry?.key ?? ""}
                  type="button"
                  aria-pressed={(entry?.key ?? "") === templateKey}
                  title={entry ? t("menu.templateInfo", { rows: entry.menu.rows, count: entry.menu.items.length }) : undefined}
                  onClick={() => setTemplateKey(entry?.key ?? "")}
                  className={cn(
                    "h-7 rounded-md border px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    (entry?.key ?? "") === templateKey ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {entry ? (i18n.language.startsWith("ru") ? entry.name.ru : entry.name.en) : t("menu.templateNone")}
                </button>
              ))}
            </div>
            {template && <p className="text-[11px] leading-snug text-muted-foreground">{t("menu.templateHint")}</p>}
            <button
              type="button"
              className="justify-self-start text-xs text-primary underline-offset-2 outline-none hover:underline focus-visible:underline"
              onClick={() => {
                onOpenChange(false);
                useApp.getState().openPresets("menus");
              }}
            >
              {t("presets.moreMenus")}
            </button>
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

export function MenuEditor({ project, view = "design" }: { project: ProjectInfo; view?: "design" | "flow" }) {
  const { t } = useTranslation();
  const flow = view === "flow";
  const [ids, setIds] = useState<string[]>([]);
  const [textures, setTextures] = useState<string[]>([]);
  const [menu, setMenu] = useState<Menu | null>(null);
  const openId = menu?.id;
  useEffect(() => {
    if (openId) useApp.getState().rememberOpen("menu", openId);
  }, [openId]);
  const [selected, setSelected] = useState<number | null>(null);
  /** Which state of the selected slot is being edited and shown. */
  const [stateId, setStateId] = useState<string | null>(null);
  const [history, setHistory] = useState<{ undo: Menu[]; redo: Menu[] }>({ undo: [], redo: [] });
  const [saved, setSaved] = useState(true);
  const [loading, setLoading] = useState(true);
  const [newOpen, setNewOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [background, setBackground] = useState<string | null>(null);
  const [exported, setExported] = useState<ExportResult | null>(null);
  const [imported, setImported] = useState<ImportSummary | null>(null);
  /** The play window is open over the editor. */
  const [playing, setPlaying] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    void restoreMcAssets();
    void restorePack();
  }, []);
  // Start from the pack plugin chosen for the project, if any.
  const [delivery, setDelivery] = useState<Delivery>(() => DELIVERIES.find((d) => project.manifest.targets.includes(d)) ?? "vanilla");
  // Likewise the menu plugin: the first one the project targets.
  const [plugin, setPlugin] = useState<MenuPlugin>(() => MENU_PLUGINS.find((p) => project.manifest.targets.includes(p)) ?? "deluxemenus");

  // What is on screen vs. what is on disk; a ref so saving never races with typing.
  const live = useRef<{ menu: Menu | null; written: Menu | null; timer: number }>({ menu: null, written: null, timer: 0 });
  const fail = useCallback((e: unknown) => toast.error(e instanceof EngineError ? t(`pixel.errors.${e.key}`) : errorText(e)), [t]);

  // Saves run one after another, so an older version can never land after a newer one.
  const saving = useRef<Promise<boolean>>(Promise.resolve(true));
  /** Writes the open menu if it changed; resolves to false when the write failed. */
  const flush = useCallback((): Promise<boolean> => {
    const run = async () => {
      const state = live.current;
      window.clearTimeout(state.timer);
      const current = state.menu;
      if (!current || current === state.written) return true;
      try {
        await api.writeFile(project.path, menuPath(current.id), serializeMenu(current));
        state.written = current;
        if (live.current.menu === current) setSaved(true);
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    };
    saving.current = saving.current.then(run, run);
    return saving.current;
  }, [project.path, fail]);
  usePendingSave(flush);

  const show = useCallback((next: Menu | null) => {
    live.current.menu = next;
    setMenu(next);
  }, []);

  const scheduleSave = useCallback(() => {
    setSaved(false);
    window.clearTimeout(live.current.timer);
    live.current.timer = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  }, [flush]);

  // Typing in a field is one undo step, not one per letter.
  const typingMerge = useTypingMerge();
  /** Applies an edit: undoable, autosaved. */
  const commit = useCallback(
    (next: Menu) => {
      const prev = live.current.menu;
      if (!prev || next === prev) return;
      if (typingMerge()) setHistory((h) => ({ ...h, redo: [] }));
      else setHistory((h) => ({ undo: [...h.undo.slice(-HISTORY_LIMIT + 1), prev], redo: [] }));
      show(next);
      scheduleSave();
    },
    [show, scheduleSave, typingMerge],
  );

  const travel = useCallback(
    (direction: "undo" | "redo") => {
      const current = live.current.menu;
      const other = direction === "undo" ? "redo" : "undo";
      const stack = history[direction];
      if (!current || stack.length === 0) return;
      setHistory({ ...history, [direction]: stack.slice(0, -1), [other]: [...history[other], current] });
      show(stack[stack.length - 1]);
      scheduleSave();
    },
    [history, show, scheduleSave],
  );

  /** Menu ids, most recently edited first. */
  const refresh = useCallback(async () => {
    const list = (await api.listFiles(project.path, MENUS_DIR)).filter((f) => f.name.endsWith(".json")).map((f) => stem(f.name));
    setIds([...list].sort());
    return list;
  }, [project.path]);

  const adopt = useCallback(
    (loaded: Menu) => {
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
      if (live.current.menu?.id === id) return;
      try {
        // A menu that could not be saved stays open rather than losing its edits.
        if (!(await flush())) return;
        adopt(parseMenu(await api.readFile(project.path, menuPath(id)), id));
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
        const [list, sprites] = await Promise.all([refresh(), api.listFiles(project.path, "sprites/textures")]);
        if (cancelled) return;
        setTextures(
          sprites
            .filter((f) => f.name.toLowerCase().endsWith(".nxs"))
            .map((f) => stem(f.name))
            .sort(),
        );
        const first = firstToOpen("menu", list, (id) => id);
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

  // Background texture → image URL.
  const backgroundName = menu?.background ?? null;
  useEffect(() => {
    if (!backgroundName) {
      setBackground(null);
      return;
    }
    let url: string | null = null;
    let cancelled = false;
    (async () => {
      try {
        await loadEngine();
        const png = spriteToPng(await api.readFile(project.path, `sprites/textures/${backgroundName}.nxs`));
        if (cancelled) return;
        url = URL.createObjectURL(new Blob([png.slice()], { type: "image/png" }));
        setBackground(url);
      } catch {
        // A missing texture falls back to the vanilla look; the inspector still shows its name.
        if (!cancelled) setBackground(null);
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [backgroundName, project.path]);

  const create = async (id: string, title: string, template: Menu | null) => {
    try {
      if (!(await flush())) return;
      const created = template ? normalizeMenu({ ...structuredClone(template), title, command: id }, id) : newMenu(id, title);
      await api.writeFile(project.path, menuPath(id), serializeMenu(created));
      adopt(created);
      setNewOpen(false);
      await refresh();
    } catch (e) {
      fail(e);
    }
  };

  const listTextures = async () => {
    const sprites = await api.listFiles(project.path, "sprites/textures");
    setTextures(
      sprites
        .filter((f) => f.name.toLowerCase().endsWith(".nxs"))
        .map((f) => stem(f.name))
        .sort(),
    );
  };

  /** A texture from the library becomes the open menu's background; a menu is added and opened. */
  const dropAsset = async (e: React.DragEvent) => {
    const found = droppedAsset(e, MENU_DROPS);
    if (!found) return;
    try {
      await flush();
      await loadEngine();
      const name = await installAsset(project.path, found.pack, found.asset);
      await listTextures();
      if (found.asset.kind === "texture") {
        const current = live.current.menu;
        if (current) commit({ ...current, background: name });
      } else {
        await refresh();
        await open(name);
      }
      toast.success(t("library.dropped", { name }));
    } catch (err) {
      fail(err);
    }
  };

  /**
   * Brings menus into the project as new ones; nothing existing is replaced.
   * `.yml` files are DeluxeMenus menus; a `.zip` is a GUI pack, whose
   * backgrounds become textures placed behind their menus.
   */
  const importFiles = async (files: File[]) => {
    if (files.length === 0) return;
    try {
      await flush();
      await loadEngine();
      const zips = files.filter((f) => f.name.toLowerCase().endsWith(".zip"));
      const ymls = files.filter((f) => !zips.includes(f));
      const summary: ImportSummary = { menus: [], warnings: [], failed: [], textures: [], flavours: [] };
      const takenMenus = [...ids];
      const takenTextures = [...textures];
      // The copy of a pack made for the plugin this project delivers through, when it has one.
      const prefer = delivery === "vanilla" ? null : delivery;
      for (const zip of zips) {
        const pack = importGuiPack(new Uint8Array(await zip.arrayBuffer()), { menus: takenMenus, textures: takenTextures, prefer });
        for (const tex of pack.textures) {
          await api.writeFile(project.path, `sprites/textures/${tex.name}.nxs`, tex.nxs);
          takenTextures.push(tex.name);
          summary.textures?.push(tex.name);
        }
        if (pack.menus.length > 0 && !summary.flavours?.includes(pack.flavour)) summary.flavours?.push(pack.flavour);
        summary.menus.push(...pack.menus);
        summary.warnings.push(...pack.warnings);
        summary.failed.push(...pack.failed);
        takenMenus.push(...pack.menus.map((m) => m.id));
      }
      if (ymls.length > 0) {
        const texts = await Promise.all(ymls.map(async (f) => ({ name: f.name, text: await f.text() })));
        const result = importDeluxeMenus(texts, takenMenus);
        summary.menus.push(...result.menus);
        summary.warnings.push(...result.warnings);
        summary.failed.push(...result.failed);
      }
      const menus = summary.menus.map((raw) => normalizeMenu(raw as Partial<Menu>, raw.id));
      for (const m of menus) await api.writeFile(project.path, menuPath(m.id), serializeMenu(m));
      await listTextures();
      await refresh();
      if (menus.length > 0) adopt(menus[0]);
      setImported(summary);
    } catch (e) {
      fail(e);
    }
  };

  const remove = async (id: string) => {
    try {
      if (live.current.menu?.id === id) {
        window.clearTimeout(live.current.timer);
        live.current.written = null;
        show(null);
      }
      await api.deleteFile(project.path, menuPath(id));
      const list = await refresh();
      if (!live.current.menu && list.length > 0) await open(list[0]);
    } catch (e) {
      fail(e);
    }
  };

  /** Exports every menu; resolves to false when it failed (the error is shown). */
  const runExport = async (how: Delivery = delivery, to: MenuPlugin = plugin): Promise<boolean> => {
    try {
      await flush();
      await loadEngine();
      const menus = await Promise.all(ids.map(async (id) => parseMenu(await api.readFile(project.path, menuPath(id)), id)));
      const names = [...new Set(menus.map((m) => m.background).filter((n): n is string => !!n))];
      // A texture that no longer exists is simply not passed; the exporter reports it.
      const loaded = await Promise.all(
        names.map((name) =>
          api.readFile(project.path, `sprites/textures/${name}.nxs`).then(
            (nxs) => ({ name, nxs }),
            () => null,
          ),
        ),
      );
      const { name, namespace, mcVersion, codepointStart } = project.manifest;
      setExported(
        exportMenus(
          EXPORT_TARGET[to],
          how,
          { name, namespace, mcVersion, codepointStart },
          menus,
          loaded.filter((t) => t !== null),
          await loadSymbols(project),
        ),
      );
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  };

  const states = menu && selected !== null ? itemsAt(menu, selected) : [];
  const item: Item | undefined = states.find((i) => i.id === stateId) ?? states[0];

  /** The actions strip under the canvas is open. */
  const [actionsOpen, setActionsOpen] = useState(true);
  /** A copied item, kept across menus so it can be pasted into another one. */
  const clipboard = useRef<Item | null>(null);
  const [, setClipboardTick] = useState(0);

  const pickItem = (picked: Item) => {
    setSelected(Math.min(...picked.slots));
    setStateId(picked.id);
  };
  const addAtSelected = () => {
    const current = live.current.menu;
    if (!current || selected === null) return;
    commit({ ...current, items: [...current.items, newItem(current, selected)] });
  };
  const copySelected = () => {
    if (!item) return;
    clipboard.current = structuredClone(item);
    setClipboardTick((n) => n + 1);
    toast.success(t("menu.copied"));
  };
  const pasteSelected = () => {
    const current = live.current.menu;
    if (!current || selected === null || !clipboard.current) return;
    commit(pasteItem(current, selected, clipboard.current));
    setStateId(null);
  };
  /** A copy of the selected item in the next free slot, which becomes selected. */
  const duplicateSelected = () => {
    const current = live.current.menu;
    if (!current || selected === null || !item) return;
    const to = nextFreeSlot(current, selected);
    if (to === null) {
      toast.error(t("menu.full"));
      return;
    }
    commit(pasteItem(current, to, item));
    setSelected(to);
    setStateId(null);
  };

  // Canvas zoom: fits the stage until the user picks a level.
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const [manualZoom, setManualZoom] = useState<number | null>(null);
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const c = canvasRef.current;
      const st = stageRef.current;
      if (c) setNatural({ w: c.offsetWidth, h: c.offsetHeight });
      if (st) setStage({ w: st.clientWidth, h: st.clientHeight });
    });
    if (canvasRef.current) observer.observe(canvasRef.current);
    if (stageRef.current) observer.observe(stageRef.current);
    return () => observer.disconnect();
  }, [menu !== null]);
  // Fit leaves room for the padding and the slot bar; it never blows the window up past 1:1.
  const fit = natural.w > 0 && stage.w > 0 ? Math.max(0.35, Math.min(1, (stage.w - 48) / natural.w, (stage.h - 80) / natural.h)) : 1;
  const zoom = manualZoom ?? fit;
  const stepZoom = (dir: 1 | -1) => {
    const next = dir > 0 ? ZOOMS.find((z) => z > zoom + 0.001) : [...ZOOMS].reverse().find((z) => z < zoom - 0.001);
    if (next !== undefined) setManualZoom(next);
  };
  // Ctrl+wheel zooms the canvas, as in a web editor.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      stepZoomRef.current(e.deltaY < 0 ? 1 : -1);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [menu !== null]);
  const stepZoomRef = useRef(stepZoom);
  stepZoomRef.current = stepZoom;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (ignoreEditorKey(e, mod)) return;
      const current = live.current.menu;
      if (!current || playing) return;
      if (e.code === "F5") setPlaying(true);
      else if (mod && e.code === "KeyZ") travel(e.shiftKey ? "redo" : "undo");
      else if (mod && e.code === "KeyY") travel("redo");
      else if (mod && e.code === "KeyS") void flush();
      else if (!mod && (e.code === "Delete" || e.code === "Backspace") && selected !== null && itemsAt(current, selected).length > 0) commit(clearSlot(current, selected));
      else if (!mod && e.code === "Escape") setSelected(null);
      else if (mod && e.code === "KeyC" && item) copySelected();
      else if (mod && e.code === "KeyV" && selected !== null && clipboard.current) pasteSelected();
      else if (mod && e.code === "KeyD" && item) duplicateSelected();
      else if (mod && e.code === "Digit0") setManualZoom(null);
      else if (!mod && (e.code === "Enter" || e.code === "NumpadEnter") && selected !== null && !item) addAtSelected();
      else if (!mod && !e.shiftKey && e.code.startsWith("Arrow") && selected !== null) {
        // Arrows walk the slots, as a cursor does in a grid.
        const size = current.rows * 9;
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -9, ArrowDown: 9 }[e.code] ?? 0;
        const to = selected + step;
        if (to < 0 || to >= size) return;
        setSelected(to);
        setStateId(null);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  useEffect(() => {
    if (!confirmDelete) return;
    const timer = window.setTimeout(() => setConfirmDelete(null), 2500);
    return () => window.clearTimeout(timer);
  }, [confirmDelete]);

  // The selected slot's item, as a row in the item list and in the actions panel.
  const slotsOf = (i: Item) => [...i.slots].sort((a, b) => a - b);
  const addItem = () => {
    const current = live.current.menu;
    if (!current) return;
    const at = selected !== null && itemsAt(current, selected).length === 0 ? selected : nextFreeSlot(current, selected ?? -1);
    if (at === null) {
      toast.error(t("menu.full"));
      return;
    }
    commit({ ...current, items: [...current.items, newItem(current, at)] });
    setSelected(at);
    setStateId(null);
  };
  const itemLabel = (i: Item) => plainText(i.name) || (isPluginItem(i.material) ? pluginItemId(i.material) : shortId(i.material));

  return (
    <div className={cn("grid h-full min-h-0", flow ? "grid-cols-[13rem_minmax(0,1fr)]" : "grid-cols-[13rem_minmax(0,1fr)_19rem]")}>
      <aside data-tour="list" className="flex min-h-0 flex-col border-r">
        <PanelTitle
          actions={
            menu && (
              <IconButton title={`${t("menu.addItem")} (Enter)`} onClick={addItem}>
                <Plus />
              </IconButton>
            )
          }
        >
          {t("menu.items")}
        </PanelTitle>
        {menu && <ItemList menu={menu} selected={selected} shown={item?.id ?? null} label={itemLabel} slotsOf={slotsOf} onPick={pickItem} />}
      </aside>

      <main
        className="flex min-h-0 min-w-0 flex-col"
        onDragOver={(e) => {
          const kind = draggedKind(e, MENU_DROPS);
          // A texture needs a menu to sit behind.
          if (!kind || (kind === "texture" && !menu)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDrop={(e) => {
          if (!draggedKind(e, MENU_DROPS)) return;
          e.preventDefault();
          void dropAsset(e);
        }}
      >
        {/* Menus as tabs, as screens are in a web editor; the open one's commands on the right. */}
        <div data-tour="menuTabs" className="flex h-10 shrink-0 items-center gap-1 border-b pr-2">
          <div role="tablist" aria-label={t("modes.menus")} className="flex h-full min-w-0 flex-1 items-end gap-0.5 overflow-x-auto pl-1 [scrollbar-width:none]">
            {ids.map((id) => (
              <div
                key={id}
                className={cn(
                  "group flex h-8 shrink-0 items-center rounded-t-md border border-b-0",
                  id === menu?.id ? "bg-background text-foreground" : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                <button type="button" role="tab" aria-selected={id === menu?.id} className="flex h-full items-center gap-1.5 pr-0.5 pl-2 font-mono text-xs outline-none xl:pr-1 xl:pl-2.5" onClick={() => void open(id)}>
                  <LayoutGrid className="hidden size-3.5 shrink-0 opacity-70 xl:block" />
                  {id}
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
                  <button
                    type="button"
                    title={t("menu.delete")}
                    aria-label={t("menu.delete")}
                    className="mr-1 grid size-5 place-items-center rounded opacity-0 outline-none group-hover:opacity-70 hover:bg-muted hover:!opacity-100 focus-visible:opacity-100"
                    onClick={() => setConfirmDelete(id)}
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
          {/* Outside the scrolling tabs, so they stay in reach however many menus there are. */}
          <IconButton title={t("menu.new")} onClick={() => setNewOpen(true)}>
            <Plus />
          </IconButton>
          <span className="hidden xl:contents">
            <PresetsIconButton category="menus" />
          </span>
          <IconButton title={t("menu.import.button")} onClick={() => importInput.current?.click()}>
            <FileInput />
          </IconButton>
          <span className="mx-1 h-5 w-px shrink-0 bg-border" />
          {menu && (
            <>
              <IconButton title={`${t("pixel.undo")} (${formatHotkey("mod+z")})`} disabled={history.undo.length === 0} onClick={() => travel("undo")}>
                <Undo2 />
              </IconButton>
              <IconButton title={`${t("pixel.redo")} (${formatHotkey("mod+shift+z")})`} disabled={history.redo.length === 0} onClick={() => travel("redo")}>
                <Redo2 />
              </IconButton>
              <Button data-tour="play" size="sm" variant="outline" className="ml-1" title={`${t("menu.play.open")} (F5)`} onClick={() => setPlaying(true)}>
                <Gamepad2 data-icon="inline-start" />
                <span className="hidden xl:inline">{t("menu.play.open")}</span>
              </Button>
              <Button data-tour="export" size="sm" onClick={() => void runExport()}>
                <FileOutput data-icon="inline-start" />
                {t("menu.export")}
              </Button>
            </>
          )}
        </div>

        {menu ? (
          <>
            <div className="relative min-h-0 flex-1">
              <div ref={stageRef} data-tour="stage" className="canvas-backdrop absolute inset-0 overflow-auto">
                <div className="grid min-h-full min-w-full place-items-center px-6 pt-12 pb-8" onPointerDown={(e) => e.target === e.currentTarget && setSelected(null)}>
                  <div style={{ width: natural.w * zoom, height: natural.h * zoom }}>
                    <div ref={canvasRef} className="flow-root w-max origin-top-left" style={{ transform: `scale(${zoom})` }}>
                      <MenuCanvas
                        menu={menu}
                        background={background}
                        selected={selected}
                        shown={item?.id ?? null}
                        accent={flow}
                        zoom={zoom}
                        onSelect={setSelected}
                        onCreate={(slot) => {
                          commit({ ...menu, items: [...menu.items, newItem(menu, slot)] });
                          setSelected(slot);
                        }}
                        onMove={(from, to) => commit(moveSlot(menu, from, to))}
                        onToggle={(slot) => item && commit(toggleSlot(menu, item.id, slot))}
                        onBackgroundMove={(x, y) => commit({ ...menu, backgroundX: x, backgroundY: y })}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* What can be done with the selected slot, in reach without a right click. */}
              {selected !== null && (
                <div className="absolute top-2 left-1/2 z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border bg-card/95 p-1 shadow-md backdrop-blur">
                  <span className="px-2 font-mono text-xs whitespace-nowrap text-muted-foreground">{t("menu.slotLabel", { slot: selected })}</span>
                  {item ? (
                    <>
                      <PillButton label={t("menu.copy")} keys={formatHotkey("mod+c")} onClick={copySelected}>
                        <Copy />
                      </PillButton>
                      <PillButton label={t("menu.duplicate")} keys={formatHotkey("mod+d")} onClick={duplicateSelected}>
                        <CopyPlus />
                      </PillButton>
                    </>
                  ) : (
                    <PillButton label={t("menu.addHere")} keys="Enter" onClick={addAtSelected}>
                      <Plus />
                    </PillButton>
                  )}
                  <PillButton label={t("menu.paste")} keys={formatHotkey("mod+v")} disabled={!clipboard.current} onClick={pasteSelected}>
                    <ClipboardPaste />
                  </PillButton>
                  {item && (
                    <PillButton label={t("menu.clear")} keys="Del" onClick={() => commit(clearSlot(menu, selected))}>
                      <Trash2 />
                    </PillButton>
                  )}
                </div>
              )}

              <span className="pointer-events-none absolute bottom-2 left-2 rounded-md border bg-card/90 px-2 py-1 font-mono text-[11px] text-muted-foreground backdrop-blur">
                <span className="text-foreground">{menu.id}</span> · {menu.rows * 9} · {saved ? t("pixel.saved") : t("pixel.unsaved")}
              </span>
              <div className="absolute right-2 bottom-2 flex items-center gap-0.5 rounded-md border bg-card/90 p-0.5 backdrop-blur [&>button]:size-6">
                <IconButton title={t("pixel.zoomOut")} onClick={() => stepZoom(-1)}>
                  <Minus />
                </IconButton>
                <span className="w-11 text-center font-mono text-[11px] text-muted-foreground">{Math.round(zoom * 100)}%</span>
                <IconButton title={t("pixel.zoomIn")} onClick={() => stepZoom(1)}>
                  <Plus />
                </IconButton>
                <IconButton title={`${t("pixel.fit")} (${formatHotkey("mod+0")})`} active={manualZoom === null} onClick={() => setManualZoom(null)}>
                  <Maximize />
                </IconButton>
              </div>
            </div>

            {/* What clicks do, under the canvas, as a web editor's logic tab. */}
            <div className={cn("flex min-h-0 shrink-0 flex-col", actionsOpen ? (flow ? "h-[min(22rem,48%)]" : "h-[min(15rem,36%)]") : "h-10")}>
              <FlowPanel
                row
                collapsed={!actionsOpen}
                menu={menu}
                item={item}
                states={states}
                menus={ids.filter((id) => id !== menu.id)}
                onItem={(patch) => item && commit(updateItem(menu, item.id, patch))}
                onMenu={(patch) => commit({ ...menu, ...patch })}
                onState={setStateId}
                onAddState={() => {
                  if (!item) return;
                  const added = addState(menu, item);
                  commit(added.menu);
                  setStateId(added.id);
                }}
                extra={
                  <div className="flex shrink-0 items-center gap-1">
                    {item && selected !== null && (
                      <span className="hidden max-w-56 truncate text-xs text-muted-foreground xl:inline">{t("menu.actionsFor", { name: itemLabel(item), slot: selected })}</span>
                    )}
                    <IconButton title={actionsOpen ? t("menu.actionsHide") : t("menu.actionsShow")} onClick={() => setActionsOpen((v) => !v)}>
                      {actionsOpen ? <ChevronDown /> : <ChevronUp />}
                    </IconButton>
                  </div>
                }
              />
            </div>
          </>
        ) : (
          <div className="canvas-backdrop grid flex-1 place-items-center">
            {!loading && (
              <div className="max-w-sm rounded-xl border bg-card/90 p-6 text-center shadow-sm backdrop-blur">
                <p className="font-medium">{t("menu.emptyTitle")}</p>
                <p className="mt-1 text-sm text-muted-foreground">{t("menu.emptyText")}</p>
                <div className="mt-4 flex justify-center gap-2">
                  <Button onClick={() => setNewOpen(true)}>
                    <Plus data-icon="inline-start" />
                    {t("menu.new")}
                  </Button>
                  <PresetsButton category="menus" />
                  <Button variant="outline" onClick={() => importInput.current?.click()}>
                    <FileInput data-icon="inline-start" />
                    {t("menu.import.short")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {!flow && (
      <aside data-tour="inspector" className="min-h-0 overflow-y-auto border-l">
        {menu &&
          (item ? (
            <ItemInspector
              key={item.id}
              item={item}
              states={states}
              onState={setStateId}
              onAddState={() => {
                const added = addState(menu, item);
                commit(added.menu);
                setStateId(added.id);
              }}
              onMoveState={(step, toEnd) => selected !== null && commit(moveState(menu, selected, item.id, step, toEnd))}
              onChange={(patch) => commit(updateItem(menu, item.id, patch))}
              onDelete={() => commit({ ...menu, items: menu.items.filter((i) => i.id !== item.id) })}
            />
          ) : (
            <>
              {selected !== null && (
                <div className="border-b p-3">
                  <Button className="w-full" variant="outline" onClick={addAtSelected}>
                    <Plus data-icon="inline-start" />
                    {t("menu.itemAdd", { slot: selected })}
                  </Button>
                </div>
              )}
              <MenuSettings
                menu={menu}
                textures={textures}
                onChange={(patch) => commit({ ...menu, ...patch })}
                onRows={(rows) => commit(setRows(menu, rows))}
              />
              <p className="px-3 pb-3 text-[11px] leading-snug text-muted-foreground">{t("menu.canvasHint")}</p>
            </>
          ))}
      </aside>
      )}

      {playing && menu && <PlayMode project={project} start={menu} ids={ids} onClose={() => setPlaying(false)} />}
      <NewMenuDialog open={newOpen} taken={ids} onOpenChange={setNewOpen} onCreate={(id, title, template) => void create(id, title, template)} />
      <ExportDialog
        project={project.path}
        result={exported}
        delivery={delivery}
        onDelivery={(next) => {
          // Switch only once the files for it exist: never show one target's files under another.
          void runExport(next).then((ok) => ok && setDelivery(next));
        }}
        plugin={plugin}
        onPlugin={(next) => {
          void runExport(delivery, next).then((ok) => ok && setPlugin(next));
        }}
        onClose={() => setExported(null)}
      />
      <ImportDialog
        result={imported}
        onOpen={(id) => {
          setImported(null);
          void open(id);
        }}
        onClose={() => setImported(null)}
      />
      <input
        ref={importInput}
        type="file"
        accept=".yml,.yaml,.zip"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          void importFiles(files);
        }}
      />
    </div>
  );
}
