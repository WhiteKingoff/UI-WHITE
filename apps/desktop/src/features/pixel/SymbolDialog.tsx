import { Copy, PackageOpen, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { exportProject } from "@/features/menu/title";
import { api, errorText, type ProjectInfo } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { DELIVERIES, type Delivery, type ExportResult } from "./engine";

/** Private-use characters have no visible shape, so they are shown as their codes. */
export const showCodes = (text: string) => [...text].map((ch) => (ch >= "" && ch <= "" ? `\\u${ch.charCodeAt(0).toString(16).toUpperCase()}` : ch)).join("");

/**
 * How to use the open icon as a chat symbol: the character (or the pack
 * plugin's placeholder), ready commands for rank prefixes, and the pack itself.
 */
export function SymbolDialog({ project, sprite, onClose }: { project: ProjectInfo; /** Name of the icon, or null while closed. */ sprite: string | null; onClose(): void }) {
  const { t } = useTranslation();
  const [delivery, setDelivery] = useState<Delivery>("vanilla");
  const [result, setResult] = useState<ExportResult | null>(null);
  const [group, setGroup] = useState("");

  useEffect(() => {
    if (sprite === null) return;
    let cancelled = false;
    setResult(null);
    exportProject(project, delivery).then(
      ({ result }) => !cancelled && setResult(result),
      (e) => !cancelled && toast.error(errorText(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [project, sprite, delivery]);

  useEffect(() => {
    // "tag admin" is most likely the tag of the group "admin".
    if (sprite !== null) setGroup(sprite.replace(/^tag\s+/i, "").replace(/\s+/g, "_").toLowerCase());
  }, [sprite]);

  if (sprite === null) return null;
  const symbol = result?.symbols[sprite];
  const problems = result?.warnings.filter((w) => w.code.startsWith("symbol") && w.detail === sprite) ?? [];
  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success(t("menu.copied")),
      (e) => toast.error(errorText(e)),
    );
  const downloadPack = async () => {
    if (!result?.pack) return;
    try {
      const saved = await api.exportFile(result.packName, result.pack);
      if (saved) toast.success(t("pixel.exported", { path: saved }));
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const who = group.trim() || "default";
  const lines = symbol
    ? [
        { id: "symbol", text: symbol },
        { id: "luckperms", text: `/lp group ${who} meta setprefix 100 "${symbol} "` },
        { id: "tab", text: `/tab group ${who} tabprefix "${symbol} "` },
      ]
    : [];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("pixel.symbol.title", { name: sprite })}</DialogTitle>
          <DialogDescription>{t("pixel.symbol.hint")}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-muted-foreground">{t("pixel.symbol.delivery")}</span>
          {DELIVERIES.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={d === delivery}
              onClick={() => setDelivery(d)}
              className={cn(
                "h-7 rounded-md border px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                d === delivery ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {t(`menu.deliveries.${d}`)}
            </button>
          ))}
        </div>

        {problems.map((w) => (
          <p key={w.code} className="flex gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
            {t(`menu.warnings.${w.code}`, { detail: w.detail })}
          </p>
        ))}

        {symbol && (
          <>
            <div className="grid max-w-56 gap-1.5">
              <Label htmlFor="symbol-group">{t("pixel.symbol.group")}</Label>
              <Input id="symbol-group" className="font-mono" value={group} maxLength={40} onChange={(e) => setGroup(e.target.value.replace(/\s/g, ""))} />
            </div>
            <ul className="grid gap-1.5">
              {lines.map((line) => (
                <li key={line.id} className="flex items-center gap-2">
                  <span className="w-24 shrink-0 text-xs text-muted-foreground">{t(`pixel.symbol.lines.${line.id}`)}</span>
                  <code className="min-w-0 flex-1 truncate rounded bg-muted/60 px-1.5 py-1 text-xs">{showCodes(line.text)}</code>
                  <Button variant="ghost" size="sm" onClick={() => void copy(line.text)}>
                    <Copy data-icon="inline-start" />
                    {t("menu.copy")}
                  </Button>
                </li>
              ))}
            </ul>
            {/* Both put the symbol in the default font, so the raw character is what gets typed. */}
            {(delivery === "vanilla" || delivery === "craftengine") && <p className="text-xs text-muted-foreground">{t("pixel.symbol.rawHint")}</p>}
          </>
        )}

        {result?.pack && (
          <div className="flex items-center gap-3 rounded-md border p-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{t(`pixel.symbol.pack.${delivery === "vanilla" ? "vanilla" : "plugin"}`)}</p>
              <p className="text-xs text-muted-foreground">{t("pixel.symbol.packHint")}</p>
            </div>
            <Button variant="outline" size="sm" onClick={() => void downloadPack()}>
              <PackageOpen data-icon="inline-start" />
              {result.packName} · {Math.max(1, Math.round(result.pack.length / 1024))} KiB
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
