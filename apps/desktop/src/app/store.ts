import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Category } from "@/features/presets/presets";
import type { ProjectInfo } from "@/lib/ipc";

export type Theme = "dark" | "light" | "system";
export type Locale = "ru" | "en";

export const MODES = ["textures", "icons", "menus", "flows", "hud", "dialogs", "holograms", "plugins"] as const;
export type Mode = (typeof MODES)[number];

/** The presets that fit each mode: the header button opens these. */
export const MODE_PRESETS: Record<Mode, Category> = {
  textures: "art",
  icons: "art",
  menus: "menus",
  flows: "menus",
  hud: "huds",
  dialogs: "dialogs",
  holograms: "holograms",
  plugins: "kits",
};

/** Modes whose canvas takes drops from the library shelf. */
export const SHELF_MODES: readonly Mode[] = ["textures", "icons", "menus", "flows"];

/** Something a preset just added, for its editor to open first. */
export interface PresetFocus {
  kind: "texture" | "icon" | "menu" | "hud" | "hologram" | "dialog";
  name: string;
}

/** What a quick-start tile asked for: where to land and which presets to show once the project exists. */
export interface StartIntent {
  mode: Mode;
  category: Category;
}

interface AppState {
  // Persisted preferences
  theme: Theme;
  locale: Locale;
  // Session
  project: ProjectInfo | null;
  mode: Mode;
  paletteOpen: boolean;
  newProjectOpen: boolean;
  libraryOpen: boolean;
  /** The "put it on the server" dialog. */
  deployOpen: boolean;
  /** The gallery of ready-made menus, HUDs, holograms, dialogs and pictures. */
  presetsOpen: boolean;
  /** The gallery's category when it opens. */
  presetsCategory: Category;
  presetFocus: PresetFocus | null;
  /** What each editor had open, so coming back to a mode reopens it. */
  lastOpen: Partial<Record<PresetFocus["kind"], string>>;
  /** The library's assets beside the editors, to drag from. */
  shelfOpen: boolean;
  /** Goes up when something outside the editors (the library) changed project files: editors reload. */
  assetsRevision: number;
  /** Set by a quick-start tile on the start screen; used once the new project is created. */
  startIntent: StartIntent | null;
  /** The version history dialog. */
  historyOpen: boolean;
  /** While a version is being put back: the editors are closed so they cannot save over it. */
  restoring: boolean;

  setTheme(theme: Theme): void;
  setLocale(locale: Locale): void;
  setProject(project: ProjectInfo | null): void;
  setMode(mode: Mode): void;
  setPaletteOpen(open: boolean): void;
  setNewProjectOpen(open: boolean): void;
  setLibraryOpen(open: boolean): void;
  setDeployOpen(open: boolean): void;
  setPresetsOpen(open: boolean): void;
  openPresets(category?: Category): void;
  setPresetFocus(focus: PresetFocus | null): void;
  rememberOpen(kind: PresetFocus["kind"], name: string): void;
  setShelfOpen(open: boolean): void;
  assetsChanged(): void;
  setHistoryOpen(open: boolean): void;
  /** Opens the new-project dialog, optionally with a quick start to apply afterwards. */
  startNewProject(intent?: StartIntent | null): void;
  setRestoring(restoring: boolean): void;
  /** The first-run walk around the workspace has been seen (or skipped). Remembered. */
  tourDone: boolean;
  tourOpen: boolean;
  setTourOpen(open: boolean): void;
  finishTour(): void;
}

export const useApp = create<AppState>()(
  persist(
    (set) => ({
      theme: "dark",
      locale: navigator.language.toLowerCase().startsWith("ru") ? "ru" : "en",
      project: null,
      mode: "textures",
      paletteOpen: false,
      newProjectOpen: false,
      libraryOpen: false,
      deployOpen: false,
      presetsOpen: false,
      presetsCategory: "kits",
      presetFocus: null,
      lastOpen: {},
      shelfOpen: false,
      assetsRevision: 0,
      historyOpen: false,
      startIntent: null,
      restoring: false,
      tourDone: false,
      tourOpen: false,

      setTheme: (theme) => set({ theme }),
      setLocale: (locale) => set({ locale }),
      setProject: (project) => set({ project, mode: "textures", lastOpen: {} }),
      setMode: (mode) => set({ mode }),
      setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
      setNewProjectOpen: (newProjectOpen) => set({ newProjectOpen }),
      setLibraryOpen: (libraryOpen) => set({ libraryOpen }),
      setDeployOpen: (deployOpen) => set({ deployOpen }),
      setPresetsOpen: (presetsOpen) => set({ presetsOpen }),
      openPresets: (category) => set((s) => ({ presetsOpen: true, presetsCategory: category ?? s.presetsCategory })),
      setPresetFocus: (presetFocus) => set({ presetFocus }),
      rememberOpen: (kind, name) => set((s) => (s.lastOpen[kind] === name ? s : { lastOpen: { ...s.lastOpen, [kind]: name } })),
      setShelfOpen: (shelfOpen) => set({ shelfOpen }),
      assetsChanged: () => set((s) => ({ assetsRevision: s.assetsRevision + 1 })),
      setHistoryOpen: (historyOpen) => set({ historyOpen }),
      startNewProject: (intent) => set({ newProjectOpen: true, startIntent: intent ?? null }),
      setRestoring: (restoring) => set({ restoring }),
      setTourOpen: (tourOpen) => set({ tourOpen }),
      finishTour: () => set({ tourOpen: false, tourDone: true }),
    }),
    {
      name: "ui-white.prefs",
      partialize: ({ theme, locale, tourDone }) => ({ theme, locale, tourDone }),
    },
  ),
);
