/**
 * Ready-made things to put in a project: menus, HUDs, holograms, dialogs and
 * pictures, each a working example to change rather than start from nothing.
 * Server texts are in Russian, as the rest of the starting material.
 */
import { type Dialog, newButton, newBody, newDialog, newInput } from "@/features/dialog/model";
import { type Hologram, leaderboardLines, newHologram, newLeaderboard, newLine, type Page } from "@/features/holo/model";
import { type Hud, type HudElement, type HudKind, newElement, newHud } from "@/features/hud/model";
import { type Action, type Item, type Menu, newCondition, newItem, newMenu } from "@/features/menu/model";
import templates from "@/features/menu/templates.json";
import { BACKGROUND_THEMES, renderBackground } from "@/features/pixel/menuBackground";
import { renderTag, TAG_PRESETS } from "@/features/pixel/tag";
import { type Art, bar, ICONS, panel } from "./art";

export type SpriteKind = "texture" | "icon";

/** What a preset puts in the project. */
export interface Draft {
  sprites: { kind: SpriteKind; name: string; art: Art }[];
  menus: Menu[];
  huds: Hud[];
  holograms: Hologram[];
  dialogs: Dialog[];
}

export const CATEGORIES = ["kits", "menus", "huds", "holograms", "dialogs", "art"] as const;
export type Category = (typeof CATEGORIES)[number];

export interface Preset {
  id: string;
  category: Category;
  name: { ru: string; en: string };
  about: { ru: string; en: string };
  build(): Draft;
}

const empty = (): Draft => ({ sprites: [], menus: [], huds: [], holograms: [], dialogs: [] });

/** Several drafts as one; a picture two of them share goes in once. */
function merge(...drafts: Draft[]): Draft {
  const out = empty();
  for (const d of drafts) {
    for (const s of d.sprites) if (!out.sprites.some((x) => x.kind === s.kind && x.name === s.name)) out.sprites.push(s);
    out.menus.push(...d.menus);
    out.huds.push(...d.huds);
    out.holograms.push(...d.holograms);
    out.dialogs.push(...d.dialogs);
  }
  return out;
}

// ---- menus -------------------------------------------------------------------

const act = (type: Action["type"], value = ""): Action => ({ type, value });

/** A menu on a dark generated background, and a way to add items to it. */
function menu(id: string, title: string, rows: number) {
  const bg = `bg_dark_${rows}`;
  const m: Menu = { ...newMenu(id, title), rows, background: bg };
  const sprite = { kind: "texture" as const, name: bg, art: renderBackground({ rows, ...BACKGROUND_THEMES[1], slots: "bevel", banner: true, inventory: true, rounded: true }) };
  const add = (slot: number, material: string, name: string, lore: string[], left: Action[] = [], extra: Partial<Item> = {}) => {
    const it: Item = { ...newItem(m, slot, material), name, lore, ...extra };
    it.actions = { ...it.actions, left };
    m.items.push(it);
    return it;
  };
  return { m, sprite, add };
}

const back = (to: string): [string, string, string[], Action[]] => ["minecraft:arrow", "&7« Назад", [], [act("openMenu", to)]];

function mainMenu(): Draft {
  const { m, sprite, add } = menu("menu_main", "&8Главное меню", 3);
  add(10, "minecraft:compass", "&a&lВарпы", ["&7Спавн, шахта, арена, ферма.", "", "&e▶ Открыть"], [act("openMenu", "warps")]);
  add(12, "minecraft:emerald", "&2&lМагазин", ["&7Полезные вещи за монеты.", "", "&e▶ Открыть"], [act("openMenu", "shop")]);
  add(14, "minecraft:chest", "&6&lЕжедневные награды", ["&7Заходите каждый день", "&7и забирайте подарок.", "", "&e▶ Открыть"], [act("openMenu", "rewards")]);
  add(16, "minecraft:player_head", "&b&l%player_name%", ["&7Баланс: &e%vault_eco_balance%", "&7Уровень: &a%player_level%", "&7Пинг: &f%player_ping% мс"], [], { head: "%player_name%", update: true });
  add(22, "minecraft:barrier", "&cЗакрыть", [], [act("close")]);
  return { ...empty(), sprites: [sprite], menus: [m] };
}

