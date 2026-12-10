/**
 * One registry feeds both the command palette and global hotkeys, so every
 * action is discoverable in Ctrl+K and shows its shortcut there.
 */
import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api, errorText, isDesktop } from "@/lib/ipc";
import { saveVersion } from "@/features/history/HistoryDialog";
import { MODE_PRESETS, MODES, useApp } from "./store";
import { overlayOpen } from "@/lib/hotkeys";
import { MODE_TOUR } from "./Tour";

export interface Command {
  id: string;
  group: "project" | "view" | "settings";
  title: string;
  /** Normalised combo: `mod+k`, `mod+shift+p`, `mod+1`. `mod` = Ctrl (Cmd on macOS). */
  hotkey?: string;
  run(): void;
}

const isMac = navigator.platform.toLowerCase().includes("mac");

export function formatHotkey(hotkey: string): string {
  return hotkey
    .split("+")
    .map((part) =>
      part === "mod" ? (isMac ? "⌘" : "Ctrl") : part.length === 1 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1),
    )
    .join(isMac ? "" : "+");
}

function comboOf(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (isMac ? e.metaKey : e.ctrlKey) parts.push("mod");
  if (e.shiftKey) parts.push("shift");
  if (e.altKey) parts.push("alt");
  // `code` keeps shortcuts working on non-latin layouts (Ctrl+K on a Russian layout).
  const key = e.code.startsWith("Key")
    ? e.code.slice(3).toLowerCase()
    : e.code.startsWith("Digit")
      ? e.code.slice(5)
      : e.key.toLowerCase();
  parts.push(key);
  return parts.join("+");
}

export async function openProjectFromDisk(pickTitle: string, unavailable: string) {
  if (!isDesktop) {
    toast.info(unavailable);
    return;
  }
  try {
    const dir = await api.pickFolder(pickTitle);
    if (dir) useApp.getState().setProject(await api.openProject(dir));
  } catch (e) {
    toast.error(errorText(e));
  }
}

export function useCommands(): Command[] {
  const { t } = useTranslation();
  const hasProject = useApp((s) => s.project !== null);

  return useMemo(() => {
    const app = useApp.getState;
    const list: Command[] = [
      {
        id: "project.new",
        group: "project",
        title: t("start.newProject"),
        hotkey: "mod+n",
        run: () => app().startNewProject(),
      },
      {
        id: "project.open",
        group: "project",
        title: t("start.openProject"),
        hotkey: "mod+o",
        run: () => void openProjectFromDisk(t("start.pickTitle"), t("start.browserOnly")),
      },
    ];
    if (hasProject) {
      list.push({
        id: "project.close",
        group: "project",
        title: t("commands.closeProject"),
        hotkey: "mod+shift+w",
        run: () => app().setProject(null),
      });
      list.push({
        id: "library.open",
        group: "project",
        title: t("library.open"),
        run: () => app().setShelfOpen(!app().shelfOpen),
      });
      list.push({
        id: "deploy.open",
        group: "project",
        title: t("deploy.title"),
        hotkey: "mod+shift+u",
        run: () => app().setDeployOpen(true),
      });
      list.push({
        id: "presets.open",
        group: "project",
        title: t("presets.title"),
        hotkey: "mod+shift+p",
        run: () => app().openPresets(MODE_PRESETS[app().mode]),
      });
      list.push({
        id: "tour.start",
        group: "project",
        title: t("tour.command"),
        run: () => app().startTour("workspace"),
      });
      list.push({
        id: "tour.section",
        group: "project",
        title: t("tour.sectionCommand"),
        run: () => app().startTour(MODE_TOUR[app().mode] ?? "workspace"),
      });
      list.push({
        id: "history.open",
        group: "project",
        title: t("history.title"),
        hotkey: "mod+shift+h",
        run: () => app().setHistoryOpen(true),
      });
      list.push({
        id: "history.save",
        group: "project",
        title: t("history.saveCommand"),
        run: () => {
          const project = app().project;
          if (project) saveVersion(project.path, "", t).catch((e) => toast.error(errorText(e)));
        },
      });
      list.push({
        id: "library.manage",
        group: "project",
        title: t("library.title"),
        run: () => app().setLibraryOpen(true),
      });
      MODES.forEach((mode, i) =>
        list.push({
          id: `view.${mode}`,
          group: "view",
          title: t("commands.goTo", { mode: t(`modes.${mode}`) }),
          hotkey: `mod+${i + 1}`,
          run: () => app().setMode(mode),
        }),
      );
    }
    list.push(
      { id: "theme.dark", group: "settings", title: t("commands.themeDark"), run: () => app().setTheme("dark") },
      { id: "theme.light", group: "settings", title: t("commands.themeLight"), run: () => app().setTheme("light") },
      { id: "theme.system", group: "settings", title: t("commands.themeSystem"), run: () => app().setTheme("system") },
      { id: "lang.ru", group: "settings", title: t("commands.langRu"), run: () => app().setLocale("ru") },
      { id: "lang.en", group: "settings", title: t("commands.langEn"), run: () => app().setLocale("en") },
    );
    return list;
  }, [t, hasProject]);
}

export function useHotkeys(commands: Command[]) {
  useEffect(() => {
    const byCombo = new Map(commands.filter((c) => c.hotkey).map((c) => [c.hotkey!, c]));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const combo = comboOf(e);
      if (combo === "mod+k") {
        e.preventDefault();
        const app = useApp.getState();
        app.setPaletteOpen(!app.paletteOpen);
        return;
      }
      // Behind an open dialog (export, deploy, history…) the app's shortcuts wait.
      if (overlayOpen()) return;
      const command = byCombo.get(combo);
      if (command) {
        e.preventDefault();
        command.run();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [commands]);
}
