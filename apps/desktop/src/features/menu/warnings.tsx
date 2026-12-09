import { TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ExportWarning } from "@/features/pixel/engine";
import { cn } from "@/lib/utils";

/** Problems found in menus, each under the menu (and item) it is about. */
export function WarningList({ warnings, className }: { warnings: ExportWarning[]; className?: string }) {
  const { t } = useTranslation();
  if (warnings.length === 0) return null;
  return (
    <ul className={cn("max-h-28 overflow-y-auto rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs", className)}>
      {warnings.map((w, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: warnings have no identity
        <li key={i} className="flex gap-1.5 py-0.5">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
          <span className="min-w-0 break-words">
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
  );
}