function shop(): Draft {
  const { m, sprite, add } = menu("shop", "&8Магазин", 4);
  const goods: [number, string, string, number, string][] = [
    [10, "minecraft:diamond", "&bАлмаз", 100, "give %player_name% diamond 1"],
    [11, "minecraft:golden_apple", "&6Золотое яблоко", 60, "give %player_name% golden_apple 1"],
    [12, "minecraft:ender_pearl", "&5Жемчуг Эндера", 40, "give %player_name% ender_pearl 4"],
    [13, "minecraft:experience_bottle", "&aПузырёк опыта", 25, "give %player_name% experience_bottle 16"],
    [14, "minecraft:cooked_beef", "&cСтейк", 10, "give %player_name% cooked_beef 32"],
    [15, "minecraft:torch", "&eФакелы", 5, "give %player_name% torch 64"],
    [16, "minecraft:name_tag", "&fБирка", 150, "give %player_name% name_tag 1"],
  ];
  for (const [slot, material, name, price, give] of goods) {
    const it = add(slot, material, name, [`&7Цена: &e${price} монет`, "", "&e▶ ЛКМ — купить"], [
      act("console", `eco take %player_name% ${price}`),
      act("console", give),
      act("sound", "entity.experience_orb.pickup"),
      act("message", `&aВы купили ${name}&a.`),
    ]);
    it.gates.left = { conditions: [{ ...newCondition(), type: "money", value: String(price) }], deny: [act("message", "&cНе хватает монет.")], cooldown: 0 };
  }
  add(27, ...back("menu_main"));
  add(31, "minecraft:gold_nugget", "&eВаш баланс", ["&f%vault_eco_balance% &7монет"], [], { update: true });
  return { ...empty(), sprites: [sprite], menus: [m] };
}

function rewards(): Draft {
  const { m, sprite, add } = menu("rewards", "&8Ежедневные награды", 3);
  const day = 24 * 60 * 60;
  const reward = (slot: number, material: string, name: string, lore: string[], money: number, permission: string) => {
    const it = add(slot, material, name, [...lore, "", "&e▶ Забрать (раз в сутки)"], [
      act("console", `eco give %player_name% ${money}`),
      act("sound", "entity.player.levelup"),
      act("message", `&aНаграда получена: &e+${money} монет`),
    ]);
    it.gates.left = {
      conditions: permission ? [{ ...newCondition(), type: "permission", value: permission }] : [],
      deny: [act("message", "&cЭта награда для другого ранга.")],
      cooldown: day,
    };
  };
  reward(11, "minecraft:chest", "&fОбычная награда", ["&7Для всех игроков.", "&e+50 монет"], 50, "");
  reward(13, "minecraft:ender_chest", "&6VIP-награда", ["&7Только для VIP.", "&e+150 монет"], 150, "group.vip");
  reward(15, "minecraft:shulker_box", "&dPremium-награда", ["&7Только для Premium.", "&e+400 монет"], 400, "group.premium");
  add(18, ...back("menu_main"));
  return { ...empty(), sprites: [sprite], menus: [m] };
}

function warps(): Draft {
  const { m, sprite, add } = menu("warps", "&8Варпы", 3);
  add(10, "minecraft:grass_block", "&aСпавн", ["&7Начало пути."], [act("player", "spawn"), act("close")]);
  add(12, "minecraft:diamond_pickaxe", "&bШахта", ["&7Руды и пещеры."], [act("player", "warp mine"), act("close")]);
  add(14, "minecraft:iron_sword", "&cАрена", ["&7Сражения с игроками.", "&cЗдесь можно умереть!"], [act("player", "warp pvp"), act("close")]);
  add(16, "minecraft:wheat", "&eФерма", ["&7Поля и животные."], [act("player", "warp farm"), act("close")]);
  add(18, ...back("menu_main"));
  return { ...empty(), sprites: [sprite], menus: [m] };
}

function confirm(): Draft {
  const { m, sprite, add } = menu("confirm", "&8Подтверждение", 3);
  add(13, "minecraft:paper", "&fВы уверены?", ["&7Поменяйте команды кнопок", "&7на нужное действие."]);
  for (const slot of [10, 11, 12]) add(slot, "minecraft:lime_stained_glass_pane", "&a&lДа", [], [act("message", "&aГотово!"), act("close")]);
  for (const slot of [14, 15, 16]) add(slot, "minecraft:red_stained_glass_pane", "&c&lНет", [], [act("close")]);
  return { ...empty(), sprites: [sprite], menus: [m] };
}

