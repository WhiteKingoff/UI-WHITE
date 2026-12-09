/**
 * Typed bridge to the Rust core.
 *
 * Inside the desktop app every call goes to a Tauri command. In a plain browser
 * (`npm run web`, UI tests) the same API is served by an in-memory fallback so the
 * interface can be developed and checked without building the native shell.
 */
import { invoke } from "@tauri-apps/api/core";

export interface ProjectManifest {
  schemaVersion: number;
  name: string;
  namespace: string;
  mcVersion: string;
  targets: string[];
  codepointStart: number;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectInfo {
  path: string;
  manifest: ProjectManifest;
}

export interface NewProject {
  name: string;
  namespace: string;
  mcVersion: string;
  targets: string[];
}

export interface RecentEntry {
  path: string;
  name: string;
  mcVersion: string;
  openedAt: number;
}

export interface Api {
  defaultProjectsDir(): Promise<string>;
  createProject(parentDir: string, project: NewProject): Promise<ProjectInfo>;
  openProject(path: string): Promise<ProjectInfo>;
  listRecent(): Promise<RecentEntry[]>;
  removeRecent(path: string): Promise<RecentEntry[]>;
  /** Native folder picker; resolves to null when cancelled or unavailable. */
  pickFolder(title: string, defaultPath?: string): Promise<string | null>;
}

export const isDesktop = "__TAURI_INTERNALS__" in window;

const desktopApi: Api = {
  defaultProjectsDir: () => invoke("default_projects_dir"),
  createProject: (parentDir, project) => invoke("create_project", { parentDir, project }),
  openProject: (path) => invoke("open_project", { path }),
  listRecent: () => invoke("list_recent"),
  removeRecent: (path) => invoke("remove_recent", { path }),
  async pickFolder(title, defaultPath) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ directory: true, multiple: false, title, defaultPath });
    return typeof picked === "string" ? picked : null;
  },
};

function createBrowserApi(): Api {
  const projects = new Map<string, ProjectManifest>();
  let recent: RecentEntry[] = [];
  const now = () => Math.floor(Date.now() / 1000);
  const remember = (info: ProjectInfo) => {
    recent = [
      {
        path: info.path,
        name: info.manifest.name,
        mcVersion: info.manifest.mcVersion,
        openedAt: now(),
      },
      ...recent.filter((r) => r.path !== info.path),
    ].slice(0, 20);
  };
  return {
    defaultProjectsDir: async () => "C:\\Users\\you\\Documents\\UI White Projects",
    async createProject(parentDir, project) {
      const path = `${parentDir}\\${project.name.trim()}`;
      if (projects.has(path)) throw `folder already exists and is not empty: ${path}`;
      const manifest: ProjectManifest = {
        schemaVersion: 1,
        ...project,
        name: project.name.trim(),
        codepointStart: 0xe000,
        createdAt: now(),
        updatedAt: now(),
      };
      projects.set(path, manifest);
      const info = { path, manifest };
      remember(info);
      return info;
    },
    async openProject(path) {
      const manifest = projects.get(path);
      if (!manifest) throw `no project found in ${path}`;
      const info = { path, manifest };
      remember(info);
      return info;
    },
    listRecent: async () => recent,
    async removeRecent(path) {
      recent = recent.filter((r) => r.path !== path);
      return recent;
    },
    pickFolder: async () => null,
  };
}

export const api: Api = isDesktop ? desktopApi : createBrowserApi();

/** Tauri commands reject with a plain string; anything else gets stringified. */
export function errorText(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
}
