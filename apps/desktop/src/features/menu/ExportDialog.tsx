import { Copy, FolderDown, PackageOpen, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DELIVERIES, type Delivery, type ExportResult, MENU_PLUGINS, type MenuPlugin } from "@/features/pixel/engine";
import { showCodes } from "@/features/pixel/SymbolDialog";
import { api, errorText, isDesktop } from "@/lib/ipc";
import { cn } from "@/lib/utils";

/** Where exported files land inside the project folder, per menu plugin. */
export const exportDir = (plugin: MenuPlugin) => `export/${plugin}`;

/** One row of mutually exclusive choices. */
function Choices<T extends string>({ label, options, value, name, onChange }: { label: string; options: readonly T[]; value: T; name(option: T): string; onChange(option: T): void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-xs text-muted-foreground">{label}</span>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => option !== value && onChange(option)}
          className={cn(
            "h-7 rounded-md border px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
            option === value ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {name(option)}
        </button>
      ))}
    </div>
  );
}

export function ExportDialog({
  project,
  result,
  delivery,
  onDelivery,
  plugin,
  onPlugin,
  onClose,
}: {
  project: string;
  result: ExportResult | null;
  delivery: Delivery;
  onDelivery(delivery: Delivery): void;
  plugin: MenuPlugin;
  onPlugin(plugin: MenuPlugin): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  if (!result || result.files.length === 0) return null;
  const file = result.files[Math.min(index, result.files.length - 1)];

  const titles = Object.entries(result.titles);
  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success(t("menu.copied")),
      (e) => toast.error(errorText(e)),
    );
  const downloadPack = async () => {
    if (!result.pack) return;
    try {
      const saved = await api.exportFile(result.packName, result.pack);
      if (saved) toast.success(t("pixel.exported", { path: saved }));
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const save = async () => {
    const EXPORT_DIR = exportDir(plugin);
    try {
      const encoder = new TextEncoder();
      for (const f of result.files) await api.writeFile(project, `${EXPORT_DIR}/${f.path}`, encoder.encode(f.content));
      if (result.pack) await api.writeFile(project, `${EXPORT_DIR}/${result.packName}`, result.pack);
      toast.success(t("menu.exportSaved", { count: result.files.length + (result.pack ? 1 : 0), dir: EXPORT_DIR }));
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
          <DialogDescription>{t(`menu.exportHints.${plugin}`)}</DialogDescription>
        </DialogHeader>

        <Choices label={t("menu.menuPlugin")} options={MENU_PLUGINS} value={plugin} name={(p) => t(`menu.menuPlugins.${p}`)} onChange={onPlugin} />
        <Choices label={t("menu.delivery")} options={DELIVERIES} value={delivery} name={(d) => t(`menu.deliveries.${d}`)} onChange={onDelivery} />

        {result.warnings.length > 0 && (
          <ul className="max-h-28 overflow-y-auto rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
            {result.warnings.map((w, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: warnings have no identity
              <li key={i} className="flex gap-1.5 py-0.5">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                <span>
                  {/* Pack-wide notes belong to no menu. */}
                  {w.menu && (
                    <>
                      <span className="font-mono text-muted-foreground">
                        {w.menu}
                        {w.item ? ` › ${w.item}` : ""}:
                      </span>{" "}
                    </>
                  )}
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
            onClick={() => void copy(file.content)}
          >
            <Copy data-icon="inline-start" />
            {t("menu.copy")}
          </Button>
        </div>

        {result.pack && (
          <div className="grid gap-2 rounded-md border p-3">
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{t(`menu.pack.${delivery}`)}</p>
                <p className="text-xs text-muted-foreground">{t(`menu.packHint.${delivery}`)}</p>
              </div>
              <Button variant="outline" size="sm" onClick={() => void downloadPack()}>
                <PackageOpen data-icon="inline-start" />
                {result.packName} · {Math.max(1, Math.round(result.pack.length / 1024))} KiB
              </Button>
            </div>
            <ul className="grid gap-1">
              {titles.map(([id, title]) => (
                <li key={id} className="flex items-center gap-2">
                  <span className="w-32 shrink-0 truncate font-mono text-xs text-muted-foreground">{id}</span>
                  <code className="min-w-0 flex-1 truncate rounded bg-muted/60 px-1.5 py-0.5 text-xs">
                    {showCodes(title)}
                  </code>
                  <Button variant="ghost" size="sm" onClick={() => void copy(title)}>
                    <Copy data-icon="inline-start" />
                    {t("menu.copyTitle")}
                  </Button>
                </li>
              ))}
              {Object.entries(result.symbols).map(([name, symbol]) => (
                <li key={`symbol ${name}`} className="flex items-center gap-2">
                  <span className="w-32 shrink-0 truncate font-mono text-xs text-muted-foreground">{name}</span>
                  <code className="min-w-0 flex-1 truncate rounded bg-muted/60 px-1.5 py-0.5 text-xs">{showCodes(symbol)}</code>
                  <Button variant="ghost" size="sm" onClick={() => void copy(symbol)}>
                    <Copy data-icon="inline-start" />
                    {t("menu.copySymbol")}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}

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
