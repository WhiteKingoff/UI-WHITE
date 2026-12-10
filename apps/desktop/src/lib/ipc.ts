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

/** Where a server's files are; see crates/nx-deploy. */
export type DeployTarget = { kind: "folder"; root: string } | { kind: "pterodactyl"; panel: string; server: string };

/** A saved server. Its API key and RCON password are kept by the system, not here. */
export interface ServerProfile {
  id: string;
  name: string;
  target: DeployTarget;
  rcon: { host: string; port: number } | null;
}

export interface ServerProbe {
  name: string;
  running: boolean | null;
  /** The world folder, from server.properties. */
  levelName: string | null;
  /** Whether console commands can be sent. */
  console: boolean;
}

/** How deploy calls fail: a code for `deploy.errors` and a detail shown as is. */
export interface DeployError {
  code: string;
  detail: string;
}

export const isDeployError = (e: unknown): e is DeployError => typeof e === "object" && e !== null && "code" in e && typeof (e as DeployError).code === "string";

export interface Api {
  /** Files directly inside a project-relative folder, newest first. */
  listFiles(project: string, dir: string): Promise<FileEntry[]>;
  /** Every file under a project-relative folder, at any depth; names are paths relative to it, sorted. */
  listTree(project: string, dir: string): Promise<FileEntry[]>;
  readFile(project: string, path: string): Promise<Uint8Array>;
  writeFile(project: string, path: string, bytes: Uint8Array): Promise<void>;
  deleteFile(project: string, path: string): Promise<void>;
  /**
   * "Save as": resolves to where the file went, or null when cancelled. Each
   * companion is written next to it, its suffix added to the chosen name
   * (`.mcmeta` beside `logo.png` gives `logo.png.mcmeta`).
   */
  exportFile(suggestedName: string, bytes: Uint8Array, companions?: { suffix: string; bytes: Uint8Array }[]): Promise<string | null>;
  defaultProjectsDir(): Promise<string>;
  /** Folder of the asset library; pass it as `project` to the file calls. */
  libraryDir(): Promise<string>;
  createProject(parentDir: string, project: NewProject): Promise<ProjectInfo>;
  openProject(path: string): Promise<ProjectInfo>;
  listRecent(): Promise<RecentEntry[]>;
  removeRecent(path: string): Promise<RecentEntry[]>;
  /** Native folder picker; resolves to null when cancelled or unavailable. */
  pickFolder(title: string, defaultPath?: string): Promise<string | null>;
  deployProfiles(): Promise<ServerProfile[]>;
  /** Adds or replaces a server; `null` secrets stay as they are, `""` removes them. */
  deploySaveProfile(profile: ServerProfile, token: string | null, rconPassword: string | null): Promise<ServerProfile[]>;
  deployDeleteProfile(id: string): Promise<ServerProfile[]>;
  deployProbe(id: string): Promise<ServerProbe>;
  /** Server files by server-relative path; `null` where there is none. */
  deployRead(id: string, paths: string[]): Promise<(Uint8Array | null)[]>;
  deployWrite(id: string, path: string, bytes: Uint8Array): Promise<void>;
  /** Runs a console command; resolves to RCON's reply (the panel gives none). */
  deployCommand(id: string, command: string): Promise<string>;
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
  listTree: (project, dir) => invoke("list_tree", { project, dir }),
  async readFile(project, path) {
    const data = await invoke<number[] | ArrayBuffer>("read_file", { project, path });
    return data instanceof ArrayBuffer ? new Uint8Array(data) : Uint8Array.from(data);
  },
  writeFile: (project, path, bytes) => invoke("write_file", { project, path, bytes: Array.from(bytes) }),
  deleteFile: (project, path) => invoke("delete_file", { project, path }),
  exportFile: (suggestedName, bytes, companions = []) =>
    invoke("export_file", { suggestedName, bytes: Array.from(bytes), companions: companions.map((c) => [c.suffix, Array.from(c.bytes)]) }),
  async pickFolder(title, defaultPath) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ directory: true, multiple: false, title, defaultPath });
    return typeof picked === "string" ? picked : null;
  },
  deployProfiles: () => invoke("deploy_profiles"),
  deploySaveProfile: (profile, token, rconPassword) => invoke("deploy_save_profile", { profile, token, rconPassword }),
  deployDeleteProfile: (id) => invoke("deploy_delete_profile", { id }),
  deployProbe: (id) => invoke("deploy_probe", { id }),
  async deployRead(id, paths) {
    const data = await invoke<(number[] | null)[]>("deploy_read", { id, paths });
    return data.map((d) => (d === null ? null : Uint8Array.from(d)));
  },
  deployWrite: (id, path, bytes) => invoke("deploy_write", { id, path, bytes: Array.from(bytes) }),
  deployCommand: (id, command) => invoke("deploy_command", { id, command }),
};

