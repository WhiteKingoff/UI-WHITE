import { Check, ChevronRight, CircleAlert, Copy, Download, LoaderCircle, Pencil, Play, Plus, RefreshCw, Server, Terminal, TriangleAlert, Upload } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useApp } from "@/app/store";
import { selectClass } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WarningList } from "@/features/menu/warnings";
import { DELIVERIES, type Delivery, EngineError, HUD_PLUGINS, type HudPlugin, MENU_PLUGINS, type MenuPlugin } from "@/features/pixel/engine";
import { api, errorText, isDeployError, type ProjectInfo, type ServerProbe, type ServerProfile } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { type Bundle, type Choices, collect, GROUPS, type Group, type Note } from "./collect";
import { diffHunks, diffStats } from "./diff";
import { type SavedServer, ServerForm } from "./ServerForm";

type Status = "new" | "changed" | "same";

interface Item {
  group: Group;
  path: string;
  bytes: Uint8Array;
  before: Uint8Array | null;
  text: boolean;
  status: Status;
}

type Plan = { state: "loading" } | { state: "error"; error: string } | { state: "ready"; items: Item[]; bundle: Bundle; notes: Note[] };
type Run = { state: "idle" } | { state: "uploading"; done: number; total: number } | { state: "done"; written: number; failed: { path: string; error: string }[]; groups: Group[] };
type CommandState = { state: "idle" | "running" | "ok" | "error"; reply?: string };

