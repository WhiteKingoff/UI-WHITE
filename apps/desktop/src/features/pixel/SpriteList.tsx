import { FileImage, ImageUp, LayoutGrid, Plus, Tag, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { FileEntry } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { PresetsIconButton } from "@/features/presets/PresetButtons";
import { IconButton, PanelTitle } from "./controls";

export type SpriteKind = "textures" | "icons";

/** Sizes people actually need: vanilla GUI sheets and glyph canvases, or item icons. */
export const SIZE_PRESETS: Record<SpriteKind, { label: string; w: number; h: number }[]> = {
  textures: [
    { label: "256×256", w: 256, h: 256 },
    { label: "176×222", w: 176, h: 222 },
    { label: "176×166", w: 176, h: 166 },
    { label: "128×128", w: 128, h: 128 },
    { label: "64×64", w: 64, h: 64 },
  ],
  icons: [
    { label: "16×16", w: 16, h: 16 },
    { label: "32×32", w: 32, h: 32 },
    { label: "64×64", w: 64, h: 64 },
    { label: "128×128", w: 128, h: 128 },
  ],
};

/** File names must survive Windows, so the same characters `nx_project::resolve` rejects are refused here. */
export function isValidSpriteName(name: string): boolean {
  const n = name.trim();
  return n.length > 0 && n.length <= 60 && !/[<>:"/\\|?*\u0000-\u001f]/.test(n) && !n.endsWith(".");
}

export const spriteName = (file: string) => file.replace(/\.nxs$/i, "");

export function SpriteList({
  kind,
  files,
  current,
  onOpen,
  onNew,
  onGenerate,
  onImport,
  onDelete,
}: {
  kind: SpriteKind;
  files: FileEntry[];
  current: string | null;
  onOpen(name: string): void;
  onNew(): void;
  /** Opens the generator of this kind: menu backgrounds for textures, tags for icons. */
  onGenerate(): void;
  onImport(): void;
  onDelete(name: string): void;
}) {
  const { t } = useTranslation();
  // Deleting is two clicks on the same button instead of a modal.
  const [confirm, setConfirm] = useState<string | null>(null);
  useEffect(() => {
    if (!confirm) return;
    const timer = window.setTimeout(() => setConfirm(null), 2500);
    return () => window.clearTimeout(timer);
  }, [confirm]);

  return (
    <aside data-tour="sprites" className="flex min-h-0 flex-col border-r">
      <PanelTitle
        actions={
          <>
            <IconButton title={t("pixel.newSprite")} onClick={onNew}>
              <Plus />
            </IconButton>
            <IconButton title={t(kind === "icons" ? "pixel.tag.title" : "pixel.background.title")} onClick={onGenerate}>
              {kind === "icons" ? <Tag /> : <LayoutGrid />}
            </IconButton>
            <IconButton title={t("pixel.importPng")} onClick={onImport}>
              <ImageUp />
            </IconButton>
            <PresetsIconButton category="art" />
          </>
        }
      >
        {t(`modes.${kind}`)}
      </PanelTitle>
      <ul className="min-h-0 flex-1 overflow-y-auto p-1">
        {files.map((file) => {
          const name = spriteName(file.name);
          return (
            <li
              key={file.name}
              className={cn("group flex h-8 items-center rounded-md", name === current ? "bg-primary/15" : "hover:bg-muted")}
            >
              <button
                type="button"
                className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 text-left text-sm outline-none"
                onClick={() => onOpen(name)}
              >
                <FileImage className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{name}</span>
              </button>
              {confirm === name ? (
                <button
                  type="button"
                  className="mr-1 h-6 rounded bg-destructive/20 px-1.5 text-xs font-medium text-destructive outline-none"
                  onClick={() => {
                    setConfirm(null);
                    onDelete(name);
                  }}
                >
                  {t("pixel.deleteConfirm")}
                </button>
              ) : (
                <IconButton
                  title={t("pixel.deleteSprite")}
                  className="mr-0.5 size-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  onClick={() => setConfirm(name)}
                >
                  <Trash2 />
                </IconButton>
              )}
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

export function NewSpriteDialog({
  kind,
  open,
  taken,
  onOpenChange,
  onCreate,
}: {
  kind: SpriteKind;
  open: boolean;
  taken: string[];
  onOpenChange(open: boolean): void;
  onCreate(name: string, width: number, height: number): void;
}) {
  const { t } = useTranslation();
  const presets = SIZE_PRESETS[kind];
  const [name, setName] = useState("");
  const [width, setWidth] = useState(presets[0].w);
  const [height, setHeight] = useState(presets[0].h);

  useEffect(() => {
    if (!open) return;
    // First free "texture 1", "texture 2"… so Enter-Enter-Enter just works.
    const base = t(`pixel.defaultName.${kind}`);
    let n = 1;
    while (taken.some((x) => x.toLowerCase() === `${base} ${n}`.toLowerCase())) n++;
    setName(`${base} ${n}`);
    setWidth(presets[0].w);
    setHeight(presets[0].h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const exists = taken.some((x) => x.toLowerCase() === name.trim().toLowerCase());
  const sizeOk = [width, height].every((v) => Number.isInteger(v) && v >= 1 && v <= 4096);
  const valid = isValidSpriteName(name) && !exists && sizeOk;
  const dim = (set: (v: number) => void) => (e: React.ChangeEvent<HTMLInputElement>) =>
    set(Number(e.target.value.replace(/\D/g, "").slice(0, 4)) || 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) onCreate(name.trim(), width, height);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("pixel.newSprite")}</DialogTitle>
            <DialogDescription>{t(`pixel.newSpriteHint.${kind}`)}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="sprite-name">{t("newProject.name")}</Label>
            <Input
              id="sprite-name"
              autoFocus
              value={name}
              maxLength={60}
              aria-invalid={name !== "" && (!isValidSpriteName(name) || exists)}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setName(e.target.value)}
            />
            {exists && <p className="text-xs text-destructive">{t("pixel.nameTaken")}</p>}
          </div>
          <div className="grid gap-1.5">
            <Label>{t("pixel.canvasSize")}</Label>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  aria-pressed={p.w === width && p.h === height}
                  onClick={() => {
                    setWidth(p.w);
                    setHeight(p.h);
                  }}
                  className={cn(
                    "rounded-md border px-2.5 py-1 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    p.w === width && p.h === height
                      ? "border-primary bg-primary/15"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <Input aria-label={t("pixel.width")} className="w-20 font-mono" inputMode="numeric" value={width || ""} onChange={dim(setWidth)} />
              <span className="text-muted-foreground">×</span>
              <Input aria-label={t("pixel.height")} className="w-20 font-mono" inputMode="numeric" value={height || ""} onChange={dim(setHeight)} />
              <span className="text-xs text-muted-foreground">px · 1–4096</span>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("newProject.cancel")}
            </Button>
            <Button type="submit" disabled={!valid}>
              {t("newProject.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
