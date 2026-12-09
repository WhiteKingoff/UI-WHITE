/** Mirrors crates/nx-ir: the plugin-neutral menu model stored in `menus/<id>.json`. */

export const ACTION_KINDS = ["player", "console", "message", "openMenu", "sound", "close", "refresh"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];
export const needsValue = (kind: ActionKind) => kind !== "close" && kind !== "refresh";

export const CLICKS = ["left", "right", "shiftLeft", "shiftRight", "middle"] as const;
export type Click = (typeof CLICKS)[number];

export interface Action {
  type: ActionKind;
  value: string;
}

export interface Item {
  id: string;
  slots: number[];
  material: string;
  amount: number;
  name: string;
  lore: string[];
  modelData: number | null;
  glow: boolean;
  head: string;
  actions: Record<Click, Action[]>;
}

export interface Menu {
  schemaVersion: 1;
  id: string;
  title: string;
  command: string;
  rows: number;
  background: string | null;
  items: Item[];
}

export const MENUS_DIR = "menus";
export const COLUMNS = 9;

export const emptyActions = (): Record<Click, Action[]> => ({ left: [], right: [], shiftLeft: [], shiftRight: [], middle: [] });

export function newMenu(id: string, title: string): Menu {
  return { schemaVersion: 1, id, title, command: id, rows: 3, background: null, items: [] };
}

export function newItem(menu: Menu, slot: number, material = "minecraft:stone"): Item {
  let n = menu.items.length + 1;
  while (menu.items.some((i) => i.id === `item_${n}`)) n++;
  return { id: `item_${n}`, slots: [slot], material, amount: 1, name: "", lore: [], modelData: null, glow: false, head: "", actions: emptyActions() };
}

/** Fills in anything missing so files from older or hand-edited sources still open. */
export function parseMenu(bytes: Uint8Array, id: string): Menu {
  const raw = JSON.parse(new TextDecoder().decode(bytes)) as Partial<Menu>;
  const base = newMenu(id, id);
  return {
    ...base,
    ...raw,
    id,
    schemaVersion: 1,
    items: (raw.items ?? []).map((item, i) => ({
      ...newItem(base, 0),
      ...item,
      id: item.id || `item_${i + 1}`,
      actions: { ...emptyActions(), ...item.actions },
    })),
  };
}

export const serializeMenu = (menu: Menu) => new TextEncoder().encode(`${JSON.stringify(menu, null, 2)}\n`);

export const itemAt = (menu: Menu, slot: number) => menu.items.find((i) => i.slots.includes(slot));

const patchItem = (menu: Menu, id: string, f: (item: Item) => Item): Menu => ({
  ...menu,
  items: menu.items.map((i) => (i.id === id ? f(i) : i)),
});

export const updateItem = (menu: Menu, id: string, patch: Partial<Item>) => patchItem(menu, id, (i) => ({ ...i, ...patch }));

/** Takes `slot` away from whatever item holds it; items left without slots disappear. */
export function clearSlot(menu: Menu, slot: number): Menu {
  return {
    ...menu,
    items: menu.items.map((i) => ({ ...i, slots: i.slots.filter((s) => s !== slot) })).filter((i) => i.slots.length > 0),
  };
}

/** Moves one slot of an item; anything already at the destination is replaced. */
export function moveSlot(menu: Menu, from: number, to: number): Menu {
  const item = itemAt(menu, from);
  if (!item || from === to) return menu;
  const cleared = itemAt(menu, to)?.id === item.id ? menu : clearSlot(menu, to);
  return patchItem(cleared, item.id, (i) => ({ ...i, slots: [...new Set(i.slots.map((s) => (s === from ? to : s)))] }));
}

/** Adds the slot to the item, or removes it when the item is already there. */
export function toggleSlot(menu: Menu, id: string, slot: number): Menu {
  const item = menu.items.find((i) => i.id === id);
  if (!item) return menu;
  if (item.slots.includes(slot)) return item.slots.length > 1 ? patchItem(menu, id, (i) => ({ ...i, slots: i.slots.filter((s) => s !== slot) })) : menu;
  return patchItem(clearSlot(menu, slot), id, (i) => ({ ...i, slots: [...i.slots, slot].sort((a, b) => a - b) }));
}

/** Changing the row count drops whatever no longer fits. */
export function setRows(menu: Menu, rows: number): Menu {
  const size = rows * COLUMNS;
  return {
    ...menu,
    rows,
    items: menu.items.map((i) => ({ ...i, slots: i.slots.filter((s) => s < size) })).filter((i) => i.slots.length > 0),
  };
}

/** A handful of ids people reach for first; the full searchable list comes with Minecraft asset loading. */
export const COMMON_MATERIALS = [
  "stone", "grass_block", "dirt", "oak_planks", "chest", "ender_chest", "barrel", "crafting_table", "furnace", "anvil",
  "diamond", "emerald", "gold_ingot", "iron_ingot", "netherite_ingot", "coal", "redstone", "lapis_lazuli", "amethyst_shard",
  "diamond_sword", "diamond_pickaxe", "diamond_axe", "bow", "shield", "elytra", "totem_of_undying", "trident",
  "diamond_helmet", "diamond_chestplate", "diamond_leggings", "diamond_boots", "golden_apple", "enchanted_golden_apple",
  "bread", "cooked_beef", "experience_bottle", "ender_pearl", "ender_eye", "nether_star", "beacon", "dragon_egg",
  "book", "written_book", "enchanted_book", "paper", "map", "compass", "clock", "name_tag", "lead", "spawner",
  "player_head", "barrier", "arrow", "spectral_arrow", "firework_rocket", "tnt", "bedrock", "obsidian", "glass",
  "black_stained_glass_pane", "gray_stained_glass_pane", "light_gray_stained_glass_pane", "white_stained_glass_pane",
  "red_stained_glass_pane", "lime_stained_glass_pane", "yellow_stained_glass_pane", "light_blue_stained_glass_pane",
  "lime_dye", "red_dye", "gray_dye", "gold_block", "diamond_block", "emerald_block", "redstone_block", "hopper",
  "oak_sign", "oak_door", "red_bed", "minecart", "chest_minecart", "saddle", "bundle", "shulker_box", "sunflower", "poppy",
].map((id) => `minecraft:${id}`);
