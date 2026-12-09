/**
 * Plays a menu the way a menu plugin would on a server: which state shows in a
 * slot, whether a click passes its conditions and cooldown, and what its actions
 * do. Pure functions over a test player, so the play window stays a thin view.
 */
import type { Action, Click, Condition, Item, Menu } from "./model";

/** The made-up player the menu is played as. */
export interface TestPlayer {
  name: string;
  money: number;
  levels: number;
  /** Permissions the player has; `*` grants all, `shop.*` everything under `shop.`. */
  permissions: string[];
  /** Test values of PlaceholderAPI placeholders, keyed without the percent signs. */
  placeholders: Record<string, string>;
}

export const defaultPlayer = (): TestPlayer => ({
  name: "Steve",
  money: 1000,
  levels: 10,
  permissions: [],
  placeholders: {},
});

/** Placeholders every server has, worked out from the test player. */
function builtIn(player: TestPlayer): Record<string, string> {
  return {
    player_name: player.name,
    player_displayname: player.name,
    player_level: String(player.levels),
    vault_eco_balance: String(player.money),
    vault_eco_balance_formatted: player.money.toLocaleString("en-US"),
    vault_eco_balance_fixed: String(Math.floor(player.money)),
  };
}

/** `%name%` → its test value; placeholders without one stay as they are, so they are easy to spot. */
export function fill(text: string, player: TestPlayer): string {
  const known = { ...builtIn(player), ...player.placeholders };
  return text.replace(/%([^%\s]+)%/g, (whole, key: string) => known[key] ?? known[key.toLowerCase()] ?? whole);
}

/** Placeholders in `texts` that have no test value. */
export function unknownPlaceholders(texts: string[], player: TestPlayer): string[] {
  const known = { ...builtIn(player), ...player.placeholders };
  const found = new Set<string>();
  for (const text of texts) for (const m of text.matchAll(/%([^%\s]+)%/g)) if (!(m[1] in known)) found.add(m[1]);
  return [...found].sort();
}

export function hasPermission(player: TestPlayer, permission: string): boolean {
  const want = permission.trim().toLowerCase();
  if (!want) return true;
  return player.permissions.some((raw) => {
    const p = raw.trim().toLowerCase();
    return p === want || p === "*" || (p.endsWith(".*") && want.startsWith(p.slice(0, -1)));
  });
}

