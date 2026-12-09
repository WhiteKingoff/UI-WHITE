import { useTranslation } from "react-i18next";
import { FilesExportDialog } from "@/features/export/FilesExportDialog";
import { DIALOG_PLUGINS, type DialogExportResult, type DialogPlugin } from "@/features/pixel/engine";
import { cn } from "@/lib/utils";

export function DialogExportDialog({
  project,
  namespace,
  result,
  plugin,
  onPlugin,
  onClose,
}: {
  project: string;
  namespace: string;
  result: DialogExportResult | null;
  plugin: DialogPlugin;
  onPlugin(plugin: DialogPlugin): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const pack = `${namespace}-dialogs`;
  const vanilla = plugin === "vanilla";
  return (
    <FilesExportDialog
      project={project}
      title={t("dialog.exportTitle")}
      description={t(`dialog.exportHints.${plugin}`, { pack })}
      dir={vanilla ? `export/datapacks/${pack}` : "export/dialogmaster"}
      zipName={vanilla ? `${pack}.zip` : `${namespace}-dialogmaster.zip`}
      commandsLabel={t(vanilla ? "dialog.commands" : "dialog.commandsPlugin")}
      result={result && { ...result, commands: Object.values(result.commands) }}
      onClose={onClose}
      extra={
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-muted-foreground">{t("dialog.exportTo")}</span>
          {DIALOG_PLUGINS.map((p) => (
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
              {t(`dialog.exportTargets.${p}`)}
            </button>
          ))}
        </div>
      }
    />
  );
}
