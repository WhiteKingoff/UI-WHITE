/**
 * Plugin configs kept in the project as they lie on the server:
 * `server/plugins/<Plugin>/<file>`, listed in `server/plugins.json`.
 * Schemas (data files in ./schemas) give known keys a label, a hint and limits;
 * every other key is still editable from the file's own structure.
 */
import type { ConfigEntry } from "@/features/pixel/engine";
import ajleaderboards from "./schemas/ajleaderboards.json";
import commandpanels from "./schemas/commandpanels.json";
import decentholograms from "./schemas/decentholograms.json";
import deluxemenus from "./schemas/deluxemenus.json";

export type Text = { ru: string; en: string };
export type FieldType = "bool" | "int" | "float" | "string" | "text" | "list" | "enum";

export interface Field {
  path: string;
  type: FieldType;
  label: Text;
  hint?: Text;
  unit?: Text;
  default?: boolean | number | string | string[];
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string; label: Text }[];
}

export interface Schema {
  plugin: string;
  file: string;
  docs?: string;
  /** Console command that makes the plugin read its config again. */
  reload?: string;
  /** Keys that tell this plugin's file apart from others. */
  detect: string[];
  about: Text;
  /** DeluxeMenus: offers to register the project's menus under `gui_menus`. */
  registersMenus?: boolean;
  sections: { title: Text; fields: Field[] }[];
}

export const SCHEMAS = [decentholograms, deluxemenus, commandpanels, ajleaderboards] as Schema[];

export const INDEX_PATH = "server/plugins.json";
export const configPath = (c: ConfigRef) => `server/plugins/${c.plugin}/${c.file}`;

export interface ConfigRef {
  plugin: string;
  file: string;
}

export const sameRef = (a: ConfigRef | null, b: ConfigRef | null) => !!a && !!b && a.plugin === b.plugin && a.file === b.file;

export function parseIndex(bytes: Uint8Array): ConfigRef[] {
  const raw = JSON.parse(new TextDecoder().decode(bytes)) as { configs?: ConfigRef[] };
  return (raw.configs ?? []).filter((c) => typeof c.plugin === "string" && typeof c.file === "string");
}

export const serializeIndex = (configs: ConfigRef[]) => new TextEncoder().encode(`${JSON.stringify({ schemaVersion: 1, configs }, null, 2)}\n`);

export const schemaFor = (c: ConfigRef) => SCHEMAS.find((s) => s.plugin.toLowerCase() === c.plugin.toLowerCase() && s.file === c.file) ?? null;

/** The schema whose tell-tale keys a config has, if any. */
export function detectSchema(entries: ConfigEntry[]): Schema | null {
  const paths = new Set(entries.map((e) => e.path.join(".")));
  return SCHEMAS.find((s) => s.detect.every((p) => paths.has(p))) ?? null;
}

/** A plugin folder name: letters, digits, `-`, `_` and `.`. */
export const validPluginName = (s: string) => /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/.test(s);
export const validFileName = (s: string) => /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\.ya?ml$/.test(s);

export const pick = (t: Text, lang: string) => (lang.startsWith("ru") ? t.ru : t.en);

/** Keys a schema covers, including the maps on the way to them. */
export function coveredPaths(schema: Schema | null): Set<string> {
  const out = new Set<string>();
  for (const section of schema?.sections ?? [])
    for (const f of section.fields) {
      const parts = f.path.split(".");
      for (let i = 1; i <= parts.length; i++) out.add(parts.slice(0, i).join("."));
    }
  return out;
}
