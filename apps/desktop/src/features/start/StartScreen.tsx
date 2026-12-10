/**
 * The first screen: carry on with the last project in one click, start a new
 * one (empty or from a ready-made set), open a folder, or pick a recent project.
 */
import { ArrowRight, Boxes, Captions, Clock, FolderOpen, Gauge, LayoutGrid, MessageSquareText, Palette, Plus, Search, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { formatHotkey, openProjectFromDisk } from "@/app/commands";
import { Logo } from "@/app/Logo";
import { Preferences } from "@/app/Preferences";
import { type StartIntent, useApp } from "@/app/store";
import { useResolvedTheme } from "@/app/theme";
import { StarsBackground } from "@/components/animate-ui/backgrounds/stars";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Category } from "@/features/presets/presets";
import { api, errorText, type RecentEntry } from "@/lib/ipc";
import { cn } from "@/lib/utils";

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

/** Quick starts: a new project that opens in this editor with these presets. */
const QUICK: { category: Category; intent: StartIntent; icon: typeof Boxes; tone: string }[] = [
  { category: "kits", intent: { mode: "menus", category: "kits" }, icon: Boxes, tone: "text-sky-400 bg-sky-400/10" },
  { category: "menus", intent: { mode: "menus", category: "menus" }, icon: LayoutGrid, tone: "text-amber-400 bg-amber-400/10" },
  { category: "huds", intent: { mode: "hud", category: "huds" }, icon: Gauge, tone: "text-rose-400 bg-rose-400/10" },
  { category: "dialogs", intent: { mode: "dialogs", category: "dialogs" }, icon: MessageSquareText, tone: "text-emerald-400 bg-emerald-400/10" },
  { category: "holograms", intent: { mode: "holograms", category: "holograms" }, icon: Captions, tone: "text-violet-400 bg-violet-400/10" },
  { category: "art", intent: { mode: "icons", category: "art" }, icon: Palette, tone: "text-orange-400 bg-orange-400/10" },
];

/** A steady colour per project, so the same project is easy to spot. */
function avatarTone(name: string): string {
  const tones = ["bg-sky-500/15 text-sky-400", "bg-amber-500/15 text-amber-400", "bg-emerald-500/15 text-emerald-400", "bg-rose-500/15 text-rose-400", "bg-violet-500/15 text-violet-400", "bg-primary/15 text-primary"];
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return tones[h % tones.length];
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded border bg-muted/60 px-1.5 py-px font-mono text-[11px] text-muted-foreground">{children}</kbd>;
}