const SERVER_KEY = "uiwhite.deploy.server";
const choicesKey = (project: string) => `uiwhite.deploy.choices.${project}`;
/** Editors save 600 ms after the last change; wait that out before reading their files. */
const EDITOR_SAVE_MS = 700;
const decoder = new TextDecoder();

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / (1 << 20)).toFixed(1)} MiB`);

function defaultChoices(project: ProjectInfo): Choices {
  const targets = project.manifest.targets;
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(choicesKey(project.path)) ?? "null") as Partial<Choices> | null;
    } catch {
      return null;
    }
  })();
  return {
    menuPlugin: saved?.menuPlugin && MENU_PLUGINS.includes(saved.menuPlugin) ? saved.menuPlugin : (MENU_PLUGINS.find((p) => targets.includes(p)) ?? "deluxemenus"),
    delivery: saved?.delivery && DELIVERIES.includes(saved.delivery) ? saved.delivery : (DELIVERIES.find((d) => targets.includes(d)) ?? "vanilla"),
    hudPlugin: saved?.hudPlugin && HUD_PLUGINS.includes(saved.hudPlugin) ? saved.hudPlugin : (HUD_PLUGINS.find((p) => targets.includes(p)) ?? "betterhud"),
  };
}

function Badge({ status }: { status: Status }) {
  const { t } = useTranslation();
  return (
    <span
      className={cn(
        "shrink-0 rounded px-1.5 py-px text-[10px] font-medium",
        status === "new" && "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
        status === "changed" && "bg-amber-500/15 text-amber-600 dark:text-amber-400",
        status === "same" && "text-muted-foreground",
      )}
    >
      {t(`deploy.status.${status}`)}
    </span>
  );
}

function Preview({ item }: { item: Item | undefined }) {
  const { t } = useTranslation();
  const hunks = useMemo(() => (item?.text && item.before ? diffHunks(decoder.decode(item.before), decoder.decode(item.bytes)) : null), [item]);
  if (!item) return <p className="p-6 text-center text-sm text-muted-foreground">{t("deploy.pickFile")}</p>;
  if (!item.text)
    return (
      <p className="p-6 text-center text-sm text-muted-foreground">
        {t("deploy.binary", { size: size(item.bytes.length) })}
        {item.before && ` · ${t("deploy.onServer", { size: size(item.before.length) })}`}
      </p>
    );
  if (item.status === "new" || !item.before) return <pre className="p-3 font-mono text-xs leading-5 whitespace-pre-wrap text-emerald-700 dark:text-emerald-300">{decoder.decode(item.bytes)}</pre>;
  if (item.status === "same") return <p className="p-6 text-center text-sm text-muted-foreground">{t("deploy.sameText")}</p>;
  if (!hunks) return <p className="p-6 text-center text-sm text-muted-foreground">{t("deploy.diffTooBig")}</p>;
  const stats = diffStats(hunks);
  return (
    <div className="font-mono text-xs leading-5">
      <p className="sticky top-0 border-b bg-background/95 px-3 py-1 text-[11px] text-muted-foreground">
        <span className="text-emerald-600 dark:text-emerald-400">+{stats.added}</span> <span className="text-red-600 dark:text-red-400">−{stats.removed}</span> · {t("deploy.diffHint")}
      </p>
      {hunks.map((h, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: hunks have no identity
        <div key={i} className="border-b border-dashed last:border-0">
          {h.lines.map((l, j) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: lines have no identity
              key={j}
              className={cn("grid grid-cols-[2.5rem_1rem_minmax(0,1fr)] whitespace-pre-wrap", l.kind === "add" && "bg-emerald-500/10", l.kind === "del" && "bg-red-500/10")}
            >
              <span className="pr-1 text-right text-muted-foreground/60 select-none">{l.kind === "del" ? l.old : l.new}</span>
              <span className={cn("text-center select-none", l.kind === "add" && "text-emerald-600", l.kind === "del" && "text-red-600")}>{l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</span>
              <span className="break-all">{l.text}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function DeployDialog({ project }: { project: ProjectInfo }) {
  const { t } = useTranslation();
  const open = useApp((s) => s.deployOpen);
  const setOpen = useApp((s) => s.setDeployOpen);
  const [profiles, setProfiles] = useState<ServerProfile[]>([]);
  const [serverId, setServerId] = useState<string | null>(() => localStorage.getItem(SERVER_KEY));
  const [editing, setEditing] = useState<ServerProfile | "new" | null>(null);
  const [probe, setProbe] = useState<{ state: "loading" } | { state: "ok"; probe: ServerProbe } | { state: "error"; error: string } | null>(null);
  const [choices, setChoices] = useState<Choices>(() => defaultChoices(project));
  const [plan, setPlan] = useState<Plan>({ state: "loading" });
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<Group>>(new Set());
  const [shown, setShown] = useState<string | null>(null);
  const [run, setRun] = useState<Run>({ state: "idle" });
  const [commands, setCommands] = useState<Record<string, CommandState>>({});
  const [showWarnings, setShowWarnings] = useState(false);
  const attempt = useRef(0);

  const describe = useCallback(
    (e: unknown) => {
      if (isDeployError(e)) return t(`deploy.errors.${e.code}`, { detail: e.detail, defaultValue: `${e.code}: ${e.detail}` });
      if (e instanceof EngineError) return t(`pixel.errors.${e.key}`);
      return errorText(e);
    },
    [t],
  );

  const server = profiles.find((p) => p.id === serverId) ?? null;

  // Saved servers, each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setRun({ state: "idle" });
    setCommands({});
    void api.deployProfiles().then((list) => {
      setProfiles(list);
      if (list.length === 0) setEditing("new");
      else if (!list.some((p) => p.id === serverId)) setServerId(list[0].id);
    }, (e) => toast.error(describe(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (serverId) localStorage.setItem(SERVER_KEY, serverId);
  }, [serverId]);

  useEffect(() => {
    localStorage.setItem(choicesKey(project.path), JSON.stringify(choices));
  }, [choices, project.path]);

  /** Connects, builds every file and compares it with the server's copy. */
  const prepare = useCallback(async () => {
    if (!server) return;
    const mine = ++attempt.current;
    const stale = () => mine !== attempt.current;
    setProbe({ state: "loading" });
    setPlan({ state: "loading" });
    setShown(null);
    setSkipped(new Set());
    const wait = new Promise((r) => setTimeout(r, EDITOR_SAVE_MS));
    let found: ServerProbe;
    try {
      found = await api.deployProbe(server.id);
      if (stale()) return;
      setProbe({ state: "ok", probe: found });
    } catch (e) {
      if (stale()) return;
      const error = describe(e);
      setProbe({ state: "error", error });
      setPlan({ state: "error", error });
      return;
    }
    try {
      await wait;
      const bundle = await collect(project, choices, found.levelName ?? "world");
      const paths = [...bundle.files.map((f) => f.path), ...bundle.patches.map((p) => p.path)];
      const current = paths.length > 0 ? await api.deployRead(server.id, paths) : [];
      if (stale()) return;
      const notes = [...bundle.notes];
      const items: Item[] = bundle.files.map((f, i) => {
        const before = current[i];
        return { ...f, before, status: before === null ? "new" : sameBytes(before, f.bytes) ? "same" : "changed" };
      });
      bundle.patches.forEach((p, i) => {
        const before = current[bundle.files.length + i];
        if (!before) {
          notes.push(p.missing);
          return;
        }
        const next = p.apply(decoder.decode(before));
        const bytes = next === null ? before : new TextEncoder().encode(next);
        items.push({ group: p.group, path: p.path, bytes, before, text: true, status: next === null ? "same" : "changed" });
      });
      items.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || a.path.localeCompare(b.path));
      setPlan({ state: "ready", items, bundle, notes });
      setShown(items.find((i) => i.status === "changed")?.path ?? items.find((i) => i.status === "new")?.path ?? null);
    } catch (e) {
      if (!stale()) setPlan({ state: "error", error: describe(e) });
    }
  }, [server, project, choices, describe]);

  useEffect(() => {
    if (open && server && !editing && run.state === "idle") void prepare();
    // Re-plan when the server or the plugin choices change, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, server?.id, editing, choices]);

  const save = async (s: SavedServer) => {
    try {
      const list = await api.deploySaveProfile(s.profile, s.token, s.rconPassword);
      setProfiles(list);
      setServerId(s.profile.id);
      setEditing(null);
    } catch (e) {
      toast.error(describe(e));
    }
  };

  const remove = async (id: string) => {
    try {
      const list = await api.deployDeleteProfile(id);
      setProfiles(list);
      setServerId(list[0]?.id ?? null);
      setEditing(list.length === 0 ? "new" : null);
    } catch (e) {
      toast.error(describe(e));
    }
  };

  const items = plan.state === "ready" ? plan.items : [];
  const chosen = items.filter((i) => i.status !== "same" && !skipped.has(i.path));
  const counts = { new: items.filter((i) => i.status === "new").length, changed: items.filter((i) => i.status === "changed").length, same: items.filter((i) => i.status === "same").length };
  const groups = GROUPS.filter((g) => items.some((i) => i.group === g));
  const item = items.find((i) => i.path === shown);
  const warnings = plan.state === "ready" ? plan.bundle.warnings.map((w) => w.warning) : [];
  const has = (g: Group) => plan.state === "ready" && (plan.bundle.files.some((f) => f.group === g) || plan.bundle.notes.some((n) => n.group === g));
  const hasMenus = has("menus") || has("pack");

  const toggle = (paths: string[], on: boolean) =>
    setSkipped((s) => {
      const next = new Set(s);
      for (const p of paths) if (on) next.delete(p);
      else next.add(p);
      return next;
    });

  const upload = async () => {
    if (!server || plan.state !== "ready") return;
    const list = chosen;
    const failed: { path: string; error: string }[] = [];
    const groups = new Set<Group>();
    setRun({ state: "uploading", done: 0, total: list.length });
    for (const [i, f] of list.entries()) {
      try {
        await api.deployWrite(server.id, f.path, f.bytes);
        groups.add(f.group);
      } catch (e) {
        failed.push({ path: f.path, error: describe(e) });
      }
      setRun({ state: "uploading", done: i + 1, total: list.length });
    }
    setRun({ state: "done", written: list.length - failed.length, failed, groups: [...groups] });
    setCommands({});
  };

  const runCommand = async (command: string) => {
    if (!server) return false;
    setCommands((c) => ({ ...c, [command]: { state: "running" } }));
    try {
      const reply = await api.deployCommand(server.id, command);
      setCommands((c) => ({ ...c, [command]: { state: "ok", reply } }));
      return true;
    } catch (e) {
      setCommands((c) => ({ ...c, [command]: { state: "error", reply: describe(e) } }));
      return false;
    }
  };

  /** Reload commands for what was actually written. */
  const toRun = plan.state === "ready" && run.state === "done" ? plan.bundle.commands.filter((c) => c.groups.some((g) => run.groups.includes(g))) : [];

  const runAll = async () => {
    for (const c of toRun) if (!(await runCommand(c.command))) break;
  };

  const copy = (text: string) =>
    void navigator.clipboard.writeText(text).then(
      () => toast.success(t("menu.copied")),
      (e) => toast.error(errorText(e)),
    );

  const downloadPack = async () => {
    const pack = plan.state === "ready" ? plan.bundle.pack : null;
    if (!pack) return;
    try {
      const where = await api.exportFile(pack.name, pack.bytes);
      if (where) toast.success(t("pixel.exported", { path: where }));
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const running = probe?.state === "ok" ? probe.probe.running : null;
  const hasConsole = probe?.state === "ok" && probe.probe.console;
  const notes = plan.state === "ready" ? plan.notes : [];

  const notesList = notes.length > 0 && (
    <ul className="grid gap-1 rounded-md border bg-muted/30 p-2 text-xs">
      {notes.map((n) => (
        <li key={`${n.key}${JSON.stringify(n.values)}`} className="flex gap-1.5">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-primary" />
          <span>{t(`deploy.notes.${n.key}`, n.values ?? {})}</span>
        </li>
      ))}
    </ul>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => run.state !== "uploading" && setOpen(o)}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-3 sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{t("deploy.title")}</DialogTitle>
          <DialogDescription>{t("deploy.description")}</DialogDescription>
        </DialogHeader>

        {editing ? (
          <div className="mx-auto w-full max-w-md">
            <h3 className="mb-2 text-sm font-medium">{editing === "new" ? t("deploy.addServer") : t("deploy.editServer")}</h3>
            <ServerForm
              key={editing === "new" ? "new" : editing.id}
              initial={editing === "new" ? null : editing}
              onSave={(s) => void save(s)}
              onDelete={editing === "new" ? undefined : () => void remove(editing.id)}
              onCancel={() => (profiles.length === 0 ? setOpen(false) : setEditing(null))}
            />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Server className="size-4 text-muted-foreground" />
              <select className={cn(selectClass, "w-56")} value={serverId ?? ""} disabled={run.state === "uploading"} onChange={(e) => setServerId(e.target.value)} aria-label={t("deploy.server")}>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <Button variant="ghost" size="icon-sm" title={t("deploy.editServer")} disabled={!server || run.state === "uploading"} onClick={() => server && setEditing(server)}>
                <Pencil />
              </Button>
              <Button variant="ghost" size="sm" disabled={run.state === "uploading"} onClick={() => setEditing("new")}>
                <Plus data-icon="inline-start" />
                {t("deploy.addServer")}
              </Button>
              <span className="min-w-0 flex-1 truncate text-xs">
                {probe?.state === "loading" && (
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <LoaderCircle className="size-3.5 animate-spin" />
                    {t("deploy.connecting")}
                  </span>
                )}
                {probe?.state === "ok" && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className={cn("size-2 rounded-full", running === false ? "bg-muted-foreground" : "bg-emerald-500")} />
                    <span className="font-medium">{probe.probe.name}</span>
                    <span className="text-muted-foreground">
                      {running === true ? t("deploy.running") : running === false ? t("deploy.stopped") : t("deploy.connected")} · {t("deploy.world", { name: probe.probe.levelName ?? "world" })}
                    </span>
                  </span>
                )}
                {probe?.state === "error" && <span className="text-destructive">{probe.error}</span>}
              </span>
              {run.state === "idle" && (
                <Button variant="outline" size="sm" disabled={!server || plan.state === "loading"} onClick={() => void prepare()}>
                  <RefreshCw data-icon="inline-start" />
                  {t("deploy.refresh")}
                </Button>
              )}
            </div>

            {run.state === "idle" && (hasMenus || has("huds")) && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                {hasMenus && (
                  <label className="flex items-center gap-1.5">
                    <span className="text-muted-foreground">{t("deploy.menuPlugin")}</span>
                    <select className={cn(selectClass, "h-7 w-36")} value={choices.menuPlugin} onChange={(e) => setChoices({ ...choices, menuPlugin: e.target.value as MenuPlugin })}>
                      {MENU_PLUGINS.map((p) => (
                        <option key={p} value={p}>
                          {t(`menu.menuPlugins.${p}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {hasMenus && (
                  <label className="flex items-center gap-1.5">
                    <span className="text-muted-foreground">{t("deploy.delivery")}</span>
                    <select className={cn(selectClass, "h-7 w-44")} value={choices.delivery} onChange={(e) => setChoices({ ...choices, delivery: e.target.value as Delivery })}>
                      {DELIVERIES.map((d) => (
                        <option key={d} value={d}>
                          {t(`menu.deliveries.${d}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {has("huds") && (
                  <label className="flex items-center gap-1.5">
                    <span className="text-muted-foreground">{t("deploy.hudPlugin")}</span>
                    <select className={cn(selectClass, "h-7 w-32")} value={choices.hudPlugin} onChange={(e) => setChoices({ ...choices, hudPlugin: e.target.value as HudPlugin })}>
                      {HUD_PLUGINS.map((p) => (
                        <option key={p} value={p}>
                          {t(`hud.plugins.${p}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}

            {run.state === "idle" ? (
              plan.state === "loading" ? (
                <div className="grid h-72 place-items-center text-sm text-muted-foreground">
                  <span className="inline-flex items-center gap-2">
                    <LoaderCircle className="size-4 animate-spin" />
                    {probe?.state === "loading" ? t("deploy.connecting") : t("deploy.comparing")}
                  </span>
                </div>
              ) : plan.state === "error" ? (
                <div className="grid h-72 place-items-center">
                  <div className="max-w-md text-center">
                    <TriangleAlert className="mx-auto size-6 text-destructive" />
                    <p className="mt-2 text-sm">{plan.error}</p>
                    <div className="mt-3 flex justify-center gap-2">
                      <Button size="sm" variant="outline" onClick={() => void prepare()}>
                        <RefreshCw data-icon="inline-start" />
                        {t("deploy.retry")}
                      </Button>
                      {server && (
                        <Button size="sm" variant="ghost" onClick={() => setEditing(server)}>
                          <Pencil data-icon="inline-start" />
                          {t("deploy.editServer")}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              ) : items.length === 0 ? (
                <div className="grid h-72 place-items-center text-center">
                  <div className="max-w-sm">
                    <p className="font-medium">{t("deploy.nothingTitle")}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{t("deploy.nothingText")}</p>
                    {notesList && <div className="mt-3 text-left">{notesList}</div>}
                  </div>
                </div>
              ) : (
                <>
                  <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,22rem)_minmax(0,1fr)] gap-2" style={{ height: "min(26rem, 52vh)" }}>
                    <ul className="min-h-0 overflow-y-auto rounded-md border p-1" aria-label={t("deploy.files")}>
                      {groups.map((g) => {
                        const inGroup = items.filter((i) => i.group === g);
                        const changing = inGroup.filter((i) => i.status !== "same");
                        const on = changing.filter((i) => !skipped.has(i.path)).length;
                        const closed = collapsed.has(g);
                        return (
                          <li key={g}>
                            <div className="flex h-7 items-center gap-1 px-1">
                              <button
                                type="button"
                                className="text-muted-foreground"
                                aria-label={t(`deploy.groups.${g}`)}
                                onClick={() => setCollapsed((s) => (s.has(g) ? new Set([...s].filter((x) => x !== g)) : new Set([...s, g])))}
                              >
                                <ChevronRight className={cn("size-3.5 transition-transform", !closed && "rotate-90")} />
                              </button>
                              <input
                                type="checkbox"
                                className="size-3.5"
                                disabled={changing.length === 0}
                                checked={changing.length > 0 && on === changing.length}
                                ref={(el) => {
                                  if (el) el.indeterminate = on > 0 && on < changing.length;
                                }}
                                onChange={(e) => toggle(changing.map((i) => i.path), e.target.checked)}
                                aria-label={t(`deploy.groups.${g}`)}
                              />
                              <span className="flex-1 truncate text-xs font-medium">{t(`deploy.groups.${g}`)}</span>
                              <span className="text-[10px] text-muted-foreground">{changing.length > 0 ? t("deploy.groupCount", { on, count: inGroup.length }) : t("deploy.groupSame")}</span>
                            </div>
                            {!closed && (
                              <ul>
                                {inGroup.map((i) => (
                                  <li key={i.path} className={cn("flex h-7 items-center gap-1.5 rounded pr-1 pl-6", i.path === shown ? "bg-primary/15" : "hover:bg-muted")}>
                                    <input
                                      type="checkbox"
                                      className="size-3.5"
                                      disabled={i.status === "same"}
                                      checked={i.status !== "same" && !skipped.has(i.path)}
                                      onChange={(e) => toggle([i.path], e.target.checked)}
                                      aria-label={i.path}
                                    />
                                    <button type="button" title={i.path} className="min-w-0 flex-1 truncate text-left font-mono text-[11px] outline-none" onClick={() => setShown(i.path)}>
                                      {i.path.split("/").pop()}
                                      <span className="text-muted-foreground/60"> · {i.path.split("/").slice(0, -1).join("/")}</span>
                                    </button>
                                    <Badge status={i.status} />
                                  </li>
                                ))}
                              </ul>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    <div className="flex min-h-0 flex-col rounded-md border">
                      <p className="truncate border-b px-3 py-1.5 font-mono text-[11px] text-muted-foreground" title={item?.path}>
                        {item?.path ?? " "}
                      </p>
                      <div className="min-h-0 flex-1 overflow-auto">
                        <Preview item={item} />
                      </div>
                    </div>
                  </div>
                  {warnings.length > 0 && (
                    <div>
                      <button type="button" className="flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400" onClick={() => setShowWarnings((s) => !s)}>
                        <TriangleAlert className="size-3.5" />
                        {t("deploy.warnings", { count: warnings.length })}
                        <ChevronRight className={cn("size-3.5 transition-transform", showWarnings && "rotate-90")} />
                      </button>
                      {showWarnings && <WarningList warnings={warnings} className="mt-1" />}
                    </div>
                  )}
                  {notesList}
                </>
              )
            ) : run.state === "uploading" ? (
              <div className="grid h-72 place-items-center">
                <div className="w-full max-w-sm text-center">
                  <p className="text-sm">{t("deploy.uploading", { done: run.done, total: run.total })}</p>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
                    <div className="h-full bg-primary transition-[width]" style={{ width: `${(run.done / Math.max(1, run.total)) * 100}%` }} />
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid min-h-0 gap-3 overflow-y-auto">
                <div className={cn("flex items-start gap-2 rounded-md border p-3", run.failed.length > 0 ? "border-destructive/50 bg-destructive/5" : "border-emerald-500/40 bg-emerald-500/5")}>
                  {run.failed.length > 0 ? <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" /> : <Check className="mt-0.5 size-4 shrink-0 text-emerald-500" />}
                  <div className="min-w-0 text-sm">
                    <p className="font-medium">{run.failed.length > 0 ? t("deploy.doneWithErrors", { written: run.written, failed: run.failed.length }) : t("deploy.done", { count: run.written })}</p>
                    {run.failed.length > 0 && (
                      <ul className="mt-1 grid gap-0.5 text-xs">
                        {run.failed.map((f) => (
                          <li key={f.path}>
                            <span className="font-mono">{f.path}</span>: {f.error}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
                {toRun.length > 0 && (
                  <section className="rounded-md border p-3">
                    <div className="flex items-center gap-2">
                      <Terminal className="size-4 text-muted-foreground" />
                      <h3 className="flex-1 text-sm font-medium">{t("deploy.commandsTitle")}</h3>
                      {hasConsole ? (
                        <Button size="sm" onClick={() => void runAll()} disabled={Object.values(commands).some((c) => c.state === "running")}>
                          <Play data-icon="inline-start" />
                          {t("deploy.runAll")}
                        </Button>
                      ) : (
                        <Button size="sm" variant="outline" onClick={() => copy(toRun.map((c) => `/${c.command}`).join("\n"))}>
                          <Copy data-icon="inline-start" />
                          {t("deploy.copyAll")}
                        </Button>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">{hasConsole ? (running === false ? t("deploy.commandsOffline") : t("deploy.commandsHint")) : t("deploy.commandsManual")}</p>
                    <ul className="mt-2 grid gap-1">
                      {toRun.map((c) => {
                        const s = commands[c.command];
                        return (
                          <li key={c.command} className="flex items-center gap-2">
                            <code className="min-w-0 flex-1 truncate rounded bg-muted/60 px-1.5 py-0.5 text-xs">/{c.command}</code>
                            {s?.state === "running" && <LoaderCircle className="size-3.5 animate-spin text-muted-foreground" />}
                            {s?.state === "ok" && (
                              <span className="flex min-w-0 max-w-[45%] items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
                                <Check className="size-3.5 shrink-0" />
                                <span className="truncate" title={s.reply}>
                                  {s.reply || t("deploy.sent")}
                                </span>
                              </span>
                            )}
                            {s?.state === "error" && (
                              <span className="max-w-[45%] truncate text-xs text-destructive" title={s.reply}>
                                {s.reply}
                              </span>
                            )}
                            {hasConsole && (
                              <Button size="icon-sm" variant="ghost" title={t("deploy.run")} disabled={s?.state === "running"} onClick={() => void runCommand(c.command)}>
                                <Play />
                              </Button>
                            )}
                            <Button size="icon-sm" variant="ghost" title={t("menu.copy")} onClick={() => copy(`/${c.command}`)}>
                              <Copy />
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}
                {notesList}
              </div>
            )}

            <div className="flex items-center gap-2 border-t pt-3">
              {run.state === "idle" && plan.state === "ready" && items.length > 0 && (
                <span className="text-xs text-muted-foreground">{t("deploy.summary", counts)}</span>
              )}
              {plan.state === "ready" && plan.bundle.pack && (
                <Button variant="outline" size="sm" onClick={() => void downloadPack()}>
                  <Download data-icon="inline-start" />
                  {plan.bundle.pack.name}
                </Button>
              )}
              <div className="flex-1" />
              {run.state === "done" ? (
                <>
                  <Button variant="ghost" onClick={() => {
                    setRun({ state: "idle" });
                    void prepare();
                  }}>
                    <RefreshCw data-icon="inline-start" />
                    {t("deploy.again")}
                  </Button>
                  <Button onClick={() => setOpen(false)}>{t("deploy.close")}</Button>
                </>
              ) : (
                <>
                  <Button variant="ghost" disabled={run.state === "uploading"} onClick={() => setOpen(false)}>
                    {t("newProject.cancel")}
                  </Button>
                  <Button disabled={run.state !== "idle" || plan.state !== "ready" || chosen.length === 0} onClick={() => void upload()}>
                    <Upload data-icon="inline-start" />
                    {chosen.length > 0 ? t("deploy.upload", { count: chosen.length }) : counts.new + counts.changed > 0 ? t("deploy.noneChosen") : t("deploy.upToDate")}
                  </Button>
                </>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
