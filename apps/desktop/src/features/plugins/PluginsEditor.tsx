import { usePendingSave } from "@/lib/pending";
import { Code2, Download, FileCog, Plus, Redo2, SlidersHorizontal, Trash2, Undo2, Upload } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { formatHotkey } from "@/app/commands";
import { selectClass } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MENUS_DIR } from "@/features/menu/model";
import { type ConfigEntry, configOutline, configSet, EngineError, loadEngine } from "@/features/pixel/engine";
import { IconButton, PanelTitle } from "@/features/pixel/controls";
import { ignoreEditorKey } from "@/lib/hotkeys";
import { api, errorText, type ProjectInfo } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { ConfigForm } from "./ConfigForm";
import {
  type ConfigRef,
  configPath,
  detectSchema,
  INDEX_PATH,
  parseIndex,
  pick,
  SCHEMAS,
  sameRef,
  schemaFor,
  serializeIndex,
  validFileName,
  validPluginName,
} from "./model";

const SAVE_DELAY_MS = 600;
const TYPING_MERGE_MS = 1000;
const HISTORY_LIMIT = 100;
const OTHER = "__other__";
const isMac = navigator.platform.toLowerCase().includes("mac");
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes).replace(/^﻿/, "");

interface Draft {
  text: string;
  /** File name it came from, if any. */
  source: string;
}