export function StartScreen() {
  const { t } = useTranslation();
  const relative = useRelativeTime();
  const dark = useResolvedTheme() === "dark";
  const setProject = useApp((s) => s.setProject);
  const startNewProject = useApp((s) => s.startNewProject);
  const [recent, setRecent] = useState<RecentEntry[] | null>(null);
  const [query, setQuery] = useState("");
  const [opening, setOpening] = useState<string | null>(null);

  useEffect(() => {
    api.listRecent().then(setRecent, () => setRecent([]));
  }, []);

  const remove = useCallback(async (path: string) => {
    try {
      setRecent(await api.removeRecent(path));
    } catch (e) {
      toast.error(errorText(e));
    }
  }, []);

  const open = useCallback(
    async (entry: RecentEntry) => {
      setOpening(entry.path);
      try {
        setProject(await api.openProject(entry.path));
      } catch (e) {
        // Usually a moved or deleted folder: offer to forget it right there.
        toast.error(t("start.openFailed", { name: entry.name }), {
          description: errorText(e),
          action: { label: t("start.remove"), onClick: () => void remove(entry.path) },
        });
      } finally {
        setOpening(null);
      }
    },
    [setProject, remove, t],
  );

  const last = recent?.[0] ?? null;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rest = recent ?? [];
    return q ? rest.filter((r) => r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q)) : rest;
  }, [recent, query]);

  return (
    <StarsBackground starColor={dark ? "#9db8ff" : "#5b6b8c"} className="flex h-full flex-col bg-background bg-none">
      <div className="relative z-10 flex items-center justify-end gap-2 p-3">
        <Preferences />
      </div>

      <main className="relative z-10 mx-auto grid min-h-0 w-full max-w-6xl flex-1 gap-10 overflow-y-auto px-8 pb-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        {/* Left: who we are, what to do next. */}
        <div className="flex flex-col gap-7 pt-[4vh]">
          <motion.header initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="flex items-center gap-4">
            <Logo size={56} />
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">UI White</h1>
              <p className="text-sm text-muted-foreground">{t("app.tagline")}</p>
            </div>
          </motion.header>
          <p className="-mt-3 max-w-md text-sm leading-relaxed text-muted-foreground">{t("start.pitch")}</p>

          {last && (
            <motion.button
              type="button"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: 0.05 }}
              disabled={opening !== null}
              onClick={() => void open(last)}
              className="group flex items-center gap-4 rounded-xl border border-primary/40 bg-primary/10 p-4 text-left outline-none transition-colors hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70"
              aria-label={t("start.continue", { name: last.name })}
            >
              <span className={cn("grid size-11 shrink-0 place-items-center rounded-lg font-mono text-lg font-semibold", avatarTone(last.name))}>{last.name.slice(0, 1).toUpperCase()}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-medium tracking-wide text-primary uppercase">{t("start.continueLabel")}</span>
                <span className="block truncate text-base font-semibold">{last.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  MC {last.mcVersion} · {relative(last.openedAt)}
                </span>
              </span>
              <ArrowRight className="size-5 shrink-0 text-primary transition-transform group-hover:translate-x-0.5" />
            </motion.button>
          )}

          <div className="flex flex-wrap gap-2">
            <Button size="lg" variant={last ? "outline" : "default"} onClick={() => startNewProject()}>
              <Plus data-icon="inline-start" />
              {t("start.newProject")}
              <kbd className="ml-2 font-mono text-[11px] opacity-60">{formatHotkey("mod+n")}</kbd>
            </Button>
            <Button size="lg" variant="outline" onClick={() => void openProjectFromDisk(t("start.pickTitle"), t("start.browserOnly"))}>
              <FolderOpen data-icon="inline-start" />
              {t("start.openProject")}
              <kbd className="ml-2 font-mono text-[11px] opacity-60">{formatHotkey("mod+o")}</kbd>
            </Button>
          </div>

          <section className="flex flex-col gap-2.5" aria-labelledby="quick-start">
            <div>
              <h2 id="quick-start" className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
                {t("start.quickTitle")}
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground/80">{t("start.quickHint")}</p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {QUICK.map(({ category, intent, icon: Icon, tone }) => (
                <button
                  key={category}
                  type="button"
                  onClick={() => startNewProject(intent)}
                  className="flex flex-col gap-2 rounded-lg border bg-card/70 p-3 text-left outline-none backdrop-blur transition-colors hover:border-foreground/20 hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className={cn("grid size-8 place-items-center rounded-md", tone)}>
                    <Icon className="size-4" />
                  </span>
                  <span className="text-sm font-medium leading-tight">{t(`start.quick.${category}.title`)}</span>
                  <span className="text-xs leading-snug text-muted-foreground">{t(`start.quick.${category}.text`)}</span>
                </button>
              ))}
            </div>
          </section>
        </div>

        {/* Right: every project opened before. */}
        <section className="flex min-h-0 flex-col gap-2 pt-[4vh]" aria-labelledby="recent-title">
          <div className="flex items-center gap-2">
            <h2 id="recent-title" className="flex-1 text-xs font-medium tracking-wider text-muted-foreground uppercase">
              {t("start.recent")}
              {recent && recent.length > 0 && <span className="ml-1.5 text-muted-foreground/60">{recent.length}</span>}
            </h2>
          </div>
          {recent && recent.length > 5 && (
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("start.search")} className="h-8 pl-8" aria-label={t("start.search")} />
            </div>
          )}

          {recent !== null && recent.length === 0 && (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed bg-card/40 p-8 text-center backdrop-blur">
              <Clock className="size-6 text-muted-foreground" />
              <div>
                <p className="font-medium">{t("start.emptyTitle")}</p>
                <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{t("start.emptyText")}</p>
              </div>
              <Button onClick={() => startNewProject()}>
                <Plus data-icon="inline-start" />
                {t("start.newProject")}
              </Button>
            </div>
          )}
          {recent && recent.length > 0 && shown.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">{t("start.nothingFound")}</p>}

          <ul className="-mx-2 flex min-h-0 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
            <AnimatePresence initial={false}>
              {shown.map((entry) => (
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
                    disabled={opening !== null}
                    onClick={() => void open(entry)}
                    title={entry.path}
                    className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70"
                  >
                    <span className={cn("grid size-9 shrink-0 place-items-center rounded-md font-mono text-sm font-semibold", avatarTone(entry.name))}>{entry.name.slice(0, 1).toUpperCase()}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{entry.name}</span>
                      <span className="block truncate font-mono text-xs text-muted-foreground">{entry.path}</span>
                    </span>
                    <span className="shrink-0 pr-8 text-right text-xs text-muted-foreground">
                      <span className="block font-mono">{entry.mcVersion}</span>
                      <span className="block">{opening === entry.path ? t("start.opening") : relative(entry.openedAt)}</span>
                    </span>
                  </button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("start.remove")}
                    title={t("start.removeHint")}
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

      <footer className="relative z-10 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 border-t border-border/50 px-6 py-2.5 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <Kbd>{formatHotkey("mod+k")}</Kbd> {t("start.keys.palette")}
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd>{formatHotkey("mod+n")}</Kbd> {t("start.keys.new")}
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd>{formatHotkey("mod+o")}</Kbd> {t("start.keys.open")}
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd>{formatHotkey("mod+1")}–8</Kbd> {t("start.keys.modes")}
        </span>
      </footer>
    </StarsBackground>
  );
}
