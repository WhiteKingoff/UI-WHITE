import { LayoutGrid, Settings2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { SHELF_MODES, useApp } from "@/app/store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { IconButton } from "@/features/pixel/controls";
import { errorText } from "@/lib/ipc";
import { type ShelfAsset, startDrag, useLibrary } from "./store";

/**
 * The library beside the editors: every pack's assets, ready to be dragged onto
 * a canvas. Managing packs happens in the library window.
 */
export function LibraryShelf() {
  const { t } = useTranslation();
  // Only beside editors that take its drops; elsewhere it would just cover the inspector.
  const open = useApp((s) => s.shelfOpen && SHELF_MODES.includes(s.mode));
  const setOpen = useApp((s) => s.setShelfOpen);
  const setManager = useApp((s) => s.setLibraryOpen);
  const { packs, loaded, reload } = useLibrary();
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (open && !loaded) reload().catch((e) => toast.error(errorText(e)));
  }, [open, loaded, reload]);

  if (!open) return null;
  const q = query.trim().toLowerCase();
  const shown = packs
    .map((p) => ({
      ...p,
      assets: p.assets.filter((a) => !q || a.name.toLowerCase().includes(q) || p.manifest.name.toLowerCase().includes(q) || p.manifest.tags.some((tg) => tg.includes(q))),
    }))
    .filter((p) => p.assets.length > 0);

  const tile = (pack: string, a: ShelfAsset) => {
    const common = {
      draggable: true,
      title: `${a.name} · ${t(`library.kinds.${a.kind}`)}`,
      onDragStart: (e: React.DragEvent) => startDrag(e, pack, a),
    };
    if (a.kind === "menu") {
      return (
        <div {...common} className="flex h-7 cursor-grab items-center gap-1.5 rounded-md border bg-card px-2 font-mono text-xs active:cursor-grabbing">
          <LayoutGrid className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{a.name}</span>
        </div>
      );
    }
    if (a.kind === "palette") {
      return (
        <div {...common} className="flex h-5 cursor-grab overflow-hidden rounded-sm border active:cursor-grabbing">
          {a.colors.slice(0, 16).map((c, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: colours may repeat
            <span key={i} className="h-full flex-1" style={{ background: `#${c.replace(/^#/, "")}` }} />
          ))}
        </div>
      );
    }
    return (
      <div {...common} className="canvas-backdrop grid size-14 cursor-grab place-items-center overflow-hidden rounded-md border active:cursor-grabbing">
        {a.thumb && <img src={a.thumb} alt={a.name} draggable={false} className="size-full object-contain p-1 [image-rendering:pixelated]" />}
      </div>
    );
  };

  return (
    <aside className="absolute top-0 right-0 bottom-0 z-20 flex w-72 flex-col border-l bg-background shadow-xl" aria-label={t("library.shelf.title")}>
      <div className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
        <span className="flex-1 text-xs font-medium text-muted-foreground uppercase">{t("library.shelf.title")}</span>
        <IconButton title={t("library.shelf.manage")} onClick={() => setManager(true)}>
          <Settings2 />
        </IconButton>
        <IconButton title={t("library.shelf.close")} onClick={() => setOpen(false)}>
          <X />
        </IconButton>
      </div>
      <div className="grid gap-2 border-b p-2">
        <Input value={query} placeholder={t("library.search")} className="h-8" onChange={(e) => setQuery(e.target.value)} />
        <p className="text-[11px] leading-snug text-muted-foreground">{t("library.shelf.hint")}</p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {loaded && packs.length === 0 ? (
          <div className="grid gap-2 p-2 text-center">
            <p className="text-xs text-muted-foreground">{t("library.empty")}</p>
            <Button size="sm" variant="outline" onClick={() => setManager(true)}>
              {t("library.create")}
            </Button>
          </div>
        ) : (
          shown.map((pack) => (
            <section key={pack.file} className="mb-3">
              <p className="mb-1 truncate text-xs font-medium" title={pack.manifest.name}>
                {pack.manifest.name || pack.file}
                {pack.manifest.version && <span className="ml-1 font-normal text-muted-foreground">{pack.manifest.version}</span>}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {pack.assets
                  .filter((a) => a.kind === "texture" || a.kind === "icon")
                  .map((a) => (
                    <div key={`${a.kind}:${a.name}`}>{tile(pack.file, a)}</div>
                  ))}
              </div>
              <div className="mt-1.5 grid gap-1">
                {pack.assets
                  .filter((a) => a.kind === "menu" || a.kind === "palette")
                  .map((a) => (
                    <div key={`${a.kind}:${a.name}`}>{tile(pack.file, a)}</div>
                  ))}
              </div>
            </section>
          ))
        )}
      </div>
    </aside>
  );
}
