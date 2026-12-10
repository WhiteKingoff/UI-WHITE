/**
 * Version history: snapshots of a project's own content, kept as ZIPs in
 * `history/` inside the project, with `history/index.json` describing them.
 *
 * A snapshot holds what the editors make (menus, sprites, HUDs, holograms,
 * dialogs, palettes, plugin configs, assets); not exports, not the project's
 * settings, not the history itself. Automatic snapshots are skipped when
 * nothing changed since the newest one, and only the last {@link AUTO_KEEP}
 * of them are kept; the user's own are kept until deleted.
 */
import { flushAll } from "@/lib/pending";
import { loadEngine, unzipFiles, zipFiles } from "@/features/pixel/engine";
import { api } from "@/lib/ipc";

export const HISTORY_DIR = "history";
const INDEX_PATH = `${HISTORY_DIR}/index.json`;
export const SNAPSHOT_DIRS = ["menus", "sprites", "huds", "holograms", "dialogs", "palettes", "server", "assets"] as const;
export const AUTO_KEEP = 30;
/** How often an open project is checked for changes worth a snapshot. */
export const AUTO_EVERY_MS = 15 * 60_000;

/** Why a snapshot was taken: by hand, on opening the project, on the timer, or just before a restore. */
export type SnapshotReason = "manual" | "open" | "timer" | "restore";

/** What the list shows per snapshot: files by kind. */
export const COUNT_KINDS = ["menus", "sprites", "huds", "holograms", "dialogs", "other"] as const;
export type CountKind = (typeof COUNT_KINDS)[number];

export interface Snapshot {
  /** File name inside `history/`. */
  file: string;
  /** Unix milliseconds. */
  createdAt: number;
  reason: SnapshotReason;
  /** The user's name for it; for a restore, the date of the version restored. */
  label: string;
  files: number;
  /** Bytes of content (not of the ZIP). */
  size: number;
  counts: Partial<Record<CountKind, number>>;
  /** Identifies the content, to skip automatic snapshots of an unchanged project. */
  fingerprint: string;
}

interface ContentFile {
  path: string;
  size: number;
  modifiedAt: number;
}

const countKind = (path: string): CountKind => {
  const top = path.split("/")[0];
  return (COUNT_KINDS as readonly string[]).includes(top) ? (top as CountKind) : "other";
};

/** The project's content files, with project-relative paths. */
export async function contentFiles(project: string): Promise<ContentFile[]> {
  const lists = await Promise.all(
    SNAPSHOT_DIRS.map(async (dir) => (await api.listTree(project, dir)).map((f) => ({ path: `${dir}/${f.name}`, size: f.size, modifiedAt: f.modifiedAt }))),
  );
  return lists.flat();
}

/** FNV-1a over paths, sizes and times: changes whenever a file is added, removed or saved. */
export function fingerprint(files: ContentFile[]): string {
  let h = 0x811c9dc5;
  for (const f of files) {
    const s = `${f.path}|${f.size}|${Math.round(f.modifiedAt)}\n`;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  }
  return `${files.length}-${h.toString(16)}`;
}