/** Menus taken from a real server, as the new-menu dialog offers them. */
const REAL = (templates as unknown as { key: string; name: { ru: string; en: string }; menu: Menu }[]).map(
  (tpl): Preset => ({
    id: `real_${tpl.key}`,
    category: "menus",
    name: { ru: `${tpl.name.ru} · с сервера`, en: `${tpl.name.en} · from a server` },
    about: {
      ru: `С реального сервера: ${tpl.menu.rows} ряд., предметов — ${tpl.menu.items.length}. Числа custom model data — того сервера, замените на свои.`,
      en: `From a real server: ${tpl.menu.rows} rows, ${tpl.menu.items.length} items. Its custom model data numbers are that server's: put in yours.`,
    },
    build: () => ({ ...empty(), menus: [structuredClone(tpl.menu)] }),
  }),
);

// ---- HUDs --------------------------------------------------------------------

function element(hud: Hud, kind: HudKind, patch: Partial<HudElement>): HudElement {
  const e = { ...newElement(hud, kind), ...patch };
  hud.elements.push(e);
  return e;
}

const tex = (name: string) => ({ kind: "texture" as const, name });
const ico = (name: string) => ({ kind: "icon" as const, name });

function statusHud(): Draft {
  const hud = newHud("status");
  const at = { anchorX: 0, anchorY: 0 };
  element(hud, "image", { id: "panel", ...at, x: 4, y: 4, layer: -1, sprite: tex("hud_panel") });
  element(hud, "head", { id: "face", ...at, x: 8, y: 8, scale: 3 });
  element(hud, "text", { id: "name", ...at, x: 36, y: 8, text: "&f%player_name%", outline: true });
  element(hud, "bar", { id: "health", ...at, x: 36, y: 19, source: "health", sprite: tex("hp_full"), background: tex("hp_empty"), segments: 40 });
  element(hud, "bar", { id: "food", ...at, x: 36, y: 27, source: "food", sprite: tex("food_full"), background: tex("food_empty"), segments: 20 });
  return {
    ...empty(),
    huds: [hud],
    sprites: [
      { kind: "texture", name: "hud_panel", art: panel(112, 32) },
      { kind: "texture", name: "hp_full", art: bar(74, 6, "#e0262e") },
      { kind: "texture", name: "hp_empty", art: bar(74, 6, "#3a3a40") },
      { kind: "texture", name: "food_full", art: bar(74, 6, "#d9822b") },
      { kind: "texture", name: "food_empty", art: bar(74, 6, "#3a3a40") },
    ],
  };
}

function walletHud(): Draft {
  const hud = newHud("wallet");
  const at = { anchorX: 100, anchorY: 0 };
  element(hud, "image", { id: "coin", ...at, x: -14, y: 6, sprite: ico("coin") });
  element(hud, "text", { id: "money", ...at, x: -18, y: 6, text: "&e%vault_eco_balance%", align: "right", outline: true });
  element(hud, "text", { id: "online", ...at, x: -6, y: 18, text: "&7Онлайн: &f%server_online%", align: "right", outline: true });
  return { ...empty(), huds: [hud], sprites: [{ kind: "icon", name: "coin", art: ICONS.coin }] };
}

function targetHud(): Draft {
  const hud: Hud = { ...newHud("target"), popup: { seconds: 3, trigger: "attack" } };
  const at = { anchorX: 50, anchorY: 0 };
  element(hud, "text", { id: "label", ...at, x: 0, y: 12, text: "&c%entity_health% &7/ &f%entity_max_health%", align: "center", outline: true });
  element(hud, "bar", {
    id: "health",
    ...at,
    x: -50,
    y: 22,
    source: "placeholder",
    value: "%entity_health%",
    max: "%entity_max_health%",
    sprite: tex("target_full"),
    background: tex("target_empty"),
    segments: 50,
  });
  return {
    ...empty(),
    huds: [hud],
    sprites: [
      { kind: "texture", name: "target_full", art: bar(100, 5, "#c2185b") },
      { kind: "texture", name: "target_empty", art: bar(100, 5, "#2b2b30") },
    ],
  };
}

function rewardHud(): Draft {
  const hud: Hud = { ...newHud("reward"), popup: { seconds: 4, trigger: "command" } };
  const at = { anchorX: 50, anchorY: 25 };
  element(hud, "image", { id: "star", ...at, x: -5, y: -14, sprite: ico("star"), scale: 2 });
  element(hud, "text", { id: "title", ...at, x: 0, y: 6, text: "&6&lНАГРАДА ПОЛУЧЕНА", align: "center", outline: true });
  element(hud, "text", { id: "amount", ...at, x: 0, y: 17, text: "&e+100 монет", align: "center", outline: true });
  return { ...empty(), huds: [hud], sprites: [{ kind: "icon", name: "star", art: ICONS.star }] };
}

