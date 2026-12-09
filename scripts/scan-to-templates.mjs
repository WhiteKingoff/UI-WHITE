// Turns menus recorded by MC Server Explorer (scan.json) into menu templates.
//
//   node scripts/scan-to-templates.mjs <scan.json>
//
// Writes apps/desktop/src/features/menu/templates.json. Only the menus listed in
// PICK are taken: the project owner's own designs, not menus that plugins ship.
// Recorded menus show placeholder results (a player name, a balance), so the
// values below are swapped back for placeholders or neutral text.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "apps/desktop/src/features/menu/templates.json");

/** Recorded menu id → template. `title` replaces the recorded one when given. */
const PICK = {
  d0ca4ca99418: { id: "main_menu", ru: "Главное меню", en: "Main menu", title: "Главное меню" },
  "0d9dd4ac5f6e": { id: "modes", ru: "Выбор режима", en: "Game mode selector" },
  "31a9af3854ac": { id: "profile", ru: "Профиль и ранги", en: "Profile and ranks" },
  fbc7f4bc39c6: { id: "shop", ru: "Магазин за валюту", en: "Currency shop" },
  "9ceadb1b8082": { id: "wardrobe", ru: "Гардероб: категории", en: "Wardrobe: categories" },
  "5b87ea51330d": { id: "catalog", ru: "Каталог со страницами", en: "Paged catalogue", title: "Головной убор" },
  "7f9e6f51b31f": { id: "pets", ru: "Питомцы: слоты", en: "Pets: slots" },
};

const REPLACE = [
  [/Explorer/g, "%player_name%"],
  [/ ?KAIVOR/g, ""],
];

const VANILLA = {
  "#000000": "0", "#0000AA": "1", "#00AA00": "2", "#00AAAA": "3", "#AA0000": "4", "#AA00AA": "5", "#FFAA00": "6", "#AAAAAA": "7",
  "#555555": "8", "#5555FF": "9", "#55FF55": "a", "#55FFFF": "b", "#FF5555": "c", "#FF55FF": "d", "#FFFF55": "e", "#FFFFFF": "f",
};

const clean = (text) => REPLACE.reduce((t, [from, to]) => t.replace(from, to), text);

/** Styled segments → a string with `&` colour codes. */
function legacy(segments) {
  let result = "";
  let style = "";
  for (const s of segments ?? []) {
    // Glyph characters from the server's own font mean nothing without its pack.
    if (s.f || !s.t) continue;
    const colour = s.c ? (VANILLA[s.c.toUpperCase()] ? `&${VANILLA[s.c.toUpperCase()]}` : `&${s.c.toUpperCase()}`) : "";
    const codes = `${colour}${s.b ? "&l" : ""}${s.i ? "&o" : ""}${s.u ? "&n" : ""}${s.s ? "&m" : ""}${s.o ? "&k" : ""}`;
    if (codes !== style) {
      // A colour code resets formatting, so a change of style always restates it.
      result += codes || "&r";
      style = codes;
    }
    result += s.t;
  }
  return clean(result);
}

function convert(node, pick, edges) {
  const items = [];
  const byLook = new Map();
  for (const slot of node.slots) {
    const hash = slot.skin?.match(/texture\/([0-9a-f]+)/)?.[1] ?? "";
    const model = slot.cmd?.floats?.[0];
    const actions = { left: [], right: [], shiftLeft: [], shiftRight: [], middle: [] };
    const edge = edges.find((e) => e.from === node.id && e.slot === slot.slot);
    if (edge?.kind === "open" && PICK[edge.to]) actions.left.push({ type: "openMenu", value: PICK[edge.to].id });
    // The recorder also reports "close" when a click swaps one menu for another,
    // so only buttons that say so become a close action.
    if (edge?.kind === "close" && /закрыть|close/i.test(slot.name ?? "")) actions.left.push({ type: "close", value: "" });

    const item = {
      slots: [slot.slot],
      material: `minecraft:${slot.item}`,
      amount: slot.count ?? 1,
      name: legacy(slot.nameRich),
      lore: (slot.loreRich ?? []).map(legacy),
      modelData: Number.isInteger(model) ? model : null,
      glow: !!slot.enchanted,
      head: slot.item === "player_head" ? (hash.length === 64 ? hash : "%player_name%") : "",
      actions,
    };
    // The same item repeated (frames, fillers) becomes one item on several slots.
    const key = JSON.stringify({ ...item, slots: null });
    const same = byLook.get(key);
    if (same) same.slots.push(slot.slot);
    else {
      byLook.set(key, item);
      items.push(item);
    }
  }
  const title = pick.title ?? legacy(node.titleRich).replace(/&[0-9a-fk-or]|&#[0-9A-F]{6}/gi, "").trim();
  return {
    key: pick.id,
    name: { ru: pick.ru, en: pick.en },
    menu: {
      schemaVersion: 1,
      id: pick.id,
      title: clean(title),
      command: pick.id,
      rows: node.size / 9,
      background: null,
      items: items.map((item, i) => ({ id: `item_${i + 1}`, ...item })),
    },
  };
}

const scanPath = process.argv[2];
if (!scanPath) {
  console.error("usage: node scripts/scan-to-templates.mjs <scan.json>");
  process.exit(1);
}
const scan = JSON.parse(readFileSync(scanPath, "utf8"));
const templates = Object.entries(PICK).map(([id, pick]) => {
  const node = scan.menus.nodes[id];
  if (!node) throw new Error(`menu ${id} is not in this scan`);
  return convert(node, pick, scan.menus.edges);
});
writeFileSync(out, `${JSON.stringify(templates, null, 1)}\n`);
for (const t of templates) console.log(`${t.key}: ${t.menu.rows} rows, ${t.menu.items.length} items — ${t.menu.title}`);