/** The project's snapshots, newest first. A missing or broken index is an empty history. */
export async function loadHistory(project: string): Promise<Snapshot[]> {
  try {
    const raw = JSON.parse(new TextDecoder().decode(await api.readFile(project, INDEX_PATH)));
    if (!Array.isArray(raw)) return [];
    return (raw as Snapshot[]).filter((s) => typeof s?.file === "string" && typeof s.createdAt === "number").sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

async function saveHistory(project: string, list: Snapshot[]) {
  await api.writeFile(project, INDEX_PATH, new TextEncoder().encode(`${JSON.stringify(list, null, 2)}\n`));
}

const pad = (n: number) => String(n).padStart(2, "0");
function fileName(at: Date, taken: Set<string>): string {
  const base = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}_${pad(at.getHours())}-${pad(at.getMinutes())}-${pad(at.getSeconds())}`;
  let name = `${base}.zip`;
  for (let n = 2; taken.has(name); n++) name = `${base}-${n}.zip`;
  return name;
}

// Snapshots and restores run one at a time, so the index is never written by two at once.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}

async function snapshotNow(project: string, reason: SnapshotReason, label: string): Promise<Snapshot | null> {
  const files = await contentFiles(project);
  const print = fingerprint(files);
  const history = await loadHistory(project);
  // Automatic snapshots only when something changed; an empty project has nothing to keep.
  if (reason !== "manual" && (files.length === 0 || history[0]?.fingerprint === print)) return null;

  const entries = await Promise.all(files.map(async (f) => ({ path: f.path, bytes: await api.readFile(project, f.path) })));
  await loadEngine();
  const now = new Date();
  const counts: Snapshot["counts"] = {};
  for (const f of files) counts[countKind(f.path)] = (counts[countKind(f.path)] ?? 0) + 1;
  const snapshot: Snapshot = {
    file: fileName(now, new Set(history.map((s) => s.file))),
    createdAt: now.getTime(),
    reason,
    label: label.trim().slice(0, 80),
    files: files.length,
    size: entries.reduce((sum, e) => sum + e.bytes.length, 0),
    counts,
    fingerprint: print,
  };
  await api.writeFile(project, `${HISTORY_DIR}/${snapshot.file}`, zipFiles(entries));

  // Keep every manual snapshot and the newest automatic ones.
  let autos = 0;
  const kept: Snapshot[] = [];
  const dropped: Snapshot[] = [];
  for (const s of [snapshot, ...history]) {
    if (s.reason !== "manual" && ++autos > AUTO_KEEP) dropped.push(s);
    else kept.push(s);
  }
  await saveHistory(project, kept);
  for (const s of dropped) await api.deleteFile(project, `${HISTORY_DIR}/${s.file}`).catch(() => undefined);
  return snapshot;
}

/** Takes a snapshot; automatic ones resolve to null when nothing changed. */
export async function takeSnapshot(project: string, reason: SnapshotReason, label = ""): Promise<Snapshot | null> {
  // Edits still waiting for their autosave belong in the version.
  await flushAll();
  return serial(() => snapshotNow(project, reason, label));
}

/** The snapshot's files, as stored. */
export async function snapshotFiles(project: string, snapshot: Snapshot): Promise<{ path: string; bytes: Uint8Array }[]> {
  const zip = await api.readFile(project, `${HISTORY_DIR}/${snapshot.file}`);
  await loadEngine();
  return unzipFiles(zip);
}

const inScope = (path: string) => SNAPSHOT_DIRS.some((d) => path.startsWith(`${d}/`)) && !path.split("/").includes("..");

/**
 * Puts the project's content back as it was in `snapshot`. The current state is
 * snapshotted first (unless it already is), so a restore can itself be undone.
 * Editors must be closed while this runs: they would save over the result.
 */
export function restoreSnapshot(project: string, snapshot: Snapshot, label: string): Promise<{ before: Snapshot | null; written: number; removed: number }> {
  return serial(async () => {
    const files = (await snapshotFiles(project, snapshot)).filter((f) => inScope(f.path));
    const before = await snapshotNow(project, "restore", label);
    const keep = new Set(files.map((f) => f.path));
    let removed = 0;
    for (const f of await contentFiles(project)) {
      if (keep.has(f.path)) continue;
      await api.deleteFile(project, f.path);
      removed++;
    }
    for (const f of files) await api.writeFile(project, f.path, f.bytes);
    return { before, written: files.length, removed };
  });
}

export function deleteSnapshot(project: string, snapshot: Snapshot): Promise<void> {
  return serial(async () => {
    await saveHistory(project, (await loadHistory(project)).filter((s) => s.file !== snapshot.file));
    await api.deleteFile(project, `${HISTORY_DIR}/${snapshot.file}`);
  });
}

/** Turns an automatic snapshot into a kept one, which is never pruned. */
export function keepSnapshot(project: string, snapshot: Snapshot): Promise<void> {
  return serial(async () => {
    await saveHistory(
      project,
      (await loadHistory(project)).map((s) => (s.file === snapshot.file ? { ...s, reason: "manual" as const } : s)),
    );
  });
}

/** The snapshot as one ZIP to keep elsewhere. */
export async function snapshotZip(project: string, snapshot: Snapshot): Promise<Uint8Array> {
  return api.readFile(project, `${HISTORY_DIR}/${snapshot.file}`);
}
