import { Construction, Search, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { formatHotkey } from "@/app/commands";
import { Logo } from "@/app/Logo";
import { Preferences } from "@/app/Preferences";
import { MODES, useApp } from "@/app/store";
import { Button } from "@/components/ui/button";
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

function PanelTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="border-b px-3 py-2 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
      {children}
    </h3>
  );
}

export function Workspace({ project }: { project: ProjectInfo }) {
  const { t } = useTranslation();
  const mode = useApp((s) => s.mode);
  const setProject = useApp((s) => s.setProject);
  const setPaletteOpen = useApp((s) => s.setPaletteOpen);
  const { manifest } = project;
  const codepoint = `U+${manifest.codepointStart.toString(16).toUpperCase().padStart(4, "0")}`;

  return (
    <div className="grid h-full grid-rows-[auto_1fr_auto] bg-background">
      <header className="flex h-11 items-center gap-3 border-b px-3">
        <Logo size={22} />
        <span className="max-w-48 truncate text-sm font-semibold">{manifest.name}</span>
        <ModeTabs />
        <div className="flex-1" />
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

      <div className="grid min-h-0 grid-cols-[3rem_1fr_17rem]">
        <aside className="border-r" aria-label={t("workspace.tools")} />

        <main className="canvas-backdrop relative grid min-w-0 place-items-center overflow-hidden">
          <AnimatePresence mode="wait">
            <motion.div
              key={mode}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12 }}
              className="max-w-sm rounded-xl border bg-card/90 p-6 text-center shadow-sm backdrop-blur"
            >
              <Construction className="mx-auto mb-3 size-6 text-primary" />
              <p className="font-medium">
                {t(`modes.${mode}`)} — {t("workspace.soonTitle").toLowerCase()}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">{t(`workspace.soon.${mode}`)}</p>
            </motion.div>
          </AnimatePresence>
        </main>

        <aside className="grid grid-rows-2 border-l">
          <section>
            <PanelTitle>{t("workspace.inspector")}</PanelTitle>
          </section>
          <section className="border-t">
            <PanelTitle>{t("workspace.layers")}</PanelTitle>
          </section>
        </aside>
      </div>

      <footer className="flex h-7 items-center gap-3 border-t px-3 font-mono text-[11px] text-muted-foreground">
        <span>MC {manifest.mcVersion}</span>
        <span>{manifest.namespace}</span>
        <span>{codepoint}</span>
        <span className="flex-1 truncate text-right" title={project.path}>
          {project.path}
        </span>
      </footer>
    </div>
  );
}
