import { Copy, FolderDown, PackageOpen } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WarningList } from "@/features/menu/warnings";
import { HUD_PLUGINS, type HudExportResult, type HudPlugin, zipFiles } from "@/features/pixel/engine";
import { api, errorText, isDesktop } from "@/lib/ipc";
import { cn } from "@/lib/utils";

export function HudExportDialog({
  project,
  namespace,
  result,
  plugin,
  onPlugin,
  onClose,
}: {
  project: string;
  namespace: string;
  result: HudExportResult | null;
  plugin: HudPlugin;
  onPlugin(plugin: HudPlugin): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  if (!result) return null;
  const file = result.files[Math.min(index, result.files.length - 1)];
  const encoder = new TextEncoder();
  const everything = () => [...result.files.map((f) => ({ path: f.path, bytes: encoder.encode(f.content) })), ...result.assets];
  const dir = `export/${plugin}`;

  const download = async () => {
    try {
      const saved = await api.exportFile(`${namespace}-hud-${plugin}.zip`, zipFiles(everything()));
      if (saved) toast.success(t("pixel.exported", { path: saved }));
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const save = async () => {
    try {
      const all = everything();
      for (const f of all) await api.writeFile(project, `${dir}/${f.path}`, f.bytes);
      toast.success(t("menu.exportSaved", { count: all.length, dir }));
      onClose();
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("hud.exportTitle")}</DialogTitle>
          <DialogDescription>{t(`hud.exportHints.${plugin}`)}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-muted-foreground">{t("hud.plugin")}</span>
          {HUD_PLUGINS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={p === plugin}
              onClick={() => p !== plugin && onPlugin(p)}
              className={cn(
                "h-7 rounded-md border px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                p === plugin ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {t(`hud.plugins.${p}`)}
            </button>
          ))}
        </div>

        <WarningList warnings={result.warnings} />

        {file && (
          <>
            <div className="grid min-h-0 grid-cols-[13rem_minmax(0,1fr)] gap-2">
              <ul className="max-h-80 overflow-y-auto">
                {result.files.map((f, i) => (
                  <li key={f.path}>
                    <button
                      type="button"
                      title={f.path}
                      onClick={() => setIndex(i)}
                      className={cn(
                        "w-full truncate rounded-md px-2 py-1 text-left font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        f === file ? "bg-primary/15" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      {f.path.split("/").slice(-2).join("/")}
                    </button>
                  </li>
                ))}
                {result.assets.length > 0 && (
                  <li className="px-2 py-1 text-xs text-muted-foreground">{t("hud.pictures", { count: result.assets.length })}</li>
                )}
              </ul>
              <pre className="h-80 min-w-0 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed">{file.content}</pre>
            </div>
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">{file.path}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void navigator.clipboard.writeText(file.content).then(
                    () => toast.success(t("menu.copied")),
                    (e) => toast.error(errorText(e)),
                  )
                }
              >
                <Copy data-icon="inline-start" />
                {t("menu.copy")}
              </Button>
            </div>
          </>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("newProject.cancel")}
          </Button>
          <Button variant="outline" onClick={() => void download()}>
            <PackageOpen data-icon="inline-start" />
            {t("hud.download")}
          </Button>
          {isDesktop && (
            <Button onClick={() => void save()}>
              <FolderDown data-icon="inline-start" />
              {t("menu.exportSave")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
