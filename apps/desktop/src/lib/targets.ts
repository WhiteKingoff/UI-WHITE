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
/** Cyrillic to Latin, so «Мой магазин» becomes `moy_magazin` rather than nothing. */
const TRANSLIT: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p",
  р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  і: "i", ї: "yi", є: "ye", ґ: "g", ў: "u",
};

export function slugify(name: string, fallback = "project"): string {
  const slug = [...name.trim().toLowerCase()]
    .map((ch) => TRANSLIT[ch] ?? ch)
    .join("")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return slug || fallback;
}