// ---- holograms ---------------------------------------------------------------

function welcomeHolo(): Draft {
  const icon = { ...newLine("icon"), material: "minecraft:nether_star" };
  const h = newHologram("spawn_welcome", [
    icon,
    newLine("text", "&6&lДОБРО ПОЖАЛОВАТЬ"),
    newLine("text", "&7Привет, &f%player_name%&7!"),
    newLine("text", "&7Онлайн: &a%server_online%"),
    newLine("text", ""),
    newLine("text", "&e▶ Нажмите, чтобы открыть меню"),
  ]);
  h.location = { world: "world", x: 0.5, y: 102, z: 0.5 };
  h.pages[0].actions = [{ click: "left", kind: "command", value: "menu_main" }];
  return { ...empty(), holograms: [h] };
}

function topHolo(): Draft {
  const h = newHologram("top_money", leaderboardLines(newLeaderboard("&6&lТОП БОГАЧЕЙ", "&7Вы на &f{place}&7 месте")));
  h.location = { world: "world", x: 6.5, y: 102, z: 0.5 };
  return { ...empty(), holograms: [h] };
}

function tipsHolo(): Draft {
  const tips: [string, string, string][] = [
    ["minecraft:compass", "&bВарпы", "&7Команда &f/warp &7— быстрые перемещения"],
    ["minecraft:chest", "&6Награды", "&7Заходите каждый день за подарком"],
    ["minecraft:emerald", "&2Магазин", "&7Тратьте монеты в &f/shop"],
  ];
  const pages: Page[] = tips.map(([material, title, text], i) => ({
    lines: [{ ...newLine("icon"), material }, newLine("text", title), newLine("text", text), newLine("text", `&8${i + 1} / ${tips.length} · нажмите, чтобы листать`)],
    actions: [{ click: "left", kind: "nextPage", value: "" }],
  }));
  const h = { ...newHologram("tips"), pages };
  h.location = { world: "world", x: -5.5, y: 102, z: 0.5 };
  return { ...empty(), holograms: [h] };
}

// ---- dialogs -----------------------------------------------------------------

function rulesDialog(): Draft {
  const d: Dialog = {
    ...newDialog("rules", "confirmation"),
    title: "&6&lПравила сервера",
    body: [
      { ...newBody(), text: "&f1. &7Не используйте читы и сторонние программы." },
      { ...newBody(), text: "&f2. &7Уважайте других игроков, без оскорблений." },
      { ...newBody(), text: "&f3. &7Не ломайте чужие постройки." },
      { ...newBody(), text: "&f4. &7Не рекламируйте другие серверы." },
    ],
    buttons: [
      { ...newButton("&aПринимаю"), tooltip: "Закрыть окно и играть" },
      { ...newButton("&7Читать на сайте"), action: "url", value: "https://example.com/rules", tooltip: "Замените ссылку на свою" },
    ],
    canCloseWithEscape: false,
  };
  return { ...empty(), dialogs: [d] };
}

function linksDialog(): Draft {
  const link = (label: string, url: string) => ({ ...newButton(label), action: "url" as const, value: url, tooltip: "Замените ссылку на свою" });
  const d: Dialog = {
    ...newDialog("links", "multiAction"),
    title: "&b&lНаши ссылки",
    body: [{ ...newBody(), text: "&7Новости, розыгрыши и поддержка — у нас в соцсетях." }],
    buttons: [link("&9Discord", "https://example.com/discord"), link("&bTelegram", "https://example.com/telegram"), link("&fСайт", "https://example.com"), link("&6Донат", "https://example.com/store")],
    exit: newButton("Закрыть"),
    columns: 2,
  };
  return { ...empty(), dialogs: [d] };
}

