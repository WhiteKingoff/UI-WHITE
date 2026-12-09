import { FolderOpen, Plus, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { formatHotkey, openProjectFromDisk } from "@/app/commands";
import { Logo } from "@/app/Logo";
import { Preferences } from "@/app/Preferences";
import { useApp } from "@/app/store";
import { useResolvedTheme } from "@/app/theme";
import { StarsBackground } from "@/components/animate-ui/backgrounds/stars";
import { Button } from "@/components/ui/button";
import { api, errorText, type RecentEntry } from "@/lib/ipc";

function useRelativeTime() {
  const { t } = useTranslation();
  return (unixSecs: number) => {
    const mins = Math.floor((Date.now() / 1000 - unixSecs) / 60);
    if (mins < 1) return t("time.now");
    if (mins < 60) return t("time.min", { n: mins });
    if (mins < 60 * 24) return t("time.hour", { n: Math.floor(mins / 60) });
    return t("time.day", { n: Math.floor(mins / (60 * 24)) });
  };
}

export function StartScreen() {
  const { t } = useTranslation();
  const relative = useRelativeTime();
  const dark = useResolvedTheme() === "dark";
  const setProject = useApp((s) => s.setProject);
  const setNewProjectOpen = useApp((s) => s.setNewProjectOpen);
  const [recent, setRecent] = useState<RecentEntry[] | null>(null);

  useEffect(() => {
    api.listRecent().then(setRecent, () => setRecent([]));
  }, []);

  const open = useCallback(
    async (path: string) => {
      try {
        setProject(await api.openProject(path));
      } catch (e) {
        toast.error(errorText(e));
      }
    },
    [setProject],
  );

  const remove = async (path: string) => {
    try {
      setRecent(await api.removeRecent(path));
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  return (
    <StarsBackground
      starColor={dark ? "#9db8ff" : "#5b6b8c"}
      className="flex h-full flex-col bg-background bg-none"
    >
      <div className="relative z-10 flex justify-end p-3">
        <Preferences />
      </div>

      <main className="relative z-10 mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 overflow-hidden px-6 pb-10">
        <motion.header
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          className="flex items-center gap-4 pt-[8vh]"
        >
          <Logo size={56} />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">UI White</h1>
            <p className="text-sm text-muted-foreground">{t("app.tagline")}</p>
          </div>
        </motion.header>

        <div className="flex gap-2">
          <Button size="lg" onClick={() => setNewProjectOpen(true)}>
            <Plus data-icon="inline-start" />
            {t("start.newProject")}
            <kbd className="ml-2 font-mono text-[11px] opacity-60">{formatHotkey("mod+n")}</kbd>
          </Button>
          <Button
            size="lg"
            variant="outline"
            onClick={() => void openProjectFromDisk(t("start.pickTitle"), t("start.browserOnly"))}
          >
            <FolderOpen data-icon="inline-start" />
            {t("start.openProject")}
            <kbd className="ml-2 font-mono text-[11px] opacity-60">{formatHotkey("mod+o")}</kbd>
          </Button>
        </div>

        <section className="flex min-h-0 flex-1 flex-col gap-2">
          <h2 className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
            {t("start.recent")}
          </h2>
          {recent !== null && recent.length === 0 && (
            <div className="rounded-xl border border-dashed p-8 text-center">
              <p className="font-medium">{t("start.emptyTitle")}</p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{t("start.emptyText")}</p>
            </div>
          )}
          <ul className="-mx-2 flex min-h-0 flex-col gap-0.5 overflow-y-auto px-2">
            <AnimatePresence initial={false}>
              {recent?.map((entry) => (
                <motion.li
                  key={entry.path}
                  layout
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: -8 }}
                  transition={{ duration: 0.15 }}
                  className="group relative"
                >
                  <button
                    type="button"
                    onClick={() => void open(entry.path)}
                    className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-md bg-primary/15 font-mono text-sm font-semibold text-primary">
                      {entry.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{entry.name}</span>
                      <span className="block truncate font-mono text-xs text-muted-foreground">{entry.path}</span>
                    </span>
                    <span className="shrink-0 pr-8 text-right text-xs text-muted-foreground">
                      <span className="block font-mono">{entry.mcVersion}</span>
                      <span className="block">{relative(entry.openedAt)}</span>
                    </span>
                  </button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("start.remove")}
                    title={t("start.remove")}
                    onClick={() => void remove(entry.path)}
                    className="absolute top-1/2 right-2 -translate-y-1/2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    <X />
                  </Button>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </section>
      </main>
    </StarsBackground>
  );
}
