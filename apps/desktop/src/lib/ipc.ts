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

export interface FileEntry {
  name: string;
  size: number;
  modifiedAt: number;
}

export interface Api {
  /** Files directly inside a project-relative folder, newest first. */
  listFiles(project: string, dir: string): Promise<FileEntry[]>;
  readFile(project: string, path: string): Promise<Uint8Array>;
  writeFile(project: string, path: string, bytes: Uint8Array): Promise<void>;
  deleteFile(project: string, path: string): Promise<void>;
  /** "Save as": resolves to where the file went, or null when cancelled. */
  exportFile(suggestedName: string, bytes: Uint8Array): Promise<string | null>;
  defaultProjectsDir(): Promise<string>;
  /** Folder of the asset library; pass it as `project` to the file calls. */
  libraryDir(): Promise<string>;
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
  libraryDir: () => invoke("library_dir"),
  createProject: (parentDir, project) => invoke("create_project", { parentDir, project }),
  openProject: (path) => invoke("open_project", { path }),
  listRecent: () => invoke("list_recent"),
  removeRecent: (path) => invoke("remove_recent", { path }),
  listFiles: (project, dir) => invoke("list_files", { project, dir }),
  async readFile(project, path) {
    const data = await invoke<number[] | ArrayBuffer>("read_file", { project, path });
    return data instanceof ArrayBuffer ? new Uint8Array(data) : Uint8Array.from(data);
  },
  writeFile: (project, path, bytes) => invoke("write_file", { project, path, bytes: Array.from(bytes) }),
  deleteFile: (project, path) => invoke("delete_file", { project, path }),
  exportFile: (suggestedName, bytes) => invoke("export_file", { suggestedName, bytes: Array.from(bytes) }),
  async pickFolder(title, defaultPath) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ directory: true, multiple: false, title, defaultPath });
    return typeof picked === "string" ? picked : null;
  },
};

function createBrowserApi(): Api {
  const projects = new Map<string, ProjectManifest>();
  const files = new Map<string, { bytes: Uint8Array; modifiedAt: number }>();
  const key = (project: string, path: string) => project + "|" + path;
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
    libraryDir: async () => "C:\\Users\\you\\AppData\\Roaming\\UI White\\library",
    async createProject(parentDir, project) {
      const path = `${parentDir}\\${project.name.trim()}`;
      if (projects.has(path)) throw `folder already exists and is not empty: ${path}`;
      const manifest: ProjectManifest = {
        schemaVersion: 1,
        ...project,
        name: project.name.trim(),
        // Clear of U+E000+, where CraftEngine, ItemsAdder and Oraxen hand out characters.
        codepointStart: 0xe900,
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
    async listFiles(project, dir) {
      const prefix = key(project, dir) + "/";
      return [...files]
        .filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes("/"))
        .map(([k, f]) => ({ name: k.slice(prefix.length), size: f.bytes.length, modifiedAt: f.modifiedAt }))
        .sort((a, b) => b.modifiedAt - a.modifiedAt || a.name.localeCompare(b.name));
    },
    async readFile(project, path) {
      const file = files.get(key(project, path));
      if (!file) throw "file not found: " + path;
      return file.bytes.slice();
    },
    async writeFile(project, path, bytes) {
      files.set(key(project, path), { bytes: bytes.slice(), modifiedAt: Date.now() / 1000 });
    },
    async deleteFile(project, path) {
      files.delete(key(project, path));
    },
    async exportFile(suggestedName, bytes) {
      const url = URL.createObjectURL(new Blob([bytes.slice()]));
      const a = document.createElement("a");
      a.href = url;
      a.download = suggestedName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return suggestedName;
    },
  };
}

export const api: Api = isDesktop ? desktopApi : createBrowserApi();

/** Tauri commands reject with a plain string; anything else gets stringified. */
export function errorText(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
}