function reportDialog(): Draft {
  const d: Dialog = { ...newDialog("report", "notice"), title: "&c&lЖалоба на игрока", body: [{ ...newBody(), text: "&7Опишите, что случилось. Модераторы проверят." }] };
  d.inputs = [
    { ...newInput(d, "text"), key: "player", label: "Ник игрока", maxLength: 16 },
    {
      ...newInput(d, "choice"),
      key: "reason",
      label: "Причина",
      options: [
        { id: "cheats", display: "Читы", initial: true },
        { id: "chat", display: "Оскорбления в чате", initial: false },
        { id: "grief", display: "Гриферство", initial: false },
      ],
    },
    { ...newInput(d, "text"), key: "details", label: "Подробности", maxLength: 200, lines: 3 },
  ];
  d.buttons = [{ ...newButton("&cОтправить"), action: "command", value: "report $(player) $(reason) $(details)", tooltip: "Нужен плагин с командой /report" }];
  return { ...empty(), dialogs: [d] };
}

// ---- pictures ----------------------------------------------------------------

function ranks(): Draft {
  const sprites = TAG_PRESETS.flatMap((p) => {
    const art = renderTag({ text: p.text, plate: p.plate, ink: p.ink, height: 9, shape: "rounded", outline: true, shade: true, shadow: false });
    return art ? [{ kind: "icon" as const, name: `rank_${p.id}`, art }] : [];
  });
  return { ...empty(), sprites };
}

function backgrounds(): Draft {
  const themes = BACKGROUND_THEMES.filter((t) => ["classic", "dark", "wood", "amethyst"].includes(t.id));
  const sprites = themes.flatMap((theme) =>
    [3, 6].map((rows) => ({ kind: "texture" as const, name: `bg_${theme.id}_${rows}`, art: renderBackground({ rows, ...theme, slots: "bevel", banner: true, inventory: true, rounded: true }) })),
  );
  return { ...empty(), sprites };
}

function icons(): Draft {
  return { ...empty(), sprites: Object.entries(ICONS).map(([name, art]) => ({ kind: "icon" as const, name, art })) };
}

// ---- the list ----------------------------------------------------------------

