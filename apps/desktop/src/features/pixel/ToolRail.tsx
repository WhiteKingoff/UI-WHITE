import { Circle, Eraser, Move, PaintBucket, Pencil, Pipette, Slash, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "./controls";
import { TOOL_KEYS, TOOLS, type ToolId, usePixel } from "./store";

const ICONS: Record<ToolId, React.ReactNode> = {
  pencil: <Pencil />,
  eraser: <Eraser />,
  fill: <PaintBucket />,
  line: <Slash />,
  rect: <Square />,
  ellipse: <Circle />,
  picker: <Pipette />,
  move: <Move />,
};

export function ToolRail() {
  const { t } = useTranslation();
  const tool = usePixel((s) => s.tool);
  const set = usePixel((s) => s.set);
  return (
    <aside className="flex flex-col items-center gap-1 border-r py-2" aria-label={t("workspace.tools")}>
      {TOOLS.map((id) => (
        <IconButton
          key={id}
          className="size-8"
          active={tool === id}
          title={`${t(`pixel.tools.${id}`)} (${TOOL_KEYS[id]})`}
          onClick={() => set({ tool: id })}
        >
          {ICONS[id]}
        </IconButton>
      ))}
    </aside>
  );
}
