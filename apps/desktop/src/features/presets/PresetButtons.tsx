import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { type PresetFocus, useApp } from "@/app/store";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/features/pixel/controls";
import type { Category } from "./presets";

/** The gallery opened on one category, from an editor's list header. */
export function PresetsIconButton({ category }: { category: Category }) {
  const { t } = useTranslation();
  const openPresets = useApp((s) => s.openPresets);
  return (
    <IconButton title={t(`presets.from.${category}`)} onClick={() => openPresets(category)}>
      <Sparkles />
    </IconButton>
  );
}

/** The same, as a button for an editor's empty screen. */
export function PresetsButton({ category, className }: { category: Category; className?: string }) {
  const { t } = useTranslation();
  const openPresets = useApp((s) => s.openPresets);
  return (
    <Button variant="outline" className={className} onClick={() => openPresets(category)}>
      <Sparkles data-icon="inline-start" />
      {t("presets.fromShort")}
    </Button>
  );
}

/**
 * What an editor opens first: the thing a preset just added, if it is of this
 * editor's kind and in its list, else the first of the list. The focus is used up.
 */
export function firstToOpen<T>(kind: PresetFocus["kind"], list: T[], nameOf: (item: T) => string): T | undefined {
  const focus = useApp.getState().presetFocus;
  if (focus?.kind === kind) {
    const found = list.find((item) => nameOf(item) === focus.name);
    if (found !== undefined) {
      useApp.getState().setPresetFocus(null);
      return found;
    }
  }
  // Coming back to this mode: what was open before.
  const last = useApp.getState().lastOpen[kind];
  return list.find((item) => nameOf(item) === last) ?? list[0];
}