export const PRESETS: Preset[] = [
  {
    id: "starter",
    category: "kits",
    name: { ru: "Стартовый набор сервера", en: "Server starter kit" },
    about: {
      ru: "Главное меню, магазин, ежедневные награды и варпы, связанные между собой; HUD со здоровьем и деньгами; голограммы на спавне; окна с правилами и ссылками.",
      en: "A main menu, a shop, daily rewards and warps that link to each other; HUDs with health and money; spawn holograms; rules and links dialogs.",
    },
    build: () => merge(mainMenu(), shop(), rewards(), warps(), statusHud(), walletHud(), welcomeHolo(), topHolo(), rulesDialog(), linksDialog()),
  },
  {
    id: "lobby",
    category: "kits",
    name: { ru: "Лобби", en: "Lobby" },
    about: {
      ru: "Для сервера-лобби: главное меню, варпы, приветствие, топ и листающиеся подсказки, окно ссылок.",
      en: "For a lobby server: main menu, warps, a welcome, a top and paged tips, a links dialog.",
    },
    build: () => merge(mainMenu(), warps(), welcomeHolo(), topHolo(), tipsHolo(), linksDialog()),
  },
  {
    id: "menu_main",
    category: "menus",
    name: { ru: "Главное меню", en: "Main menu" },
    about: { ru: "Кнопки варпов, магазина, наград и профиль с головой игрока на тёмном фоне.", en: "Buttons to warps, the shop and rewards, and a profile with the player's head, on a dark background." },
    build: mainMenu,
  },
  {
    id: "shop",
    category: "menus",
    name: { ru: "Магазин за монеты", en: "Coin shop" },
    about: {
      ru: "7 товаров: проверка денег, списание через /eco, выдача через /give, звук и сообщение. Без денег — отказ.",
      en: "7 goods: checks money, takes it with /eco, gives with /give, plays a sound and says so. Refuses without money.",
    },
    build: shop,
  },
  {
    id: "rewards",
    category: "menus",
    name: { ru: "Ежедневные награды", en: "Daily rewards" },
    about: {
      ru: "Обычная, VIP и Premium награды раз в сутки: перезарядка и проверка прав уже настроены.",
      en: "Regular, VIP and Premium rewards once a day: the cooldown and permission checks are set up.",
    },
    build: rewards,
  },
  {
    id: "warps",
    category: "menus",
    name: { ru: "Варпы", en: "Warps" },
    about: { ru: "Спавн, шахта, арена и ферма: команда от игрока и закрытие меню.", en: "Spawn, mine, arena and farm: a player command and the menu closes." },
    build: warps,
  },
  {
    id: "confirm",
    category: "menus",
    name: { ru: "Подтверждение", en: "Confirmation" },
    about: { ru: "Зелёные «Да» и красные «Нет» по бокам вопроса — для покупок и опасных действий.", en: "Green Yes and red No around a question, for purchases and risky actions." },
    build: confirm,
  },
  ...REAL,
  {
    id: "hud_status",
    category: "huds",
    name: { ru: "Статус игрока", en: "Player status" },
    about: { ru: "Панель слева сверху: голова, ник, полосы здоровья и голода.", en: "A panel at the top left: head, name, health and hunger bars." },
    build: statusHud,
  },
  {
    id: "hud_wallet",
    category: "huds",
    name: { ru: "Деньги и онлайн", en: "Money and online" },
    about: { ru: "Справа сверху: монетка, баланс и онлайн сервера.", en: "At the top right: a coin, the balance and the server's online count." },
    build: walletHud,
  },
  {
    id: "hud_target",
    category: "huds",
    name: { ru: "Здоровье цели", en: "Target health" },
    about: { ru: "Всплывает на 3 секунды, когда игрок бьёт моба: полоса и числа здоровья цели.", en: "Comes up for 3 seconds when the player hits a mob: the target's health bar and numbers." },
    build: targetHud,
  },
  {
    id: "hud_reward",
    category: "huds",
    name: { ru: "Награда получена", en: "Reward received" },
    about: { ru: "Всплывает по команде на 4 секунды: звезда и надпись. Вызывайте из меню наград.", en: "Comes up on a command for 4 seconds: a star and a caption. Call it from the rewards menu." },
    build: rewardHud,
  },
  {
    id: "holo_welcome",
    category: "holograms",
    name: { ru: "Приветствие на спавне", en: "Spawn welcome" },
    about: { ru: "Звезда, приветствие по нику, онлайн; по клику открывает главное меню.", en: "A star, a greeting by name, the online count; a click opens the main menu." },
    build: welcomeHolo,
  },
  {
    id: "holo_top",
    category: "holograms",
    name: { ru: "Топ богачей", en: "Richest players" },
    about: { ru: "Топ-10 по деньгам через ajLeaderboards и место самого игрока.", en: "Top 10 by money through ajLeaderboards, and the viewer's own place." },
    build: topHolo,
  },
  {
    id: "holo_tips",
    category: "holograms",
    name: { ru: "Подсказки", en: "Tips" },
    about: { ru: "Три страницы с подсказками, листаются по клику.", en: "Three pages of tips, turned with a click." },
    build: tipsHolo,
  },
  {
    id: "dialog_rules",
    category: "dialogs",
    name: { ru: "Правила сервера", en: "Server rules" },
    about: { ru: "Список правил и кнопка «Принимаю»; закрыть через Esc нельзя.", en: "A list of rules and an Accept button; Esc does not close it." },
    build: rulesDialog,
  },
  {
    id: "dialog_links",
    category: "dialogs",
    name: { ru: "Ссылки сервера", en: "Server links" },
    about: { ru: "Discord, Telegram, сайт и донат кнопками в две колонки.", en: "Discord, Telegram, the site and the store as buttons in two columns." },
    build: linksDialog,
  },
  {
    id: "dialog_report",
    category: "dialogs",
    name: { ru: "Жалоба на игрока", en: "Player report" },
    about: { ru: "Ник, причина из списка и подробности уходят в команду /report.", en: "A name, a reason from a list and details go into a /report command." },
    build: reportDialog,
  },
  {
    id: "ranks",
    category: "art",
    name: { ru: "Плашки рангов", en: "Rank tags" },
    about: { ru: "OWNER, ADMIN, MOD, HELPER, VIP, MVP, PLAYER — иконки высотой 9 пикселей для чата и таба.", en: "OWNER, ADMIN, MOD, HELPER, VIP, MVP, PLAYER: 9-pixel icons for chat and tab." },
    build: ranks,
  },
  {
    id: "backgrounds",
    category: "art",
    name: { ru: "Фоны меню", en: "Menu backgrounds" },
    about: { ru: "Классический, тёмный, деревянный и аметистовый фон на 3 и 6 рядов.", en: "Classic, dark, wood and amethyst backgrounds for 3 and 6 rows." },
    build: backgrounds,
  },
  {
    id: "icons",
    category: "art",
    name: { ru: "Иконки интерфейса", en: "Interface icons" },
    about: { ru: "Сердце, монета, звезда и самоцвет для HUD и меню.", en: "A heart, a coin, a star and a gem for HUDs and menus." },
    build: icons,
  },
];