const number = (text: string) => {
  const n = Number(text.trim().replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

export function holds(c: Condition, player: TestPlayer): boolean {
  let ok: boolean;
  switch (c.type) {
    case "permission":
      ok = hasPermission(player, c.value);
      break;
    case "money":
      ok = player.money >= (number(fill(c.value, player)) ?? Number.POSITIVE_INFINITY);
      break;
    case "levels":
      ok = player.levels >= (number(fill(c.value, player)) ?? Number.POSITIVE_INFINITY);
      break;
    case "placeholder": {
      const left = fill(c.value, player);
      const right = fill(c.other, player);
      const [a, b] = [number(left), number(right)];
      switch (c.compare) {
        case "is":
          ok = left === right;
          break;
        case "contains":
          ok = left.includes(right);
          break;
        case "atLeast":
          ok = a !== null && b !== null && a >= b;
          break;
        case "atMost":
          ok = a !== null && b !== null && a <= b;
          break;
        case "more":
          ok = a !== null && b !== null && a > b;
          break;
        case "less":
          ok = a !== null && b !== null && a < b;
          break;
      }
      break;
    }
  }
  return c.negate ? !ok : ok;
}

/** The state the game shows in each slot: the first, by priority, whose view conditions hold. */
export function visibleItems(menu: Menu, player: TestPlayer): Map<number, Item> {
  const shown = new Map<number, Item>();
  const ordered = [...menu.items].sort((a, b) => a.priority - b.priority);
  for (const item of ordered) {
    if (!item.view.every((c) => holds(c, player))) continue;
    for (const slot of item.slots) if (slot < menu.rows * 9 && !shown.has(slot)) shown.set(slot, item);
  }
  return shown;
}

/** The menu as the player sees it: one item per slot, placeholders filled in. */
export function resolveMenu(menu: Menu, player: TestPlayer): Menu {
  const items: Item[] = [];
  for (const [slot, item] of visibleItems(menu, player)) {
    items.push({ ...item, id: `${item.id}@${slot}`, slots: [slot], priority: 0, name: fill(item.name, player), lore: item.lore.map((l) => fill(l, player)) });
  }
  return { ...menu, title: fill(menu.title, player), items };
}

// ---- running actions -----------------------------------------------------------

export type LogKind = "chat" | "player" | "console" | "sound" | "open" | "close" | "refresh" | "deny" | "cooldown" | "note";

export interface LogLine {
  kind: LogKind;
  text: string;
}

/** What playing a list of actions led to. */
export interface Outcome {
  log: LogLine[];
  /** Menu to switch to, or `null` to close; `undefined` keeps the current one. */
  next?: string | null;
  /** The player after commands that change money or permissions; missing when nothing changed. */
  player?: TestPlayer;
}

/**
 * The few server commands whose effect the test player can show: economy and
 * LuckPerms permissions. Everything else is only logged.
 */
export function commandEffect(command: string, player: TestPlayer): TestPlayer | null {
  const words = command.trim().replace(/^\//, "").split(/\s+/);
  const [cmd, verb, , arg] = words.map((w) => w.toLowerCase());
  if (["eco", "economy", "money", "essentials:eco"].includes(cmd) && words.length >= 4) {
    const amount = Number(arg);
    if (!Number.isFinite(amount)) return null;
    if (verb === "give" || verb === "add") return { ...player, money: player.money + amount };
    if (verb === "take" || verb === "remove") return { ...player, money: Math.max(0, player.money - amount) };
    if (verb === "set") return { ...player, money: amount };
    return null;
  }
  // lp user <name> permission set|unset <node> [true|false]
  if (["lp", "luckperms", "perms", "permissions"].includes(cmd) && verb === "user" && words[3]?.toLowerCase() === "permission") {
    const action = words[4]?.toLowerCase();
    const node = words[5];
    if (!node) return null;
    const without = player.permissions.filter((p) => p.toLowerCase() !== node.toLowerCase());
    if (action === "set" && words[6]?.toLowerCase() !== "false") return { ...player, permissions: [...without, node] };
    if (action === "unset" || action === "set") return { ...player, permissions: without };
  }
  return null;
}

/** Commands that open one of the project's menus, the way the menu plugin registers them. */
export function commandIndex(menus: Pick<Menu, "id" | "command">[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const m of menus) {
    for (const cmd of m.command.split(/[,\s]+/)) {
      const c = cmd.replace(/^\//, "").toLowerCase();
      if (c) index.set(c, m.id);
    }
  }
  return index;
}

/**
 * Runs actions in order. Leaving the menu (another menu, close) stops nothing in
 * a real plugin, but nothing after it is seen, so the rest is still logged.
 */
export function runActions(actions: Action[], start: TestPlayer, commands: Map<string, string>): Outcome {
  const out: Outcome = { log: [] };
  let player = start;
  for (const a of actions) {
    const value = fill(a.value, player).trim();
    if (a.type === "player" || a.type === "console") {
      const changed = commandEffect(value, player);
      if (changed) player = out.player = changed;
    }
    switch (a.type) {
      case "message":
        out.log.push({ kind: "chat", text: value });
        break;
      case "player": {
        const cmd = value.replace(/^\//, "");
        out.log.push({ kind: "player", text: `/${cmd}` });
        // A command that opens another menu of the project opens it here too.
        const target = commands.get(cmd.split(/\s+/)[0].toLowerCase());
        if (target && out.next === undefined) out.next = target;
        break;
      }
      case "console":
        out.log.push({ kind: "console", text: value.replace(/^\//, "") });
        break;
      case "sound":
        out.log.push({ kind: "sound", text: value });
        break;
      case "openMenu":
        out.log.push({ kind: "open", text: value });
        if (out.next === undefined) out.next = value;
        break;
      case "close":
        out.log.push({ kind: "close", text: "" });
        if (out.next === undefined) out.next = null;
        break;
      case "refresh":
        out.log.push({ kind: "refresh", text: "" });
        break;
    }
  }
  return out;
}

/** Cooldowns in progress: `menu/item/click` → when it ends, in ms. */
export type Cooldowns = Record<string, number>;

export const cooldownKey = (menu: string, item: string, click: Click) => `${menu}/${item}/${click}`;

/**
 * A click on `item`: the conditions and cooldown of that kind of click decide
 * between its actions and its deny actions.
 */
export function clickItem(
  menu: Menu,
  item: Item,
  click: Click,
  player: TestPlayer,
  commands: Map<string, string>,
  cooldowns: Cooldowns,
  now: number,
): Outcome & { cooldowns: Cooldowns } {
  const gate = item.gates[click];
  const actions = item.actions[click];
  const key = cooldownKey(menu.id, item.id, click);
  const waiting = (cooldowns[key] ?? 0) > now;
  const failed = gate.conditions.filter((c) => !holds(c, player));
  if (waiting || failed.length > 0) {
    const reason: LogLine = waiting
      ? { kind: "cooldown", text: String(Math.ceil((cooldowns[key] - now) / 1000)) }
      : { kind: "deny", text: failed.map(describe).join(", ") };
    const denied = runActions(gate.deny, player, commands);
    return { ...denied, log: [reason, ...denied.log], cooldowns };
  }
  const done = runActions(actions, player, commands);
  // As in the export, only a click that does something starts a cooldown.
  const next = gate.cooldown > 0 && actions.length > 0 ? { ...cooldowns, [key]: now + gate.cooldown * 1000 } : cooldowns;
  return { ...done, cooldowns: next };
}

/** A short, language-neutral account of a condition, for the log. */
export function describe(c: Condition): string {
  const not = c.negate ? "!" : "";
  switch (c.type) {
    case "permission":
      return `${not}${c.value}`;
    case "money":
      return `${not}$${c.value}`;
    case "levels":
      return `${not}lvl ${c.value}`;
    case "placeholder": {
      const op = { is: "=", contains: "∋", atLeast: "≥", atMost: "≤", more: ">", less: "<" }[c.compare];
      return `${not}${c.value} ${op} ${c.other}`;
    }
  }
}

/** Which kind of click a mouse event is, in the game's terms. */
export function clickOf(button: number, shift: boolean): Click | null {
  if (button === 0) return shift ? "shiftLeft" : "left";
  if (button === 2) return shift ? "shiftRight" : "right";
  if (button === 1) return "middle";
  return null;
}
