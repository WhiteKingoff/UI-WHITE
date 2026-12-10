import { History, Library, Loader2, Search, Sparkles, Upload, X } from "lucide-react";
import { motion } from "motion/react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { formatHotkey } from "@/app/commands";
import { Logo } from "@/app/Logo";
import { Preferences } from "@/app/Preferences";
import { MODE_PRESETS, MODES, SHELF_MODES, useApp } from "@/app/store";
import { Button } from "@/components/ui/button";
import { DeployDialog } from "@/features/deploy/DeployDialog";
import { AUTO_EVERY_MS, takeSnapshot } from "@/features/history/history";
import { HistoryDialog } from "@/features/history/HistoryDialog";
import { PresetsDialog } from "@/features/presets/PresetsDialog";
import { DialogEditor } from "@/features/dialog/DialogEditor";
import { HoloEditor } from "@/features/holo/HoloEditor";
import { PluginsEditor } from "@/features/plugins/PluginsEditor";
import { HudEditor } from "@/features/hud/HudEditor";
import { LibraryDialog } from "@/features/library/Library";
import { LibraryShelf } from "@/features/library/Shelf";
import { MenuEditor } from "@/features/menu/MenuEditor";
import { PixelEditor } from "@/features/pixel/PixelEditor";
import type { ProjectInfo } from "@/lib/ipc";
import { cn } from "@/lib/utils";

function ModeTabs() {
  const { t } = useTranslation();
  const mode = useApp((s) => s.mode);
  const setMode = useApp((s) => s.setMode);
  return (
    <nav className="flex items-center gap-0.5 rounded-lg bg-muted p-0.5" aria-label="Modes">
      {MODES.map((m) => (
        <button
          key={m}
          type="button"
          aria-current={m === mode ? "page" : undefined}
          onClick={() => setMode(m)}
          className={cn(
            "relative rounded-md px-3 py-1 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
            m === mode ? "text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {m === mode && (
            <motion.span
              layoutId="mode-pill"
              className="absolute inset-0 rounded-md bg-background shadow-sm ring-1 ring-foreground/10"
              transition={{ type: "spring", stiffness: 500, damping: 40 }}
            />
          )}
          <span className="relative">{t(`modes.${m}`)}</span>
        </button>
      ))}
    </nav>
  );
}

/** Automatic snapshots: shortly after opening, then on a timer; each only if something changed. */
function useAutoSnapshots(project: string) {
  useEffect(() => {
    const snap = (reason: "open" | "timer") => {
      if (useApp.getState().restoring) return;
      takeSnapshot(project, reason).catch((e) => console.warn("snapshot failed", e));
    };
    const first = window.setTimeout(() => snap("open"), 3000);
    const timer = window.setInterval(() => snap("timer"), AUTO_EVERY_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [project]);
}

export function Workspace({ project }: { project: ProjectInfo }) {
  const { t } = useTranslation();
  useAutoSnapshots(project.path);
  const restoring = useApp((s) => s.restoring);
  const setHistoryOpen = useApp((s) => s.setHistoryOpen);
  const mode = useApp((s) => s.mode);
  const setProject = useApp((s) => s.setProject);
  const setPaletteOpen = useApp((s) => s.setPaletteOpen);
  const shelfOpen = useApp((s) => s.shelfOpen);
  const setShelfOpen = useApp((s) => s.setShelfOpen);
  const setDeployOpen = useApp((s) => s.setDeployOpen);
  const openPresets = useApp((s) => s.openPresets);
  // Installing a pack changes files under the editors: they start over when it does.
  const revision = useApp((s) => s.assetsRevision);
  const { manifest } = project;
  const codepoint = `U+${manifest.codepointStart.toString(16).toUpperCase().padStart(4, "0")}`;

  return (
    <div className="grid h-full grid-rows-[auto_minmax(0,1fr)_auto] bg-background">
      <header className="flex h-11 items-center gap-3 border-b px-3">
        <Logo size={22} />
        <span className="max-w-48 truncate text-sm font-semibold">{manifest.name}</span>
        <ModeTabs />
        <div className="flex-1" />
        {SHELF_MODES.includes(mode) && (
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={shelfOpen}
            className={cn("text-muted-foreground", shelfOpen && "bg-muted text-foreground")}
            onClick={() => setShelfOpen(!shelfOpen)}
          >
            <Library data-icon="inline-start" />
            {t("library.open")}
          </Button>
        )}
        <Button variant="ghost" size="sm" className="text-muted-foreground" title={`${t("presets.title")} (${formatHotkey("mod+shift+p")})`} onClick={() => openPresets(MODE_PRESETS[mode])}>
          <Sparkles data-icon="inline-start" />
          {t("presets.button")}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground"
          aria-label={t("history.title")}
          title={`${t("history.title")} (${formatHotkey("mod+shift+h")})`}
          onClick={() => setHistoryOpen(true)}
        >
          <History />
        </Button>
        <Button size="sm" title={`${t("deploy.title")} (${formatHotkey("mod+shift+u")})`} onClick={() => setDeployOpen(true)}>
          <Upload data-icon="inline-start" />
          {t("deploy.button")}
        </Button>
        <Button variant="outline" size="sm" className="text-muted-foreground" onClick={() => setPaletteOpen(true)}>
          <Search data-icon="inline-start" />
          {t("workspace.search")}
          <kbd className="ml-2 font-mono text-[11px] opacity-70">{formatHotkey("mod+k")}</kbd>
        </Button>
        <Preferences />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("commands.closeProject")}
          title={`${t("commands.closeProject")} (${formatHotkey("mod+shift+w")})`}
          onClick={() => setProject(null)}
        >
          <X />
        </Button>
      </header>

      <div className="relative min-h-0">
      {restoring ? (
        // Editors stay closed while a version is put back, so they cannot save over it.
        <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t("history.restoring")}
        </div>
      ) : mode === "textures" || mode === "icons" ? (
        // Keyed so switching project or kind starts a clean editor.
        <PixelEditor key={`${project.path}|${mode}|${revision}`} project={project} kind={mode} />
      ) : mode === "menus" || mode === "flows" ? (
        // One editor for both modes, so the open menu and the selected slot survive the switch.
        <MenuEditor key={`${project.path}|${revision}`} project={project} view={mode === "flows" ? "flow" : "design"} />
      ) : mode === "hud" ? (
        <HudEditor key={`${project.path}|${revision}`} project={project} />
      ) : mode === "dialogs" ? (
        <DialogEditor key={`${project.path}|${revision}`} project={project} />
      ) : mode === "holograms" ? (
        <HoloEditor key={`${project.path}|${revision}`} project={project} />
      ) : (
        <PluginsEditor key={`${project.path}|${revision}`} project={project} />
      )}
      <LibraryShelf />
      </div>

      <LibraryDialog project={project} />
      <DeployDialog key={project.path} project={project} />
      <PresetsDialog project={project} />
      <HistoryDialog key={`history|${project.path}`} project={project} />

      <footer className="flex h-7 items-center gap-3 border-t px-3 font-mono text-[11px] text-muted-foreground">
        <span>MC {manifest.mcVersion}</span>
        <span>{manifest.namespace}</span>
        <span title={t("workspace.codepointStart")}>{codepoint}</span>
        <span className="flex-1 truncate text-right" title={project.path}>
          {project.path}
        </span>
      </footer>
    </div>
  );
}
