import { FileX, LayoutGrid } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ImportResult } from "@/features/pixel/engine";
import { WarningList } from "./warnings";

/** What an import brought in, what it had to leave out, and which files were not menus. */
export function ImportDialog({ result, onOpen, onClose }: { result: ImportResult | null; onOpen(id: string): void; onClose(): void }) {
  const { t } = useTranslation();
  return (
    <Dialog open={result !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("menu.import.title", { count: result?.menus.length ?? 0 })}</DialogTitle>
          <DialogDescription>{t("menu.import.hint")}</DialogDescription>
        </DialogHeader>
        {result && (
          <div className="grid min-w-0 gap-3">
            {result.menus.length > 0 && (
              <ul className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                {result.menus.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => onOpen(m.id)}
                      className="flex h-7 items-center gap-1.5 rounded-md border px-2 font-mono text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <LayoutGrid className="size-3.5 text-muted-foreground" />
                      {m.id}
                      <span className="text-muted-foreground">· {m.items.length}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {result.failed.length > 0 && (
              <ul className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs">
                {result.failed.map(([name, reason]) => (
                  <li key={name} className="flex gap-1.5 py-0.5">
                    <FileX className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                    <span className="min-w-0 break-words">
                      <span className="font-mono">{name}</span>: {t("menu.import.failed")} <span className="text-muted-foreground">({reason})</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {result.warnings.length > 0 && <p className="text-xs text-muted-foreground">{t("menu.import.warningsHint")}</p>}
            <WarningList warnings={result.warnings} className="max-h-72" />
          </div>
        )}
        <DialogFooter>
          <Button onClick={onClose}>{t("menu.import.done")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
