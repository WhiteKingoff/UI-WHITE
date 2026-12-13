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

export const CONDITION_KINDS = ["permission", "money", "levels", "placeholder"] as const;
export type ConditionKind = (typeof CONDITION_KINDS)[number];
export const COMPARES = ["is", "contains", "atLeast", "atMost", "more", "less"] as const;
export type Compare = (typeof COMPARES)[number];

/** Something that must hold for an item to show or react. */
export interface Condition {
  type: ConditionKind;
  /** The permission, the amount, or the placeholder being looked at. */
  value: string;
  /** Placeholder conditions only. */
  compare: Compare;
  other: string;
  negate: boolean;
}

/** The conditions of one kind of click. */
export interface Gate {
  conditions: Condition[];
  /** Run instead of the click's actions when a condition fails. */
  deny: Action[];
  /** Seconds a player waits before the click works again; 0 = none. */
  cooldown: number;
}

export const emptyGates = (): Record<Click, Gate> => ({
  left: { conditions: [], deny: [], cooldown: 0 },
  right: { conditions: [], deny: [], cooldown: 0 },
  shiftLeft: { conditions: [], deny: [], cooldown: 0 },
  shiftRight: { conditions: [], deny: [], cooldown: 0 },
  middle: { conditions: [], deny: [], cooldown: 0 },
});

export const newCondition = (): Condition => ({ type: "permission", value: "", compare: "is", other: "", negate: false });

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
  /** Among items sharing a slot the lowest number is tried first. */
  priority: number;
  view: Condition[];
  /** What each kind of click requires before its actions run. */
  gates: Record<Click, Gate>;
  update: boolean;
}

export interface Menu {
  schemaVersion: 1;
  id: string;
  title: string;
  command: string;
  rows: number;
  background: string | null;
  /** Where the background's top-left corner sits relative to the window's; negative reaches past it. */
  backgroundX: number;
  backgroundY: number;
  items: Item[];
  /** Run when the menu opens and when it closes. */
  onOpen: Action[];
  onClose: Action[];
}

export const MENUS_DIR = "menus";
export const COLUMNS = 9;

export const emptyActions = (): Record<Click, Action[]> => ({ left: [], right: [], shiftLeft: [], shiftRight: [], middle: [] });

export function newMenu(id: string, title: string): Menu {
  return { schemaVersion: 1, id, title, command: id, rows: 3, background: null, backgroundX: 0, backgroundY: 0, items: [], onOpen: [], onClose: [] };
}

function freeId(menu: Menu): string {
  let n = menu.items.length + 1;
  while (menu.items.some((i) => i.id === `item_${n}`)) n++;
  return `item_${n}`;
}

export function newItem(menu: Menu, slot: number, material = "minecraft:stone"): Item {
  return { id: freeId(menu), slots: [slot], material, amount: 1, name: "", lore: [], modelData: null, glow: false, head: "", actions: emptyActions(), priority: 0, view: [], gates: emptyGates(), update: false };
}

/**
 * Puts a copy of `item` (from this menu or another) in `slot`, replacing what
 * was there: the copy keeps its look and clicks but gets its own id.
 */
export function pasteItem(menu: Menu, slot: number, item: Item): Menu {
  const cleared = clearSlot(menu, slot);
  const copy: Item = { ...structuredClone(item), id: freeId(cleared), slots: [slot], priority: 0 };
  return { ...cleared, items: [...cleared.items, copy] };
}

/** The first empty slot after `from`, wrapping round; null when the menu is full. */
export function nextFreeSlot(menu: Menu, from: number): number | null {
  const size = menu.rows * COLUMNS;
  for (let step = 1; step <= size; step++) {
    const slot = (((from + step) % size) + size) % size;
    if (itemsAt(menu, slot).length === 0) return slot;
  }
  return null;
}

const PLUGIN_ITEM = /^(nexo|oraxen|itemsadder|craftengine)[-:]/;

/** A pack plugin's own item (`nexo-id`, `itemsadder-ns:id`…): the server draws it, the editor cannot. */
export const isPluginItem = (material: string) => PLUGIN_ITEM.test(material.trim().toLowerCase());

/** The id without the plugin and namespace: `itemsadder-items:invisible` → `invisible`. */
export const pluginItemId = (material: string) => material.trim().toLowerCase().replace(PLUGIN_ITEM, "").replace(/^.*:/, "");

