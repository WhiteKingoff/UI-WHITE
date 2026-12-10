import { Blend, Circle, Eraser, Grip, Lasso, Move, PaintBucket, Pencil, Pipette, Slash, Square, SquareDashed, SunMoon, Type, WandSparkles } from "lucide-react";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { IconButton } from "./controls";
import { TOOL_KEYS, type ToolId, usePixel } from "./store";

const ICONS: Record<ToolId, React.ReactNode> = {
  pencil: <Pencil />,
  eraser: <Eraser />,
  fill: <PaintBucket />,
  line: <Slash />,
  rect: <Square />,
  ellipse: <Circle />,
  picker: <Pipette />,
  move: <Move />,
  select: <SquareDashed />,
  lasso: <Lasso />,
  wand: <WandSparkles />,
  dither: <Grip />,
  shade: <SunMoon />,
  gradient: <Blend />,
  text: <Type />,
};

/** Tools by what they do: placing, selecting, painting, shapes, sampling. */
const GROUPS: ToolId[][] = [["move"], ["select", "lasso", "wand"], ["pencil", "eraser", "fill", "dither", "shade", "gradient"], ["line", "rect", "ellipse", "text"], ["picker"]];

export function ToolRail() {
  const { t } = useTranslation();
  // Some tools have no Shift behaviour: their entry is empty.
  const shiftHints = t("pixel.shiftHints", { returnObjects: true }) as Record<string, string>;
  const tool = usePixel((s) => s.tool);
  const set = usePixel((s) => s.set);
  return (
    <aside data-tour="tools" className="flex flex-col items-center gap-1 overflow-y-auto border-r py-2 [scrollbar-width:none]" aria-label={t("workspace.tools")}>
      {GROUPS.map((group, i) => (
        <Fragment key={group[0]}>
          {i > 0 && <span className="my-0.5 h-px w-5 bg-border" />}
          {group.map((id) => (
            <IconButton
              key={id}
              className="size-8 border bg-card"
              active={tool === id}
              title={`${t(`pixel.tools.${id}`)} (${TOOL_KEYS[id]})${shiftHints[id] ? `\n${shiftHints[id]}` : ""}`}
              onClick={() => set({ tool: id })}
            >
              {ICONS[id]}
            </IconButton>
          ))}
        </Fragment>
      ))}
    </aside>
  );
}