function AddConfigDialog({
  open,
  draft,
  taken,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  draft: Draft | null;
  taken: ConfigRef[];
  onOpenChange(open: boolean): void;
  onCreate(ref: ConfigRef, text: string): void;
}) {
  const { t, i18n } = useTranslation();
  const [plugin, setPlugin] = useState(SCHEMAS[0].plugin);
  const [custom, setCustom] = useState("");
  const [file, setFile] = useState("config.yml");
  const [text, setText] = useState("");
  const [source, setSource] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const adopt = useCallback(async (d: Draft) => {
    setText(d.text);
    setSource(d.source);
    if (d.source && validFileName(d.source)) setFile(d.source);
    await loadEngine();
    const found = detectSchema(configOutline(d.text));
    if (found) {
      setPlugin(found.plugin);
      setFile(found.file);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setPlugin(SCHEMAS[0].plugin);
    setCustom("");
    setFile("config.yml");
    setText("");
    setSource("");
    if (draft) void adopt(draft);
  }, [open, draft, adopt]);

  const name = plugin === OTHER ? custom.trim() : plugin;
  const ref = { plugin: name, file: file.trim() };
  const exists = taken.some((r) => sameRef(r, ref));
  const valid = validPluginName(name) && validFileName(ref.file) && !exists;
  const schema = plugin === OTHER ? null : SCHEMAS.find((s) => s.plugin === plugin);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) onCreate(ref, text);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("plugins.add")}</DialogTitle>
            <DialogDescription>{t("plugins.addHint")}</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-[minmax(0,1fr)_10rem] gap-2">
            <label className="grid gap-1">
              <span className="text-xs text-muted-foreground">{t("plugins.plugin")}</span>
              <select
                className={selectClass}
                value={plugin}
                onChange={(e) => {
                  setPlugin(e.target.value);
                  const s = SCHEMAS.find((x) => x.plugin === e.target.value);
                  if (s) setFile(s.file);
                }}
              >
                {SCHEMAS.map((s) => (
                  <option key={s.plugin} value={s.plugin}>
                    {s.plugin}
                  </option>
                ))}
                <option value={OTHER}>{t("plugins.otherPlugin")}</option>
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-xs text-muted-foreground">{t("plugins.file")}</span>
              <Input className="h-8 font-mono text-xs" value={file} onChange={(e) => setFile(e.target.value)} />
            </label>
          </div>
          {plugin === OTHER && (
            <div className="grid gap-1">
              <Label htmlFor="plugin-name">{t("plugins.pluginFolder")}</Label>
              <Input id="plugin-name" className="h-8" placeholder="TAB" value={custom} onChange={(e) => setCustom(e.target.value)} />
              <span className="text-[11px] text-muted-foreground">{t("plugins.pluginFolderHint")}</span>
            </div>
          )}
          {schema && <p className="-mt-2 text-xs text-muted-foreground">{pick(schema.about, i18n.language)}</p>}
          <div className="grid gap-1.5">
            <div className="flex items-center gap-2">
              <span className="flex-1 text-xs text-muted-foreground">{source ? t("plugins.fromFile", { name: source }) : t("plugins.contents")}</span>
              <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => fileInput.current?.click()}>
                <Upload data-icon="inline-start" />
                {t("plugins.upload")}
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept=".yml,.yaml,text/yaml"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void f.arrayBuffer().then((b) => adopt({ text: decode(new Uint8Array(b)), source: f.name }));
                }}
              />
            </div>
            <Textarea rows={8} className="max-h-64 min-h-0 font-mono text-xs" placeholder={t("plugins.pastePlaceholder")} value={text} onChange={(e) => setText(e.target.value)} />
            <p className="text-[11px] leading-snug text-muted-foreground">{t("plugins.emptyOk")}</p>
          </div>
          <p className={cn("font-mono text-xs", exists ? "text-destructive" : "text-muted-foreground")}>{exists ? t("plugins.exists") : name ? configPath(ref) : t("plugins.pluginFolderHint")}</p>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("newProject.cancel")}
            </Button>
            <Button type="submit" disabled={!valid}>
              {t("plugins.addButton")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PluginsEditor({ project }: { project: ProjectInfo }) {
  const { t } = useTranslation();
  const [configs, setConfigs] = useState<ConfigRef[]>([]);
  const [current, setCurrent] = useState<ConfigRef | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [history, setHistory] = useState<{ undo: string[]; redo: string[] }>({ undo: [], redo: [] });
  const [saved, setSaved] = useState(true);
  const [view, setView] = useState<"form" | "yaml">("form");
  const [ready, setReady] = useState(false);
  // Until the list is read, show nothing rather than a flash of "no configs yet".
  const [listed, setListed] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [menus, setMenus] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const yaml = useRef<HTMLTextAreaElement>(null);

  const live = useRef<{ ref: ConfigRef | null; text: string | null; written: string | null; timer: number; typedAt: number }>({ ref: null, text: null, written: null, timer: 0, typedAt: 0 });
  const fail = useCallback((e: unknown) => toast.error(e instanceof EngineError ? t(`pixel.errors.${e.key}`) : errorText(e)), [t]);

  const flush = useCallback(async () => {
    const s = live.current;
    window.clearTimeout(s.timer);
    if (!s.ref || s.text === null || s.text === s.written) return;
    const ref = s.ref;
    const body = s.text;
    try {
      await api.writeFile(project.path, configPath(ref), new TextEncoder().encode(body));
      s.written = body;
      if (live.current.text === body) setSaved(true);
    } catch (e) {
      fail(e);
    }
  }, [project.path, fail]);
  usePendingSave(flush);

  const show = useCallback((next: string | null) => {
    live.current.text = next;
    setText(next);
  }, []);

  const commit = useCallback(
    (next: string, typing = false) => {
      const prev = live.current.text;
      if (prev === null || next === prev) return;
      const now = Date.now();
      const merge = typing && now - live.current.typedAt < TYPING_MERGE_MS;
      live.current.typedAt = typing ? now : 0;
      if (!merge) setHistory((h) => ({ undo: [...h.undo.slice(-HISTORY_LIMIT + 1), prev], redo: [] }));
      show(next);
      setSaved(false);
      window.clearTimeout(live.current.timer);
      live.current.timer = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [show, flush],
  );

  const travel = useCallback(
    (direction: "undo" | "redo") => {
      const now = live.current.text;
      const other = direction === "undo" ? "redo" : "undo";
      const stack = history[direction];
      if (now === null || stack.length === 0) return;
      setHistory({ ...history, [direction]: stack.slice(0, -1), [other]: [...history[other], now] });
      live.current.typedAt = 0;
      show(stack[stack.length - 1]);
      setSaved(false);
      window.clearTimeout(live.current.timer);
      live.current.timer = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [history, show, flush],
  );

  const open = useCallback(
    async (ref: ConfigRef) => {
      if (sameRef(live.current.ref, ref)) return;
      try {
        await flush();
        const body = decode(await api.readFile(project.path, configPath(ref)));
        live.current.ref = ref;
        live.current.written = body;
        setCurrent(ref);
        show(body);
        setHistory({ undo: [], redo: [] });
        setSaved(true);
      } catch (e) {
        fail(e);
      }
    },
    [project.path, flush, show, fail],
  );

  const writeIndex = useCallback(
    async (next: ConfigRef[]) => {
      await api.writeFile(project.path, INDEX_PATH, serializeIndex(next));
      setConfigs(next);
    },
    [project.path],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await loadEngine();
        if (cancelled) return;
        setReady(true);
        const list = await api.readFile(project.path, INDEX_PATH).then(parseIndex, () => [] as ConfigRef[]);
        const menuIds = (await api.listFiles(project.path, MENUS_DIR).catch(() => []))
          .filter((f) => f.name.endsWith(".json"))
          .map((f) => f.name.replace(/\.json$/, ""))
          .sort();
        if (cancelled) return;
        setConfigs(list);
        setMenus(menuIds);
        if (list.length > 0) await open(list[0]);
      } catch (e) {
        if (!cancelled) fail(e);
      } finally {
        if (!cancelled) setListed(true);
      }
    })();
    return () => {
      cancelled = true;
      void flush();
    };
    // Once per mount; the parent remounts this per project.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const create = async (ref: ConfigRef, body: string) => {
    try {
      await flush();
      await api.writeFile(project.path, configPath(ref), new TextEncoder().encode(body));
      await writeIndex([...configs, ref]);
      live.current.ref = null;
      setAddOpen(false);
      await open(ref);
      setView("form");
    } catch (e) {
      fail(e);
    }
  };

  const remove = async (ref: ConfigRef) => {
    try {
      if (sameRef(live.current.ref, ref)) {
        window.clearTimeout(live.current.timer);
        live.current = { ...live.current, ref: null, text: null, written: null };
        setCurrent(null);
        setText(null);
      }
      await api.deleteFile(project.path, configPath(ref));
      const next = configs.filter((c) => !sameRef(c, ref));
      await writeIndex(next);
      if (!live.current.ref && next.length > 0) await open(next[0]);
    } catch (e) {
      fail(e);
    }
  };

  const entries = useMemo<ConfigEntry[]>(() => {
    if (!ready || text === null) return [];
    try {
      return configOutline(text);
    } catch {
      return [];
    }
  }, [ready, text]);
  const schema = current ? schemaFor(current) : null;

  const setValue = (path: string[], value: boolean | number | string | string[] | null) => {
    const body = live.current.text;
    if (body === null) return;
    try {
      commit(configSet(body, path, value), typeof value === "string" || Array.isArray(value) || typeof value === "number");
    } catch (e) {
      fail(e);
    }
  };

  const register = (ids: string[]) => {
    let body = live.current.text;
    if (body === null) return;
    try {
      for (const id of ids) body = configSet(body, ["gui_menus", id, "file"], `${id}.yml`);
      commit(body);
      toast.success(t("plugins.registered", { count: ids.length }));
    } catch (e) {
      fail(e);
    }
  };

  const jump = (line: number) => {
    setView("yaml");
    requestAnimationFrame(() => {
      const el = yaml.current;
      if (!el) return;
      const lines = el.value.split("\n");
      const start = lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
      el.focus();
      el.setSelectionRange(start, start + (lines[line]?.length ?? 0));
      const lineHeight = Number.parseFloat(getComputedStyle(el).lineHeight) || 16;
      el.scrollTop = Math.max(0, line * lineHeight - el.clientHeight / 3);
    });
  };

  const download = async () => {
    if (!current || text === null) return;
    try {
      const where = await api.exportFile(current.file, new TextEncoder().encode(text));
      if (where) toast.success(t("pixel.exported", { path: where }));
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

  const addFrom = (d: Draft | null) => {
    setDraft(d);
    setAddOpen(true);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dropping a config file anywhere adds it
    <div
      className="relative grid h-full min-h-0 grid-cols-[15rem_minmax(0,1fr)]"
      onDragOver={(e) => {
        if (![...e.dataTransfer.items].some((i) => i.kind === "file")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        const f = [...e.dataTransfer.files].find((x) => /\.ya?ml$/i.test(x.name));
        setDragging(false);
        if (!f) return;
        e.preventDefault();
        void f.arrayBuffer().then((b) => addFrom({ text: decode(new Uint8Array(b)), source: f.name }));
      }}
    >
      <aside data-tour="list" className="flex min-h-0 flex-col border-r">
        <PanelTitle
          actions={
            <IconButton title={t("plugins.add")} onClick={() => addFrom(null)}>
              <Plus />
            </IconButton>
          }
        >
          {t("modes.plugins")}
        </PanelTitle>
        <ul className="min-h-0 flex-1 overflow-y-auto p-1">
          {configs.map((c) => {
            const key = configPath(c);
            const known = !!schemaFor(c);
            return (
              <li key={key} className={cn("group flex h-9 items-center rounded-md", sameRef(c, current) ? "bg-primary/15" : "hover:bg-muted")}>
                <button type="button" className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 text-left outline-none" onClick={() => void open(c)}>
                  <FileCog className={cn("size-3.5 shrink-0", known ? "text-primary" : "text-muted-foreground")} />
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-medium">{c.plugin}</span>
                    <span className="block truncate font-mono text-[10px] text-muted-foreground">{c.file}</span>
                  </span>
                </button>
                {confirmDelete === key ? (
                  <button
                    type="button"
                    className="mr-1 h-6 rounded bg-destructive/20 px-1.5 text-xs font-medium text-destructive outline-none"
                    onClick={() => {
                      setConfirmDelete(null);
                      void remove(c);
                    }}
                  >
                    {t("pixel.deleteConfirm")}
                  </button>
                ) : (
                  <IconButton title={t("plugins.remove")} className="mr-0.5 size-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => setConfirmDelete(key)}>
                    <Trash2 />
                  </IconButton>
                )}
              </li>
            );
          })}
        </ul>
        <div className="border-t p-2">
          <p className="mb-1.5 text-[11px] text-muted-foreground">{t("plugins.supported")}</p>
          <div className="flex flex-wrap gap-1">
            {SCHEMAS.map((s) => (
              <span key={s.plugin} className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                {s.plugin}
              </span>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground/80">{t("plugins.anyPlugin")}</p>
        </div>
      </aside>

      <main className="flex min-h-0 min-w-0 flex-col">
        {current && text !== null ? (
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
                <button type="button" aria-pressed={view === "form"} onClick={() => setView("form")} className={cn("flex h-6 items-center gap-1 rounded px-2 text-xs", view === "form" ? "bg-primary/15" : "text-muted-foreground hover:bg-muted")}>
                  <SlidersHorizontal className="size-3.5" />
                  {t("plugins.form")}
                </button>
                <button type="button" aria-pressed={view === "yaml"} onClick={() => setView("yaml")} className={cn("flex h-6 items-center gap-1 rounded px-2 text-xs", view === "yaml" ? "bg-primary/15" : "text-muted-foreground hover:bg-muted")}>
                  <Code2 className="size-3.5" />
                  YAML
                </button>
              </div>
              <span className="ml-2 truncate font-mono text-xs text-muted-foreground">
                {configPath(current)} · {saved ? t("pixel.saved") : t("pixel.unsaved")}
              </span>
              <div className="flex-1" />
              <Button data-tour="export" size="sm" variant="outline" onClick={() => void download()}>
                <Download data-icon="inline-start" />
                {t("plugins.download")}
              </Button>
            </div>
            {view === "form" ? (
              <div data-tour="stage" className="min-h-0 flex-1 overflow-y-auto">
                {entries.length === 0 && !schema ? (
                  <p className="p-6 text-center text-sm text-muted-foreground">{t("plugins.emptyFile")}</p>
                ) : (
                  <ConfigForm key={configPath(current)} entries={entries} schema={schema} menus={menus} onSet={setValue} onRegister={register} onJump={jump} />
                )}
              </div>
            ) : (
              <textarea
                ref={yaml}
                spellCheck={false}
                className="min-h-0 flex-1 resize-none bg-background p-3 font-mono text-xs leading-5 outline-none"
                value={text}
                onChange={(e) => commit(e.target.value, true)}
              />
            )}
          </>
        ) : !listed || configs.length > 0 ? (
          <div className="canvas-backdrop flex-1" />
        ) : (
          <div className="canvas-backdrop grid flex-1 place-items-center">
            <div className="max-w-sm rounded-xl border bg-card/90 p-6 text-center shadow-sm backdrop-blur">
              <p className="font-medium">{t("plugins.emptyTitle")}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t("plugins.emptyText")}</p>
              <Button className="mt-4" onClick={() => addFrom(null)}>
                <Plus data-icon="inline-start" />
                {t("plugins.add")}
              </Button>
            </div>
          </div>
        )}
      </main>

      {dragging && (
        <div className="pointer-events-none absolute inset-2 grid place-items-center rounded-xl border-2 border-dashed border-primary bg-primary/10 text-sm font-medium">{t("plugins.drop")}</div>
      )}

      <AddConfigDialog open={addOpen} draft={draft} taken={configs} onOpenChange={setAddOpen} onCreate={(ref, body) => void create(ref, body)} />
    </div>
  );
}
