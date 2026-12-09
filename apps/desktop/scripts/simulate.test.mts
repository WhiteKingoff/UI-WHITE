import assert from "node:assert/strict";

// Run: npm run test:sim (Node 22+, which can strip TypeScript types).
import * as sim from "../src/features/menu/simulate.ts";
const gate = () => ({ conditions: [] as any[], deny: [] as any[], cooldown: 0 });
const gates = () => ({ left: gate(), right: gate(), shiftLeft: gate(), shiftRight: gate(), middle: gate() });
const acts = () => ({ left: [] as any[], right: [], shiftLeft: [], shiftRight: [], middle: [] });
const item = (id: string, slots: number[], extra: any = {}) => ({ id, slots, material: "minecraft:stone", amount: 1, name: "", lore: [], modelData: null, glow: false, head: "", actions: acts(), priority: 0, view: [], gates: gates(), update: false, ...extra });
const cond = (type: string, value: string, extra: any = {}) => ({ type, value, compare: "is", other: "", negate: false, ...extra });

const player = { ...sim.defaultPlayer(), money: 50, permissions: ["shop.*"], placeholders: { rank: "VIP" } };

// placeholders
assert.equal(sim.fill("Hi %player_name%, %rank% %missing% $%vault_eco_balance%", player), "Hi Steve, VIP %missing% $50");
assert.deepEqual(sim.unknownPlaceholders(["%a% %player_name%", "%b%"], player), ["a", "b"]);

// permissions
assert.ok(sim.hasPermission(player, "shop.buy"));
assert.ok(!sim.hasPermission(player, "admin"));
assert.ok(sim.hasPermission({ ...player, permissions: ["*"] }, "admin"));

// conditions
assert.ok(sim.holds(cond("money", "50"), player));
assert.ok(!sim.holds(cond("money", "51"), player));
assert.ok(sim.holds(cond("money", "51", { negate: true }), player));
assert.ok(sim.holds(cond("placeholder", "%rank%", { compare: "is", other: "VIP" }), player));
assert.ok(sim.holds(cond("placeholder", "%player_level%", { compare: "less", other: "30" }), player));
assert.ok(!sim.holds(cond("placeholder", "%nope%", { compare: "atLeast", other: "1" }), player));

// states: the first visible by priority wins
const menu = {
  schemaVersion: 1, id: "shop", title: "Shop of %player_name%", command: "shop, store", rows: 1, background: null, backgroundX: 0, backgroundY: 0,
  onOpen: [], onClose: [],
  items: [
    item("locked", [0], { priority: 1, name: "Locked" }),
    item("vip", [0], { priority: 0, view: [cond("permission", "vip")], name: "VIP" }),
    item("far", [30]),
  ],
};
const shown = sim.visibleItems(menu, player);
assert.equal(shown.get(0).id, "locked");
assert.equal(shown.has(30), false);
assert.equal(sim.visibleItems(menu, { ...player, permissions: ["vip"] }).get(0).id, "vip");
assert.equal(sim.resolveMenu(menu, player).title, "Shop of Steve");

// clicks
const commands = sim.commandIndex([menu, { id: "warps", command: "warps" }]);
assert.equal(commands.get("store"), "shop");
const buy = item("buy", [1], {
  actions: { ...acts(), left: [{ type: "console", value: "eco take %player_name% 40" }, { type: "message", value: "&aBought" }, { type: "player", value: "/warps" }] },
  gates: { ...gates(), left: { conditions: [cond("money", "40")], deny: [{ type: "message", value: "&cNo money" }], cooldown: 5 } },
});
let r = sim.clickItem(menu, buy, "left", player, commands, {}, 1000);
assert.deepEqual(r.log.map((l: any) => l.kind), ["console", "chat", "player"]);
assert.equal(r.log[0].text, "eco take Steve 40");
assert.equal(r.next, "warps");
assert.equal(r.cooldowns["shop/buy/left"], 6000);
// on cooldown: deny actions
r = sim.clickItem(menu, buy, "left", player, commands, r.cooldowns, 2500);
assert.deepEqual(r.log.map((l: any) => [l.kind, l.text]), [["cooldown", "4"], ["chat", "&cNo money"]]);
assert.equal(r.next, undefined);
// failing condition
r = sim.clickItem(menu, buy, "left", { ...player, money: 10 }, commands, {}, 0);
assert.deepEqual(r.log.map((l: any) => l.kind), ["deny", "chat"]);
assert.equal(r.log[0].text, "$40");
// a click with nothing to do starts no cooldown
r = sim.clickItem(menu, item("x", [2], { gates: { ...gates(), right: { conditions: [], deny: [], cooldown: 3 } } }), "right", player, commands, {}, 0);
assert.deepEqual(r.cooldowns, {});
// close stops at the first exit
r = sim.runActions([{ type: "close", value: "" }, { type: "openMenu", value: "shop" }], player, commands);
assert.equal(r.next, null);

assert.equal(sim.clickOf(0, true), "shiftLeft");
assert.equal(sim.clickOf(1, false), "middle");
console.log("simulate: all ok");

// commands that change the player
const rich = { ...sim.defaultPlayer(), money: 1000 };
assert.equal(sim.commandEffect("eco take Steve 300", rich).money, 700);
assert.equal(sim.commandEffect("/eco give Steve 5", rich).money, 1005);
assert.equal(sim.commandEffect("eco take Steve 5000", rich).money, 0);
assert.equal(sim.commandEffect("eco take Steve lots", rich), null);
assert.deepEqual(sim.commandEffect("lp user Steve permission set kit.vip", rich).permissions, ["kit.vip"]);
assert.deepEqual(sim.commandEffect("lp user Steve permission unset kit.vip", { ...rich, permissions: ["kit.vip", "a"] }).permissions, ["a"]);
assert.equal(sim.commandEffect("give Steve diamond 1", rich), null);
// later actions see the change
const seq = sim.runActions([{ type: "console", value: "eco take %player_name% 400" }, { type: "message", value: "Left: %vault_eco_balance%" }], rich, new Map());
assert.equal(seq.player.money, 600);
assert.equal(seq.log[1].text, "Left: 600");
assert.equal(sim.runActions([{ type: "message", value: "x" }], rich, new Map()).player, undefined);
console.log("effects: all ok");
