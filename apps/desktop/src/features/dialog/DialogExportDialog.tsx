import { useTranslation } from "react-i18next";
import { FilesExportDialog } from "@/features/export/FilesExportDialog";
import type { DialogExportResult } from "@/features/pixel/engine";

export function DialogExportDialog({ project, namespace, result, onClose }: { project: string; namespace: string; result: DialogExportResult | null; onClose(): void }) {
  const { t } = useTranslation();
  const pack = `${namespace}-dialogs`;
  return (
    <FilesExportDialog
      project={project}
      title={t("dialog.exportTitle")}
      description={t("dialog.exportHint", { pack })}
      dir={`export/datapacks/${pack}`}
      zipName={`${pack}.zip`}
      commandsLabel={t("dialog.commands")}
      result={result && { ...result, commands: Object.values(result.commands) }}
      onClose={onClose}
    />
  );
}
