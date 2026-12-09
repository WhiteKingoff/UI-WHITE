import { Copy, FolderDown, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ExportResult } from "@/features/pixel/engine";
import { api, errorText, isDesktop } from "@/lib/ipc";
import { cn } from "@/lib/utils";

/** Where exported files land inside the project folder. */
export const EXPORT_DIR = "export/deluxemenus";

export function ExportDialog({ project, result, onClose }: { project: string; result: ExportResult | null; onClose(): void }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  if (!result || result.files.length === 0) return null;
  const file = result.files[Math.min(index, result.files.length - 1)];

  const save = async () => {
    try {
      const encoder = new TextEncoder();
      for (const f of result.files) await api.writeFile(project, `${EXPORT_DIR}/${f.path}`, encoder.encode(f.content));
      toast.success(t("menu.exportSaved", { count: result.files.length, dir: EXPORT_DIR }));
      onClose();
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("menu.exportTitle")}</DialogTitle>
          <DialogDescription>{t("menu.exportHint")}</DialogDescription>
        </DialogHeader>

        {result.warnings.length > 0 && (
          <ul className="max-h-28 overflow-y-auto rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
            {result.warnings.map((w, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: warnings have no identity
              <li key={i} className="flex gap-1.5 py-0.5">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                <span>
                  <span className="font-mono text-muted-foreground">
                    {w.menu}
                    {w.item ? ` › ${w.item}` : ""}:
                  </span>{" "}
                  {t(`menu.warnings.${w.code}`, { detail: w.detail })}
                </span>
              </li>
            ))}
          </ul>
        )}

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
                  {f.path.split("/").slice(-1)[0]}
                </button>
              </li>
            ))}
          </ul>
          <pre className="h-80 min-w-0 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed">{file.content}</pre>
        </div>
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">{file.path}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              navigator.clipboard.writeText(file.content).then(
                () => toast.success(t("menu.copied")),
                (e) => toast.error(errorText(e)),
              )
            }
          >
            <Copy data-icon="inline-start" />
            {t("menu.copy")}
          </Button>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("newProject.cancel")}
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
