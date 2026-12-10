import { ArrowDown, ArrowUp, Copy, Eye, EyeOff, ImagePlus, Lock, LockOpen, Merge, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { IconButton, PanelTitle, Track } from "./controls";
import { useEditor } from "./editor";
import { usePixel } from "./store";

/** What is on the layer, small. Redrawn whenever the sprite changes. */
function LayerThumb({ index, revision }: { index: number; revision: number }) {
  const editor = useEditor();
  const canvas = useRef<HTMLCanvasElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the revision is what says the pixels changed
  useEffect(() => {
    const thumb = editor.doc.layerThumbnail(index, 24);
    if (!canvas.current || !thumb) return;
    canvas.current.width = thumb.width;
    canvas.current.height = thumb.height;
    canvas.current.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(thumb.rgba), thumb.width, thumb.height), 0, 0);
  }, [editor, index, revision]);
  return (
    <span className="grid size-6 shrink-0 place-items-center overflow-hidden rounded-sm border bg-muted/60">
      <canvas ref={canvas} className="size-full object-contain [image-rendering:pixelated]" />
    </span>
  );
}

export function LayersPanel({ onImportLayer }: { onImportLayer(): void }) {
  const { t } = useTranslation();
  const editor = useEditor();
  const doc = usePixel((s) => s.doc);
  const [renaming, setRenaming] = useState<number | null>(null);
  if (!doc) return null;

  const active = doc.active;
  const top = doc.layers.length - 1;
  const current = doc.layers[active];

  return (
    <section className="flex min-h-0 flex-1 flex-col border-t">
      <PanelTitle
        actions={
          <>
            <IconButton title={t("pixel.layerAdd")} onClick={() => editor.act((d) => d.addLayer())}>
              <Plus />
            </IconButton>
            <IconButton title={t("pixel.layerFromPng")} onClick={onImportLayer}>
              <ImagePlus />
            </IconButton>
            <IconButton title={t("pixel.layerDuplicate")} onClick={() => editor.act((d) => d.duplicateLayer(active))}>
              <Copy />
            </IconButton>
            <IconButton
              title={`${t("pixel.layerUp")} · ${t("shift.toTop")}`}
              disabled={active === top}
              onClick={(e) => editor.act((d) => d.moveLayer(active, e.shiftKey ? top : active + 1))}
            >
              <ArrowUp />
            </IconButton>
            <IconButton
              title={`${t("pixel.layerDown")} · ${t("shift.toBottom")}`}
              disabled={active === 0}
              onClick={(e) => editor.act((d) => d.moveLayer(active, e.shiftKey ? 0 : active - 1))}
            >
              <ArrowDown />
            </IconButton>
            <IconButton
              title={t("pixel.layerMerge")}
              disabled={active === 0}
              onClick={() => editor.act((d) => d.mergeDown(active))}
            >
              <Merge />
            </IconButton>
            <IconButton
              title={t("pixel.layerDelete")}
              disabled={doc.layers.length === 1}
              onClick={() => editor.act((d) => d.removeLayer(active))}
            >
              <Trash2 />
            </IconButton>
          </>
        }
      >
        {t("workspace.layers")}
      </PanelTitle>

      {/* Top layer first, like every layer panel. */}
      <ul className="min-h-0 flex-1 overflow-y-auto p-1">
        {doc.layers
          .map((layer, index) => ({ layer, index }))
          .reverse()
          .map(({ layer, index }) => (
            <li
              key={layer.id}
              className={cn(
                "flex h-8 items-center gap-0.5 rounded-md pr-1 pl-0.5",
                index === active ? "bg-primary/15" : "hover:bg-muted",
              )}
            >
              <IconButton
                title={layer.visible ? t("pixel.layerHide") : t("pixel.layerShow")}
                onClick={() => editor.act((d) => d.setLayerVisible(index, !layer.visible))}
              >
                {layer.visible ? <Eye /> : <EyeOff className="opacity-50" />}
              </IconButton>
              <LayerThumb index={index} revision={doc.revision * 1000 + doc.frame} />
              {renaming === layer.id ? (
                <input
                  autoFocus
                  aria-label={t("pixel.layerRename")}
                  defaultValue={layer.name}
                  maxLength={64}
                  className="h-6 min-w-0 flex-1 rounded border bg-background px-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={(e) => {
                    const name = e.currentTarget.value;
                    setRenaming(null);
                    if (name.trim() && name !== layer.name) editor.act((d) => d.setLayerName(index, name));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") setRenaming(null);
                  }}
                />
              ) : (
                <button
                  type="button"
                  title={t("pixel.layerRenameHint")}
                  className={cn(
                    "h-full min-w-0 flex-1 truncate px-1 text-left text-sm outline-none",
                    !layer.visible && "text-muted-foreground",
                  )}
                  onClick={() => editor.act((d) => d.setActive(index))}
                  onDoubleClick={() => setRenaming(layer.id)}
                >
                  {layer.name}
                </button>
              )}
              <IconButton
                title={layer.locked ? t("pixel.layerUnlock") : t("pixel.layerLock")}
                className={cn(!layer.locked && "opacity-40 hover:opacity-100")}
                onClick={() => editor.act((d) => d.setLayerLocked(index, !layer.locked))}
              >
                {layer.locked ? <Lock /> : <LockOpen />}
              </IconButton>
            </li>
          ))}
      </ul>

      <div className="flex items-center gap-2 border-t px-3 py-2">
        <span className="text-xs text-muted-foreground">{t("pixel.opacity")}</span>
        <Track
          label={t("pixel.opacity")}
          className="flex-1"
          value={current.opacity}
          max={255}
          onChange={(v) => editor.act((d) => d.setLayerOpacity(active, v))}
        />
        <span className="w-9 text-right font-mono text-xs text-muted-foreground">
          {Math.round((current.opacity / 255) * 100)}%
        </span>
      </div>
    </section>
  );
}
