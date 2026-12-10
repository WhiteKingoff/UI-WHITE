import { ClipboardPaste, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { parsePaletteText, toHex } from "./color";
import { Swatch } from "./ColorPanel";
import { IconButton, PanelTitle } from "./controls";
import { BUILTIN_PALETTES, type Palette } from "./palettes";
import { usePixel } from "./store";

export function PalettePanel({ onChange }: { onChange(palettes: Palette[]): void }) {
  const { t } = useTranslation();
  const paletteId = usePixel((s) => s.paletteId);
  const primary = usePixel((s) => s.primary);
  const project = usePixel((s) => s.projectPalettes);
  const set = usePixel((s) => s.set);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [name, setName] = useState("");
  const [text, setText] = useState("");

  const all = useMemo(() => [...project, ...BUILTIN_PALETTES], [project]);
  const current = all.find((p) => p.id === paletteId) ?? all[0];
  const parsed = useMemo(() => parsePaletteText(text), [text]);

  const update = (next: Palette[], select?: string) => {
    set({ projectPalettes: next, ...(select ? { paletteId: select } : {}) });
    onChange(next);
  };

  /** Adds the current colour to the selected project palette (creating one if needed). */
  const addColor = () => {
    const target = current.builtin ? project[0] : current;
    if (!target) {
      const id = `p${Date.now().toString(36)}`;
      update([{ id, name: t("pixel.projectPalette"), colors: [primary] }], id);
    } else if (!target.colors.includes(primary)) {
      update(
        project.map((p) => (p.id === target.id ? { ...p, colors: [...p.colors, primary] } : p)),
        target.id,
      );
    } else {
      set({ paletteId: target.id });
    }
  };

  const removeColor = (index: number) =>
    update(project.map((p) => (p.id === current.id ? { ...p, colors: p.colors.filter((_, i) => i !== index) } : p)));

  const importPalette = (e: React.FormEvent) => {
    e.preventDefault();
    if (parsed.length === 0) return;
    const id = `p${Date.now().toString(36)}`;
    update([{ id, name: name.trim() || t("pixel.importedPalette"), colors: parsed }, ...project], id);
    setImportOpen(false);
    setName("");
    setText("");
  };

  return (
    <section className="flex min-h-0 flex-col border-t">
      <PanelTitle
        actions={
          <>
            <IconButton title={t("pixel.addColor")} onClick={addColor}>
              <Plus />
            </IconButton>
            <IconButton title={t("pixel.importPalette")} onClick={() => setImportOpen(true)}>
              <ClipboardPaste />
            </IconButton>
            {/* Two clicks: a deleted palette cannot be undone. */}
            <IconButton
              title={confirmDelete ? t("pixel.deleteConfirm") : t("pixel.deletePalette")}
              disabled={current.builtin}
              className={cn(confirmDelete && "text-destructive")}
              onClick={() => {
                if (!confirmDelete) return setConfirmDelete(true);
                setConfirmDelete(false);
                update(project.filter((p) => p.id !== current.id), BUILTIN_PALETTES[0].id);
              }}
              onBlur={() => setConfirmDelete(false)}
            >
              <Trash2 />
            </IconButton>
          </>
        }
      >
        {t("pixel.palette")}
      </PanelTitle>
      <div className="flex min-h-0 flex-col gap-2 p-3">
        <select
          aria-label={t("pixel.palette")}
          className="h-7 w-full rounded-md border bg-background px-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
          value={current.id}
          onChange={(e) => set({ paletteId: e.target.value })}
        >
          {project.length > 0 && (
            <optgroup label={t("pixel.projectPalettes")}>
              {project.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label={t("pixel.builtinPalettes")}>
            {BUILTIN_PALETTES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </optgroup>
        </select>

        <div className="flex flex-wrap gap-1 overflow-y-auto">
          {current.colors.map((color, i) => (
            <button
              key={`${color}-${i}`}
              type="button"
              title={`${toHex(color)}${current.builtin ? "" : ` · ${t("pixel.removeColorHint")}`}`}
              onClick={(e) => (e.shiftKey && !current.builtin ? removeColor(i) : set({ primary: color }))}
              onContextMenu={(e) => {
                e.preventDefault();
                set({ secondary: color });
              }}
              className={`size-5 rounded-sm outline-none ring-1 focus-visible:ring-2 focus-visible:ring-ring ${
                color === primary ? "ring-2 ring-primary" : "ring-foreground/20 hover:ring-foreground/60"
              }`}
            >
              <Swatch color={color} className="size-full rounded-sm" />
            </button>
          ))}
          {current.colors.length === 0 && <p className="text-xs text-muted-foreground">{t("pixel.emptyPalette")}</p>}
        </div>
      </div>

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={importPalette} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>{t("pixel.importPalette")}</DialogTitle>
              <DialogDescription>{t("pixel.importPaletteHint")}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-1.5">
              <Label htmlFor="pal-name">{t("newProject.name")}</Label>
              <Input id="pal-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
            </div>
            <Textarea
              aria-label={t("pixel.importPalette")}
              autoFocus
              rows={5}
              spellCheck={false}
              className="font-mono text-xs"
              placeholder="https://colorhunt.co/palette/222831393e4600adb5eeeeee"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="flex min-h-5 flex-wrap gap-1">
              {parsed.map((c) => (
                <Swatch key={c} color={c} className="size-5 rounded-sm ring-1 ring-foreground/20" />
              ))}
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setImportOpen(false)}>
                {t("newProject.cancel")}
              </Button>
              <Button type="submit" disabled={parsed.length === 0}>
                {t("pixel.importCount", { count: parsed.length })}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