/**
 * A button with no picture of its own, laid over a drawn background: GUI packs
 * put an invisible item over every button they paint.
 */
export const isInvisibleItem = (material: string) => {
  const m = material.trim().toLowerCase().replace(/^minecraft:/, "");
  return m === "air" || (isPluginItem(m) && /invisible|transparent|blank|empty|(^|_)air($|_)/.test(pluginItemId(m)));
};

/** A vanilla id, or a pack plugin's item. */
export const isValidMaterial = (material: string) =>
  isPluginItem(material) ? /^[a-z0-9_]+[-:][a-z0-9_\-:./]+$/.test(material) : /^(minecraft:)?[a-z0-9_]+$/.test(material);

/** Colour codes taken out, for showing a name as plain text. */
export const plainText = (text: string) => text.replace(/[&§](#[0-9a-fA-F]{6}|[0-9a-fk-orA-FK-OR])/g, "").replace(/<[^>]+>/g, "").trim();

/** Fills in anything missing so files from older or hand-edited sources still open. */
export function normalizeMenu(raw: Partial<Menu>, id: string): Menu {
  const base = newMenu(id, id);
  return {
    ...base,
    ...raw,
    id,
    schemaVersion: 1,
    items: (raw.items ?? []).map((item, i) => {
      // Files from before clicks had their own conditions: one list for every click.
      const { click, deny, ...rest } = item as Item & { click?: Condition[]; deny?: Action[] };
      const gates = emptyGates();
      for (const c of CLICKS) gates[c] = { ...gates[c], ...(click?.length ? { conditions: click, deny: deny ?? [] } : {}), ...rest.gates?.[c] };
      return {
        ...newItem(base, 0),
        ...rest,
        id: rest.id || `item_${i + 1}`,
        actions: { ...emptyActions(), ...rest.actions },
        gates,
      };
    }),
  };
}

export const parseMenu = (bytes: Uint8Array, id: string) => normalizeMenu(JSON.parse(new TextDecoder().decode(bytes)) as Partial<Menu>, id);

export const serializeMenu = (menu: Menu) => new TextEncoder().encode(`${JSON.stringify(menu, null, 2)}\n`);

/** Every item in the slot (its states), the one the game tries first leading. */
export const itemsAt = (menu: Menu, slot: number) => menu.items.filter((i) => i.slots.includes(slot)).sort((a, b) => a.priority - b.priority);

export const itemAt = (menu: Menu, slot: number): Item | undefined => itemsAt(menu, slot)[0];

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
  const moved = new Set(itemsAt(menu, from).map((i) => i.id));
  if (moved.size === 0 || from === to) return menu;
  return {
    ...menu,
    items: menu.items
      .map((i) => (moved.has(i.id) ? { ...i, slots: [...new Set(i.slots.map((s) => (s === from ? to : s)))] } : { ...i, slots: i.slots.filter((s) => s !== to) }))
      .filter((i) => i.slots.length > 0),
  };
}

/** Adds another state in the slots of `from`: a copy that the game tries just before it. */
export function addState(menu: Menu, from: Item): { menu: Menu; id: string } {
  const state: Item = {
    ...newItem(menu, 0, from.material),
    slots: [...from.slots],
    amount: from.amount,
    name: from.name,
    lore: [...from.lore],
    modelData: from.modelData,
    glow: from.glow,
    head: from.head,
    priority: from.priority,
  };
  const pushed = (i: Item) => i.priority >= from.priority && i.slots.some((s) => from.slots.includes(s));
  return { id: state.id, menu: { ...menu, items: [...menu.items.map((i) => (pushed(i) ? { ...i, priority: i.priority + 1 } : i)), state] } };
}

/** Moves a state one step earlier (-1) or later (1) among the states of a slot. */
export function moveState(menu: Menu, slot: number, id: string, step: -1 | 1, toEnd = false): Menu {
  const order = itemsAt(menu, slot).map((i) => i.id);
  const at = order.indexOf(id);
  const to = toEnd ? (step < 0 ? 0 : order.length - 1) : at + step;
  if (at < 0 || to < 0 || to >= order.length || to === at) return menu;
  order.splice(to, 0, ...order.splice(at, 1));
  return { ...menu, items: menu.items.map((i) => (order.includes(i.id) ? { ...i, priority: order.indexOf(i.id) } : i)) };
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