/**
 * Stand-in servers for the browser build: every saved server is an in-memory
 * folder that already has a server.properties and a DeluxeMenus config, and
 * logs console commands to `window.__deployLog`.
 */
function createFakeServers(): Pick<Api, "deployProfiles" | "deploySaveProfile" | "deployDeleteProfile" | "deployProbe" | "deployRead" | "deployWrite" | "deployCommand"> {
  let profiles: ServerProfile[] = [];
  const disks = new Map<string, Map<string, Uint8Array>>();
  const log: string[] = [];
  (window as unknown as { __deployLog: string[] }).__deployLog = log;
  const enc = new TextEncoder();
  const fail = (code: string, detail = ""): DeployError => ({ code, detail });
  const disk = (id: string) => {
    const profile = profiles.find((p) => p.id === id);
    if (!profile) throw fail("noServer", id);
    if (profile.target.kind === "folder" && !profile.target.root.trim()) throw fail("noFolder", "");
    if (profile.target.kind === "pterodactyl" && profile.target.panel.includes("bad")) throw fail("auth", "401");
    let files = disks.get(id);
    if (!files) {
      files = new Map([
        ["server.properties", enc.encode("#Minecraft server properties\nlevel-name=world\nenable-rcon=false\n")],
        ["plugins/DeluxeMenus/config.yml", enc.encode("# DeluxeMenus config\ndebug: false\ncheck_updates: true\n\n# Menus and their files\ngui_menus:\n  example:\n    file: example.yml\n")],
      ]);
      disks.set(id, files);
    }
    return { profile, files };
  };
  const check = (path: string) => {
    if (!path || path.startsWith("/") || /[\\:]/.test(path) || path.split("/").some((p) => p === "" || p === "." || p === "..")) throw fail("badPath", path);
  };
  return {
    deployProfiles: async () => profiles,
    async deploySaveProfile(profile) {
      profiles = profiles.some((p) => p.id === profile.id) ? profiles.map((p) => (p.id === profile.id ? profile : p)) : [...profiles, profile];
      return profiles;
    },
    async deployDeleteProfile(id) {
      profiles = profiles.filter((p) => p.id !== id);
      disks.delete(id);
      return profiles;
    },
    async deployProbe(id) {
      const { profile, files } = disk(id);
      const props = new TextDecoder().decode(files.get("server.properties") ?? new Uint8Array());
      const level = /^level-name=(.+)$/m.exec(props)?.[1]?.trim() ?? null;
      const panel = profile.target.kind === "pterodactyl";
      return { name: panel ? "Survival" : profile.target.kind === "folder" ? profile.target.root.split(/[\\/]/).pop() || "server" : "", running: panel ? true : null, levelName: level, console: panel || !!profile.rcon };
    },
    async deployRead(id, paths) {
      const { files } = disk(id);
      return paths.map((p) => {
        check(p);
        return files.get(p)?.slice() ?? null;
      });
    },
    async deployWrite(id, path, bytes) {
      const { files } = disk(id);
      check(path);
      files.set(path, bytes.slice());
    },
    async deployCommand(id, command) {
      const { profile } = disk(id);
      if (profile.target.kind !== "pterodactyl" && !profile.rcon) throw fail("noConsole");
      log.push(command);
      return profile.rcon ? `Done: ${command}` : "";
    },
  };
}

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
    ...createFakeServers(),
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
    async listTree(project, dir) {
      const prefix = key(project, dir) + "/";
      return [...files]
        .filter(([k]) => k.startsWith(prefix))
        .map(([k, f]) => ({ name: k.slice(prefix.length), size: f.bytes.length, modifiedAt: f.modifiedAt }))
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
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
    async exportFile(suggestedName, bytes, companions = []) {
      for (const [name, data] of [[suggestedName, bytes] as const, ...companions.map((c) => [suggestedName + c.suffix, c.bytes] as const)]) {
        const url = URL.createObjectURL(new Blob([data.slice()]));
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      return suggestedName;
    },
  };
}

export const api: Api = isDesktop ? desktopApi : createBrowserApi();

/** Tauri commands reject with a plain string; anything else gets stringified. */
export function errorText(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
}
