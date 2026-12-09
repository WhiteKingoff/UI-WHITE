/** Export targets. Ids are stored in `project.nx.json` and must stay stable. */
export interface Target {
  id: string;
  name: string;
  kind: "menu" | "pack" | "hud" | "other";
}

export const TARGETS: Target[] = [
  { id: "deluxemenus", name: "DeluxeMenus", kind: "menu" },
  { id: "commandpanels", name: "CommandPanels", kind: "menu" },
  { id: "itemsadder", name: "ItemsAdder", kind: "pack" },
  { id: "nexo", name: "Nexo", kind: "pack" },
  { id: "oraxen", name: "Oraxen", kind: "pack" },
  { id: "craftengine", name: "CraftEngine", kind: "pack" },
  { id: "mythichud", name: "MythicHUD", kind: "hud" },
  { id: "betterhud", name: "BetterHud", kind: "hud" },
  { id: "dialogmaster", name: "Dialog Master", kind: "other" },
  { id: "holostats", name: "HoloStats", kind: "other" },
];

/** Offered until stage 2 reads the real list from Mojang's version manifest. */
export const MC_VERSIONS = ["1.21.8", "1.21.4", "1.21.1", "1.20.6", "1.20.4", "1.20.1"];

/** Mirrors `nx_project::is_valid_namespace`. */
export function isValidNamespace(ns: string): boolean {
  return /^[a-z0-9_.-]{1,64}$/.test(ns);
}

/** Mirrors `nx_project::slugify`. */
export function slugify(name: string, fallback = "project"): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return slug || fallback;
}
