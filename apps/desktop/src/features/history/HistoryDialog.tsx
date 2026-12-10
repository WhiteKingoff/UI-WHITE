/**
 * The version history dialog: save a named version, see the automatic ones,
 * put the project back to any of them, keep or delete them, download one as a ZIP.
 */
import { Download, History, Loader2, Pin, RotateCcw, Save, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useApp } from "@/app/store";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, errorText, type ProjectInfo } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { AUTO_KEEP, COUNT_KINDS, contentFiles, deleteSnapshot, keepSnapshot, loadHistory, restoreSnapshot, type Snapshot, snapshotZip, takeSnapshot } from "./history";

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / (1 << 20)).toFixed(1)} MiB`);
/** Long enough for the closing editors to write what they still had unsaved. */
const EDITORS_SAVE_MS = 700;

export function useDateText() {
  const { i18n } = useTranslation();
  return useCallback(
    (ms: number) => new Date(ms).toLocaleString(i18n.language === "ru" ? "ru-RU" : "en-GB", { dateStyle: "medium", timeStyle: "short" }),
    [i18n.language],
  );
}

/** Saves a named version now; shared by the dialog and the command palette. */
export async function saveVersion(project: string, label: string, t: (key: string) => string): Promise<Snapshot | null> {
  if ((await contentFiles(project)).length === 0) {
    toast.info(t("history.emptyProject"));
    return null;
  }
  const made = await takeSnapshot(project, "manual", label);
  toast.success(t("history.saved"));
  return made;
}

export function HistoryDialog({ project }: { project: ProjectInfo }) {
  const { t } = useTranslation();
  const open = useApp((s) => s.historyOpen);
  const setOpen = useApp((s) => s.setHistoryOpen);
  const dateText = useDateText();
  const [list, setList] = useState<Snapshot[] | null>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  /** A row asking to confirm a restore or a delete. */
  const [confirm, setConfirm] = useState<{ file: string; action: "restore" | "delete" } | null>(null);

  const reload = useCallback(async () => setList(await loadHistory(project.path)), [project.path]);
  useEffect(() => {
    if (!open) return;
    setConfirm(null);
    void reload();
  }, [open, reload]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
      setConfirm(null);
      void reload();
    }
  };

  const save = () =>
    run(async () => {
      if (await saveVersion(project.path, label, t)) setLabel("");
    });

  const restore = (s: Snapshot) =>
    run(async () => {
      const app = useApp.getState();
      app.setRestoring(true);
      try {
        await new Promise((r) => setTimeout(r, EDITORS_SAVE_MS));
        const date = dateText(s.createdAt);
        const done = await restoreSnapshot(project.path, s, t("history.beforeRestore", { date }));
        toast.success(t("history.restored", { date, written: done.written, removed: done.removed }));
        setOpen(false);
      } finally {
        app.assetsChanged();
        app.setRestoring(false);
      }
    });

  const download = (s: Snapshot) =>
    run(async () => {
      const name = `${project.manifest.namespace}-${s.file}`;
      const path = await api.exportFile(name, await snapshotZip(project.path, s));
      if (path) toast.success(t("pixel.exported", { path }));
    });

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <DialogContent className="grid max-h-[85vh] grid-rows-[auto_auto_minmax(0,1fr)] sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("history.title")}</DialogTitle>
          <DialogDescription>{t("history.hint", { keep: AUTO_KEEP })}</DialogDescription>
        </DialogHeader>

        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Input value={label} maxLength={80} placeholder={t("history.labelPlaceholder")} onChange={(e) => setLabel(e.target.value)} disabled={busy} />
          <Button type="submit" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Save data-icon="inline-start" />}
            {t("history.save")}
          </Button>
        </form>

        <div className="-mx-1 min-h-24 overflow-y-auto px-1">
          {list === null ? (
            <div className="flex h-24 items-center justify-center text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
            </div>
          ) : list.length === 0 ? (
            <div className="flex h-24 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
              <History className="size-5" />
              {t("history.empty")}
            </div>
          ) : (
            <ul className="flex flex-col gap-1.5" aria-label={t("history.title")}>
              {list.map((s, i) => {
                const asking = confirm?.file === s.file ? confirm.action : null;
                return (
                  <li key={s.file} className={cn("rounded-lg border px-3 py-2", asking && "border-primary/50 bg-muted/40")} data-snapshot={s.file}>
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2">
                          <span className="text-sm font-medium tabular-nums">{dateText(s.createdAt)}</span>
                          <span
                            className={cn(
                              "rounded px-1.5 py-px text-[11px]",
                              s.reason === "manual" ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
                            )}
                          >
                            {t(`history.reasons.${s.reason}`)}
                          </span>
                          {i === 0 && <span className="text-[11px] text-muted-foreground">{t("history.latest")}</span>}
                        </div>
                        {s.label && <div className="truncate text-sm">{s.label}</div>}
                        <div className="truncate text-xs text-muted-foreground">
                          {COUNT_KINDS.filter((k) => s.counts[k])
                            .map((k) => `${t(`history.counts.${k}`)}: ${s.counts[k]}`)
                            .join(" · ")}
                          {" · "}
                          {size(s.size)}
                        </div>
                      </div>
                      {!asking && (
                        <div className="flex shrink-0 items-center gap-0.5">
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirm({ file: s.file, action: "restore" })}>
                            <RotateCcw data-icon="inline-start" />
                            {t("history.restore")}
                          </Button>
                          {s.reason !== "manual" && (
                            <Button size="icon-sm" variant="ghost" disabled={busy} title={t("history.keep")} aria-label={t("history.keep")} onClick={() => void run(async () => {
                              await keepSnapshot(project.path, s);
                              toast.success(t("history.kept"));
                            })}>
                              <Pin />
                            </Button>
                          )}
                          <Button size="icon-sm" variant="ghost" disabled={busy} title={t("history.download")} aria-label={t("history.download")} onClick={() => void download(s)}>
                            <Download />
                          </Button>
                          <Button size="icon-sm" variant="ghost" disabled={busy} title={t("history.delete")} aria-label={t("history.delete")} onClick={() => setConfirm({ file: s.file, action: "delete" })}>
                            <Trash2 />
                          </Button>
                        </div>
                      )}
                    </div>
                    {asking && (
                      <div className="mt-2 flex items-center gap-2 border-t pt-2">
                        <span className="flex-1 text-sm">{t(asking === "restore" ? "history.restoreConfirm" : "history.deleteConfirm")}</span>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(null)}>
                          {t("history.cancel")}
                        </Button>
                        <Button
                          size="sm"
                          variant={asking === "delete" ? "destructive" : "default"}
                          disabled={busy}
                          onClick={() => void (asking === "restore" ? restore(s) : run(() => deleteSnapshot(project.path, s)))}
                        >
                          {busy && <Loader2 className="animate-spin" data-icon="inline-start" />}
                          {t(asking === "restore" ? "history.restoreYes" : "history.deleteYes")}
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
