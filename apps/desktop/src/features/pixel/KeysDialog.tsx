/**
 * Every shortcut of the pixel editor on one sheet (F1 or ?). The keys follow
 * Aseprite's defaults, so muscle memory from there works here.
 */
import { useTranslation } from "react-i18next";
import { formatHotkey } from "@/app/commands";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TOOL_KEYS, TOOLS, usePixel } from "./store";

type Row = [keys: string[], label: string];

function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="flex shrink-0 flex-wrap justify-end gap-1">
      {keys.map((k) => (
        <kbd key={k} className="rounded border bg-muted/60 px-1.5 py-px font-mono text-[11px] text-foreground">
          {k}
        </kbd>
      ))}
    </span>
  );
}

function Group({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <section className="break-inside-avoid pb-4">
      <h3 className="mb-1.5 text-xs font-medium tracking-wider text-muted-foreground uppercase">{title}</h3>
      <ul className="grid gap-1">
        {rows.map(([keys, label]) => (
          <li key={`${keys.join(" ")}|${label}`} className="flex items-center justify-between gap-3 text-sm">
            <span className="min-w-0">{label}</span>
            <Keys keys={keys} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function KeysDialog() {
  const { t } = useTranslation();
  const open = usePixel((s) => s.keysOpen);
  const set = usePixel((s) => s.set);
  const k = (key: string) => t(`pixel.keys.${key}`);
  const mod = (combo: string) => formatHotkey(combo);

  const tools: Row[] = TOOLS.map((id) => [[TOOL_KEYS[id]], t(`pixel.tools.${id}`)]);
  const drawing: Row[] = [
    [[k("leftClick")], k("drawPrimary")],
    [[k("rightClick")], k("drawSecondary")],
    [["Alt"], k("pickColor")],
    [["Shift"], k("straightLine")],
    [["X"], k("swapColors")],
    [["[", "]"], k("brushSize")],
  ];
  const view: Row[] = [
    [[k("wheel")], k("zoom")],
    [["1", "2", "3", "4", "5", "6"], k("zoomLevels")],
    [[mod("mod+0")], k("fit")],
    [[k("space"), k("middleButton")], k("pan")],
    [[mod("mod+'")], k("grid")],
    [["Tab"], k("panels")],
  ];
  const frames: Row[] = [
    [["Enter"], k("play")],
    [["←", "→"], k("frame")],
    [[",", "."], k("frame")],
    [["Home", "End"], k("firstLast")],
    [["Alt+N"], k("newFrame")],
    [["Alt+B"], k("emptyFrame")],
    [["F3"], k("onion")],
  ];
  const layers: Row[] = [
    [["↑", "↓"], k("layer")],
    [["Shift+N"], k("newLayer")],
    [[mod("mod+j")], k("duplicateLayer")],
    [[mod("mod+e")], k("mergeDown")],
  ];
  const edit: Row[] = [
    [[mod("mod+z"), mod("mod+y")], k("undoRedo")],
    [[mod("mod+a"), mod("mod+d")], k("selectAllNone")],
    [[mod("mod+c"), mod("mod+x"), mod("mod+v")], k("clipboard")],
    [["Del"], k("clear")],
    [["Shift+H", "Shift+V"], k("flip")],
    [[k("arrows")], k("nudge")],
    [[mod("mod+s")], k("save")],
  ];

  return (
    <Dialog open={open} onOpenChange={(next) => set({ keysOpen: next })}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{k("title")}</DialogTitle>
          <DialogDescription>{k("hint")}</DialogDescription>
        </DialogHeader>
        <div className="columns-1 gap-8 sm:columns-2">
          <Group title={k("tools")} rows={tools} />
          <Group title={k("drawing")} rows={drawing} />
          <Group title={k("view")} rows={view} />
          <Group title={k("frames")} rows={frames} />
          <Group title={k("layers")} rows={layers} />
          <Group title={k("edit")} rows={edit} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
