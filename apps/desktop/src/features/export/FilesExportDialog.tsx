import { Copy, FolderDown, PackageOpen } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WarningList } from "@/features/menu/warnings";
import type { ExportWarning } from "@/features/pixel/engine";
import { zipFiles } from "@/features/pixel/engine";
import { api, errorText, isDesktop } from "@/lib/ipc";
import { cn } from "@/lib/utils";

const copy = (text: string, done: string) =>
  void navigator.clipboard.writeText(text).then(
    () => toast.success(done),
    (e) => toast.error(errorText(e)),
  );

export interface FilesExport {
  files: { path: string; content: string }[];
  warnings: ExportWarning[];
  /** Commands to type on the server; each copies on click. */
  commands: string[];
}

/**
 * Generated text files: warnings, commands, a file browser, a zip download and
 * (in the desktop app) saving into the project's `dir`.
 */
export function FilesExportDialog({
  project,
  title,
  description,
  dir,
  zipName,
  commandsLabel,
  result,
  onClose,
  extra,
}: {
  project: string;
  title: string;
  description: string;
  /** Folder inside the project the files are saved under. */
  dir: string;
  zipName: string;
  commandsLabel: string;
  result: FilesExport | null;
  onClose(): void;
  /** Shown under the header, e.g. a choice of plugin. */
  extra?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  if (!result) return null;
  const file = result.files[Math.min(index, result.files.length - 1)];
  const bytes = () => {
    const encoder = new TextEncoder();
    return result.files.map((f) => ({ path: f.path, bytes: encoder.encode(f.content) }));
  };

  const download = async () => {
    try {
      const saved = await api.exportFile(zipName, zipFiles(bytes()));
      if (saved) toast.success(t("pixel.exported", { path: saved }));
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  const save = async () => {
    try {
      const all = bytes();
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
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {extra}
        <WarningList warnings={result.warnings} />
        {result.commands.length > 0 && (
          <div className="grid gap-1">
            <span className="text-xs text-muted-foreground">{commandsLabel}</span>
            <div className="flex flex-wrap gap-1">
              {result.commands.map((command) => (
                <button
                  key={command}
                  type="button"
                  title={t("menu.copy")}
                  onClick={() => copy(command, t("menu.copied"))}
                  className="flex items-center gap-1 rounded-md border bg-muted/50 px-2 py-1 font-mono text-[11px] hover:bg-muted"
                >
                  {command}
                  <Copy className="size-3 text-muted-foreground" />
                </button>
              ))}
            </div>
          </div>
        )}
        {file && (
          <div className="grid min-h-0 grid-cols-[14rem_minmax(0,1fr)] gap-2">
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
            </ul>
            <div className="grid min-w-0 gap-1">
              <pre className="h-80 min-w-0 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed">{file.content}</pre>
              <div className="flex items-center gap-2">
                <p className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">{file.path}</p>
                <Button variant="outline" size="sm" onClick={() => copy(file.content, t("menu.copied"))}>
                  <Copy data-icon="inline-start" />
                  {t("menu.copy")}
                </Button>
              </div>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("newProject.cancel")}
          </Button>
          <Button variant="outline" onClick={() => void download()}>
            <PackageOpen data-icon="inline-start" />
            {t("exportFiles.download")}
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
