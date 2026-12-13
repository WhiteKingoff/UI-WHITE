//! DeluxeMenus: `gui_menus/<name>.yml` files into neutral menus.
//!
//! The reverse of `nx_export::deluxemenus`, plus what hand-written menus use
//! often. Whatever the neutral model cannot hold is left out with a warning,
//! never dropped silently. Keys follow
//! <https://wiki.helpch.at/helpchat-plugins/deluxemenus/options-and-configurations>.

use nx_ir::{Action, ActionKind, Compare, Condition, ConditionKind, Gate, Item, Menu, Warning, COLUMNS};
use yaml_rust2::{Yaml, YamlLoader};

/// Prefix of the player meta keys our own exporter uses for cooldowns.
const COOLDOWN_META: &str = "uiwhite_cd_";

const MENU_KEYS: &[&str] = &[
    "menu_title",
    "open_command",
    "register_command",
    "size",
    "inventory_type",
    "open_commands",
    "close_commands",
    "open_requirement",
    "update_interval",
    "items",
];

/// Item keys that change nothing the editor shows, or that are read elsewhere.
const ITEM_KEYS: &[&str] = &[
    "material",
    "slot",
    "slots",
    "amount",
    "priority",
    "update",
    "model_data",
    "model_data_component",
    "display_name",
    "lore",
    "enchantments",
    "enchantment_glint_override",
    "item_flags",
    "hide_attributes",
    "hide_effects",
    "hide_enchantments",
    "hide_unbreakable",
    "hide_potion_effects",
    "hide_tooltip",
    "unbreakable",
    "view_requirement",
    "click_commands",
    "click_requirement",
];

/// Click kinds as the neutral model names them, with DeluxeMenus' key stem.
const CLICKS: [(&str, &str); 5] =
    [("left", "left_click"), ("right", "right_click"), ("shiftLeft", "shift_left_click"), ("shiftRight", "shift_right_click"), ("middle", "middle_click")];

/// One menu file read back. `taken` are menu ids already in the project.
pub struct Imported {
    pub menu: Menu,
    pub warnings: Vec<Warning>,
}

/// Reads one menu file. `name` is the file name; the menu id comes from it.
pub fn import(name: &str, text: &str, taken: &[String]) -> Result<Imported, String> {
    let docs = YamlLoader::load_from_str(text).map_err(|e| e.to_string())?;
    let doc = docs.into_iter().next().unwrap_or(Yaml::Null);
    if doc.as_hash().is_none() || (doc["items"].is_badvalue() && doc["menu_title"].is_badvalue()) {
        return Err("not a DeluxeMenus menu: no menu_title and no items".into());
    }
    let mut menu = Menu { id: unique_id(name, taken), ..Menu::default() };
    let mut out = Out { menu: menu.id.clone(), warnings: Vec::new() };

    let title = text_of(&doc["menu_title"]).unwrap_or_default();
    let (plain, art) = strip_title_art(&title);
    if art {
        out.warn("importTitleArt", None, title.clone());
    }
    menu.title = plain;

    let commands = strings(&doc["open_command"]);
    if let Some(first) = commands.first() {
        menu.command = first.trim().trim_start_matches('/').to_string();
    }
    if commands.len() > 1 {
        out.warn("importExtraCommands", None, commands[1..].join(", "));
    }

    if let Some(kind) = text_of(&doc["inventory_type"]).filter(|k| !k.eq_ignore_ascii_case("chest")) {
        out.warn("importInventoryType", None, kind);
    }
    if !doc["open_requirement"].is_badvalue() {
        out.warn("importOpenRequirement", None, String::new());
    }
    menu.on_open = actions(&doc["open_commands"], &mut out, None);
    menu.on_close = actions(&doc["close_commands"], &mut out, None);

    let mut unknown: Vec<String> = keys(&doc).filter(|k| !MENU_KEYS.contains(&k.as_str())).collect();
    if let Some(items) = doc["items"].as_hash() {
        for (key, node) in items {
            let item = item(scalar(key).unwrap_or_default(), node, &mut out, &mut unknown);
            menu.items.push(item);
        }
    }
    unknown.sort();
    unknown.dedup();
    if !unknown.is_empty() {
        out.warn("importFields", None, unknown.join(", "));
    }

    // Menus without a size are as big as their last slot needs.
    let last = menu.items.iter().flat_map(|i| i.slots.iter().copied()).max().unwrap_or(0);
    menu.rows = match number(&doc["size"]) {
        Some(size) => {
            if size % i64::from(COLUMNS) != 0 || !(9..=54).contains(&size) {
                out.warn("importSize", None, size.to_string());
            }
            ((size + 8) / 9).clamp(1, 6) as u8
        }
        None => (last / u16::from(COLUMNS) + 1).min(6) as u8,
    };
    Ok(Imported { menu, warnings: out.warnings })
}

pub(crate) struct Out {
    pub(crate) menu: String,
    pub(crate) warnings: Vec<Warning>,
}

impl Out {
    pub(crate) fn warn(&mut self, code: &'static str, item: Option<&str>, detail: String) {
        self.warnings.push(Warning { code, menu: self.menu.clone(), item: item.map(str::to_string), detail });
    }
}

/// The file name as a menu id (`[a-z0-9_-]`), not clashing with `taken`.
pub(crate) fn unique_id(name: &str, taken: &[String]) -> String {
    let stem = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let stem = stem.strip_suffix(".yml").or_else(|| stem.strip_suffix(".yaml")).unwrap_or(stem);
    let mut id: String = stem
        .chars()
        .map(|c| c.to_ascii_lowercase())
        .map(|c| if c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' { c } else { '_' })
        .take(44)
        .collect();
    id = id.trim_matches('_').to_string();
    if id.is_empty() {
        id = "menu".into();
    }
    if !taken.contains(&id) {
        return id;
    }
    (2..).map(|n| format!("{id}_{n}")).find(|c| !taken.contains(c)).unwrap()
}

pub(crate) fn scalar(node: &Yaml) -> Option<String> {
    match node {
        Yaml::String(s) | Yaml::Real(s) => Some(s.clone()),
        Yaml::Integer(n) => Some(n.to_string()),
        Yaml::Boolean(b) => Some(b.to_string()),
        _ => None,
    }
}

/// A scalar, or the lines of a list joined (some menus split long titles).
pub(crate) fn text_of(node: &Yaml) -> Option<String> {
    scalar(node).or_else(|| node.as_vec().map(|v| v.iter().filter_map(scalar).collect::<Vec<_>>().join("")))
}

/// A list of scalars, or a single scalar as a list of one.
pub(crate) fn strings(node: &Yaml) -> Vec<String> {
    match node {
        Yaml::Array(v) => v.iter().filter_map(scalar).collect(),
        other => scalar(other).into_iter().collect(),
    }
}

pub(crate) fn number(node: &Yaml) -> Option<i64> {
    match node {
        Yaml::Integer(n) => Some(*n),
        Yaml::Real(s) | Yaml::String(s) => s.trim().parse::<f64>().ok().map(|f| f as i64),
        _ => None,
    }
}

fn flag(node: &Yaml) -> bool {
    match node {
        Yaml::Boolean(b) => *b,
        Yaml::String(s) => s.eq_ignore_ascii_case("true"),
        _ => false,
    }
}

fn keys(node: &Yaml) -> impl Iterator<Item = String> + '_ {
    node.as_hash().into_iter().flat_map(|h| h.keys().filter_map(scalar))
}

/// Removes what only a resource pack can show: shifts, images and private-use
/// characters. Returns the rest (empty when only colour codes remain) and
/// whether anything was removed.
fn strip_title_art(title: &str) -> (String, bool) {
    const TAGS: [(&str, char); 7] = [("<shift:", '>'), ("<image:", '>'), ("<glyph:", '>'), ("%img_", '%'), ("%oraxen_", '%'), ("%nexo_", '%'), (":offset_", ':')];
    let mut out = String::with_capacity(title.len());
    let mut rest = title;
    let mut art = false;
    'scan: while let Some(c) = rest.chars().next() {
        for (open, close) in TAGS {
            if rest.starts_with(open) {
                if let Some(end) = rest[open.len()..].find(close) {
                    rest = &rest[open.len() + end + 1..];
                    art = true;
                    continue 'scan;
                }
            }
        }
        let private = matches!(c as u32, 0xE000..=0xF8FF | 0xF0000..=0x10FFFF);
        art |= private;
        if !private {
            out.push(c);
        }
        rest = &rest[c.len_utf8()..];
    }
    if art && only_colour_codes(&out) {
        out.clear();
    }
    (out, art)
}

/// True when the text shows nothing: only spaces and `&x`, `§x`, `&#RRGGBB` codes.
pub(crate) fn only_colour_codes(text: &str) -> bool {
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '&' | '§' => {
                if chars.peek() == Some(&'#') {
                    chars.next();
                    for _ in 0..6 {
                        chars.next();
                    }
                } else {
                    chars.next();
                }
            }
            c if c.is_whitespace() => {}
            _ => return false,
        }
    }
    true
}

/// `PAPER` → `minecraft:paper`; heads keep their source in `Item::head`.
pub(crate) fn material(raw: &str, item: &mut Item, out: &mut Out) {
    let raw = raw.trim();
    let lower = raw.to_ascii_lowercase();
    for prefix in ["head-", "basehead-", "texture-"] {
        if lower.starts_with(prefix) {
            item.material = "minecraft:player_head".into();
            item.head = raw[prefix.len()..].to_string();
            return;
        }
    }
    let path = lower.strip_prefix("minecraft:").unwrap_or(&lower);
    let plain = !path.is_empty() && path.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
    if plain {
        item.material = format!("minecraft:{path}");
    } else if is_plugin_item(&lower) {
        // A custom item of a pack plugin (often an invisible one over a drawn button):
        // kept as written, so the export gives the plugin the same id back.
        item.material = lower;
    } else {
        // hdb-, itemsadder-, nexo-, placeholder-, main_hand and the like resolve on the server only.
        out.warn("importMaterial", Some(&item.id), raw.to_string());
        item.material = "minecraft:barrier".into();
    }
}

/// `nexo-id`, `nexo:id`, `oraxen-id`, `itemsadder-ns:id`, `craftengine-ns:id`.
pub fn is_plugin_item(material: &str) -> bool {
    let m = material.trim().to_ascii_lowercase();
    ["nexo", "oraxen", "itemsadder", "craftengine"].iter().any(|p| {
        m.strip_prefix(p)
            .and_then(|rest| rest.strip_prefix('-').or_else(|| rest.strip_prefix(':')))
            .is_some_and(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_-:./".contains(&b)))
    })
}

/// `slot: 4`, `slots: [0, 8]` and ranges such as `'0-8'`.
pub(crate) fn slots(node: &Yaml) -> Vec<u16> {
    let mut out = Vec::new();
    let mut add = |s: &str| {
        let s = s.trim();
        match s.split_once('-') {
            Some((a, b)) => {
                if let (Ok(a), Ok(b)) = (a.trim().parse::<u16>(), b.trim().parse::<u16>()) {
                    out.extend(a.min(b)..=a.max(b));
                }
            }
            None => out.extend(s.parse::<u16>().ok()),
        }
    };
    match node {
        Yaml::Array(v) => v.iter().filter_map(scalar).for_each(|s| s.split(',').for_each(&mut add)),
        other => scalar(other).iter().for_each(|s| s.split(',').for_each(&mut add)),
    }
    out.dedup();
    out
}

fn item(id: String, node: &Yaml, out: &mut Out, unknown: &mut Vec<String>) -> Item {
    let mut item = Item { id, ..Item::default() };
    let id = item.id.clone();
    material(&text_of(&node["material"]).unwrap_or_else(|| "stone".into()), &mut item, out);

    let mut all = slots(&node["slots"]);
    for s in slots(&node["slot"]) {
        if !all.contains(&s) {
            all.push(s);
        }
    }
    item.slots = all;
    item.amount = number(&node["amount"]).unwrap_or(1).clamp(1, 64) as u8;
    item.priority = number(&node["priority"]).unwrap_or(0).clamp(0, i64::from(u32::MAX)) as u32;
    item.update = flag(&node["update"]);
    item.model_data = number(&node["model_data"])
        .or_else(|| node["model_data_component"]["floats"].as_vec().and_then(|v| v.first()).and_then(number))
        .and_then(|n| u32::try_from(n).ok());
    item.name = text_of(&node["display_name"]).unwrap_or_default();
    item.lore = strings(&node["lore"]).iter().flat_map(|l| l.split('\n').map(str::to_string).collect::<Vec<_>>()).collect();

    let enchanted = !strings(&node["enchantments"]).is_empty();
    item.glow = enchanted || flag(&node["enchantment_glint_override"]);
    let hidden = flag(&node["hide_enchantments"]) || strings(&node["item_flags"]).iter().any(|f| f.eq_ignore_ascii_case("hide_enchants"));
    if enchanted && !hidden {
        out.warn("importEnchantments", Some(&id), strings(&node["enchantments"]).join(", "));
    }

    if !node["view_requirement"].is_badvalue() {
        let (conditions, deny, _) = requirement(&node["view_requirement"], out, &id);
        item.view = conditions;
        if !deny.is_empty() {
            out.warn("importViewDeny", Some(&id), String::new());
        }
    }

    // `click_commands` answer every click that has nothing of its own.
    let any = (!node["click_commands"].is_badvalue()).then(|| clicks(node, "click", out, &id));
    for (click, stem) in CLICKS {
        let (actions, gate) = if !node[format!("{stem}_commands").as_str()].is_badvalue() {
            clicks(node, stem, out, &id)
        } else {
            match (&any, click) {
                (Some(both), "left" | "right" | "shiftLeft" | "shiftRight") => both.clone(),
                _ => continue,
            }
        };
        match click {
            "left" => (item.actions.left, item.gates.left) = (actions, gate),
            "right" => (item.actions.right, item.gates.right) = (actions, gate),
            "shiftLeft" => (item.actions.shift_left, item.gates.shift_left) = (actions, gate),
            "shiftRight" => (item.actions.shift_right, item.gates.shift_right) = (actions, gate),
            _ => (item.actions.middle, item.gates.middle) = (actions, gate),
        }
    }

    let known = |k: &str| ITEM_KEYS.contains(&k) || CLICKS.iter().any(|(_, s)| k == format!("{s}_commands") || k == format!("{s}_requirement"));
    unknown.extend(keys(node).filter(|k| !known(k)));
    item
}

/// One click's commands and requirement. Our own exporter's cooldown (a player
/// meta flag set by the click and reset later) comes back as a cooldown.
fn clicks(node: &Yaml, stem: &str, out: &mut Out, item: &str) -> (Vec<Action>, Gate) {
    let mut cooldown = 0;
    let actions = actions(&node[format!("{stem}_commands").as_str()], out, Some((item, &mut cooldown)));
    let mut gate = Gate { cooldown, ..Gate::default() };
    let requirement_node = &node[format!("{stem}_requirement").as_str()];
    if !requirement_node.is_badvalue() {
        let (conditions, deny, _) = requirement(requirement_node, out, item);
        gate.conditions = conditions;
        gate.deny = deny;
    }
    (actions, gate)
}

/// `cooldown` is given for click commands: it receives our exporter's cooldown, in seconds.
fn actions(node: &Yaml, out: &mut Out, mut cooldown: Option<(&str, &mut u32)>) -> Vec<Action> {
    let item = cooldown.as_ref().map(|(i, _)| i.to_string());
    let mut list = Vec::new();
    for line in strings(node) {
        if let Some((_, seconds)) = cooldown.as_mut() {
            if let Some(s) = our_cooldown(&line) {
                if s > 0 {
                    **seconds = s;
                }
                continue;
            }
        }
        if let Some(a) = action(&line, out, item.as_deref()) {
            list.push(a);
        }
    }
    list
}

/// `[meta] set uiwhite_cd_… INTEGER 1` → Some(0); `… INTEGER 0 <delay=N>` → Some(N / 20).
fn our_cooldown(line: &str) -> Option<u32> {
    let rest = line.trim().strip_prefix("[meta]")?.trim().strip_prefix("set ")?.trim();
    if !rest.starts_with(COOLDOWN_META) {
        return None;
    }
    let delay = rest.split("<delay=").nth(1).and_then(|d| d.trim_end_matches('>').trim().parse::<u32>().ok());
    Some(delay.map_or(0, |ticks| ticks / 20))
}

fn action(line: &str, out: &mut Out, item: Option<&str>) -> Option<Action> {
    let original = line.trim();
    let mut text = original.to_string();
    // `<delay=20>` and `<chance=50>` change when or whether the action runs; the editor has neither.
    let mut modifier = false;
    for tag in ["<delay=", "<chance="] {
        while let Some(start) = text.find(tag) {
            let end = text[start..].find('>').map_or(text.len(), |e| start + e + 1);
            text.replace_range(start..end, "");
            modifier = true;
        }
    }
    let text = text.trim();
    let (tag, value) = match text.strip_prefix('[').and_then(|t| t.split_once(']')) {
        Some((tag, value)) => (tag.trim().to_ascii_lowercase(), value.trim().to_string()),
        // DeluxeMenus runs untagged lines as player commands.
        None => ("player".into(), text.to_string()),
    };
    let kind = match tag.as_str() {
        "player" | "commandevent" => ActionKind::Player,
        "console" => ActionKind::Console,
        "message" => ActionKind::Message,
        "openguimenu" | "openmenu" => ActionKind::OpenMenu,
        "close" => ActionKind::Close,
        "refresh" => ActionKind::Refresh,
        "sound" => ActionKind::Sound,
        _ => {
            out.warn("importAction", item, original.to_string());
            return None;
        }
    };
    if modifier {
        out.warn("importActionModifier", item, original.to_string());
    }
    let value = match kind {
        ActionKind::Close | ActionKind::Refresh => String::new(),
        // A sound may carry volume and pitch after its name; only the name is kept.
        ActionKind::Sound => value.split_whitespace().next().unwrap_or_default().to_string(),
        ActionKind::Player | ActionKind::Console => value.trim_start_matches('/').to_string(),
        _ => value,
    };
    Some(Action { kind, value })
}

/// Conditions, deny actions and whether our exporter's cooldown check was among them.
fn requirement(node: &Yaml, out: &mut Out, item: &str) -> (Vec<Condition>, Vec<Action>, bool) {
    let mut conditions = Vec::new();
    let mut deny = actions(&node["deny_commands"], out, None);
    let mut ours = false;
    if !node["minimum_requirements"].is_badvalue() {
        out.warn("importMinimumRequirements", Some(item), text_of(&node["minimum_requirements"]).unwrap_or_default());
    }
    let Some(requirements) = node["requirements"].as_hash() else { return (conditions, deny, ours) };
    for (name, r) in requirements {
        let name = scalar(name).unwrap_or_default();
        let kind = text_of(&r["type"]).unwrap_or_default();
        let negate = kind.trim_start().starts_with('!');
        let base = kind.trim().trim_start_matches('!').trim().to_ascii_lowercase();
        let text = |key: &str| text_of(&r[key]).unwrap_or_default();
        let placeholder = |compare: Compare, negate: bool| Condition { kind: ConditionKind::Placeholder, value: text("input"), compare, other: text("output"), negate };
        let condition = match base.as_str() {
            "has permission" => Some(Condition { kind: ConditionKind::Permission, value: text("permission"), negate, ..Condition::default() }),
            "has money" => {
                let value = if r["placeholder"].is_badvalue() { text("amount") } else { text("placeholder") };
                Some(Condition { kind: ConditionKind::Money, value, negate, ..Condition::default() })
            }
            "has exp" if flag(&r["level"]) => Some(Condition { kind: ConditionKind::Levels, value: text("amount"), negate, ..Condition::default() }),
            "string equals" | "string equals ignorecase" => Some(placeholder(Compare::Is, negate)),
            "string contains" => Some(placeholder(Compare::Contains, negate)),
            "==" => Some(placeholder(Compare::Is, false)),
            "!=" => Some(placeholder(Compare::Is, true)),
            ">=" => Some(placeholder(Compare::AtLeast, false)),
            "<=" => Some(placeholder(Compare::AtMost, false)),
            ">" => Some(placeholder(Compare::More, false)),
            "<" => Some(placeholder(Compare::Less, false)),
            "has meta" if negate && text("key").starts_with(COOLDOWN_META) => {
                ours = true;
                None
            }
            _ => {
                out.warn("importRequirement", Some(item), format!("{name}: {kind}"));
                None
            }
        };
        if condition.is_none() {
            continue;
        }
        conditions.extend(condition);
        if flag(&r["optional"]) || !r["success_commands"].is_badvalue() {
            out.warn("importRequirementExtras", Some(item), name.clone());
        }
        // Each requirement may say its own "no"; the editor has one per click.
        for a in actions(&r["deny_commands"], out, None) {
            if !deny.contains(&a) {
                deny.push(a);
            }
        }
    }
    (conditions, deny, ours)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn codes(w: &[Warning]) -> Vec<(&str, &str)> {
        w.iter().map(|w| (w.code, w.detail.as_str())).collect()
    }

    #[test]
    fn hand_written_shop() {
        let text = "\
menu_title: '&f<shift:-22><image:ui:gui_54><shift:-155>&f<image:ui:title:1>'
open_command:
  - shop
  - magazin
size: 54
update_interval: 20
items:
  balance:
    material: PAPER
    model_data: 920024
    slot: 4
    display_name: '&b&lBalance: %points%'
    lore:
      - '&7Earned by playing'
    hide_attributes: true
  egg:
    material: PAPER
    slots: ['10-12', 14]
    amount: 3
    left_click_requirement:
      requirements:
        money:
          type: '>='
          input: '%points%'
          output: '500'
          deny_commands:
            - '[message] &cNot enough'
            - '[sound] ENTITY_VILLAGER_NO 1 0.5'
    left_click_commands:
      - '[console] points take %player_name% 500'
      - '[sound] ENTITY_PLAYER_LEVELUP'
      - '[refresh]'
  owner:
    material: basehead-eyJ0ZXh0dXJlcyI6e30=
    slot: 49
    rgb: 255,0,0
    click_commands:
      - '[close]'
      - '[broadcast] hi'
      - '[openguimenu] profile <delay=20>'
";
        let got = import("gui_menus/Shop Menu.yml", text, &["shop_menu".into()]).unwrap();
        let m = got.menu;
        assert_eq!((m.id.as_str(), m.title.as_str(), m.command.as_str(), m.rows), ("shop_menu_2", "", "shop", 6));
        let balance = &m.items[0];
        assert_eq!((balance.material.as_str(), balance.model_data, balance.slots.as_slice()), ("minecraft:paper", Some(920024), &[4][..]));
        assert_eq!(balance.lore, ["&7Earned by playing"]);

        let egg = &m.items[1];
        assert_eq!((egg.slots.as_slice(), egg.amount), (&[10, 11, 12, 14][..], 3));
        let gate = &egg.gates.left;
        assert_eq!(gate.conditions, [Condition { kind: ConditionKind::Placeholder, value: "%points%".into(), compare: Compare::AtLeast, other: "500".into(), negate: false }]);
        assert_eq!(gate.deny.iter().map(|a| (a.kind, a.value.as_str())).collect::<Vec<_>>(), [(ActionKind::Message, "&cNot enough"), (ActionKind::Sound, "ENTITY_VILLAGER_NO")]);
        assert_eq!(egg.actions.left.iter().map(|a| a.kind).collect::<Vec<_>>(), [ActionKind::Console, ActionKind::Sound, ActionKind::Refresh]);
        assert_eq!(egg.actions.left[0].value, "points take %player_name% 500");

        let owner = &m.items[2];
        assert_eq!((owner.material.as_str(), owner.head.as_str()), ("minecraft:player_head", "eyJ0ZXh0dXJlcyI6e30="));
        // click_commands answer all four clicks; the dropped broadcast is reported once per click.
        assert_eq!(owner.actions.right.iter().map(|a| a.kind).collect::<Vec<_>>(), [ActionKind::Close, ActionKind::OpenMenu]);
        assert!(owner.actions.middle.is_empty());

        assert_eq!(
            codes(&got.warnings),
            [
                ("importTitleArt", "&f<shift:-22><image:ui:gui_54><shift:-155>&f<image:ui:title:1>"),
                ("importExtraCommands", "magazin"),
                ("importAction", "[broadcast] hi"),
                ("importActionModifier", "[openguimenu] profile <delay=20>"),
                ("importFields", "rgb"),
            ]
        );
    }

    #[test]
    fn our_own_export_comes_back() {
        // A cut of what nx_export::deluxemenus writes, cooldown included.
        let text = "\
# Generated by UI White.
menu_title: '&8Daily''s gifts'
open_command:
  - 'daily'
register_command: true
size: 27
open_commands:
  - '[message] hi'
items:
  'gift':
    material: CHEST_MINECART
    amount: 3
    slot: 13
    priority: 1
    model_data_component:
      floats:
        - 1001
    display_name: '&#FFAA00Gift'
    enchantments:
      - LURE;1
    item_flags:
      - HIDE_ENCHANTS
    view_requirement:
      requirements:
        c1:
          type: '!has permission'
          permission: 'daily.done'
    right_click_commands:
      - '[meta] set uiwhite_cd_daily_gift_right INTEGER 1'
      - '[console] give %player_name% diamond'
      - '[meta] set uiwhite_cd_daily_gift_right INTEGER 0 <delay=1800>'
    right_click_requirement:
      requirements:
        cooldown:
          type: '!has meta'
          key: 'uiwhite_cd_daily_gift_right'
          meta_type: 'INTEGER'
          value: 1
        c1:
          type: 'has money'
          amount: 100
        c2:
          type: 'has exp'
          amount: 3
          level: true
      deny_commands:
        - '[message] &cWait'
";
        let got = import("daily.yml", text, &[]).unwrap();
        assert!(got.warnings.is_empty(), "{:?}", got.warnings);
        let m = got.menu;
        assert_eq!((m.id.as_str(), m.title.as_str(), m.command.as_str(), m.rows), ("daily", "&8Daily's gifts", "daily", 3));
        assert_eq!(m.on_open, [Action { kind: ActionKind::Message, value: "hi".into() }]);
        let gift = &m.items[0];
        assert_eq!((gift.material.as_str(), gift.amount, gift.model_data, gift.glow, gift.priority), ("minecraft:chest_minecart", 3, Some(1001), true, 1));
        assert_eq!(gift.view, [Condition { kind: ConditionKind::Permission, value: "daily.done".into(), negate: true, ..Condition::default() }]);
        let gate = &gift.gates.right;
        assert_eq!(gate.cooldown, 90);
        assert_eq!(gate.conditions.iter().map(|c| (c.kind, c.value.as_str())).collect::<Vec<_>>(), [(ConditionKind::Money, "100"), (ConditionKind::Levels, "3")]);
        assert_eq!(gate.deny, [Action { kind: ActionKind::Message, value: "&cWait".into() }]);
        assert_eq!(gift.actions.right, [Action { kind: ActionKind::Console, value: "give %player_name% diamond".into() }]);
    }

    #[test]
    fn unsupported_parts_are_reported() {
        let text = "\
inventory_type: HOPPER
open_requirement:
  requirements: {}
items:
  a:
    material: hdb-1234
    slot: 2
    enchantments: [SHARPNESS;5]
    view_requirement:
      minimum_requirements: 1
      requirements:
        item:
          type: has item
          material: DIAMOND
        xp:
          type: has exp
          amount: 30
";
        let got = import("x.yml", text, &[]).unwrap();
        assert_eq!(got.menu.rows, 1);
        assert_eq!(got.menu.items[0].material, "minecraft:barrier");
        assert!(got.menu.items[0].view.is_empty());
        assert_eq!(
            got.warnings.iter().map(|w| w.code).collect::<Vec<_>>(),
            ["importInventoryType", "importOpenRequirement", "importMaterial", "importEnchantments", "importMinimumRequirements", "importRequirement", "importRequirement"]
        );
        assert!(import("x.yml", "just: text", &[]).is_err());
        assert!(import("x.yml", "items: [", &[]).is_err());
    }

    #[test]
    fn titles_and_ids() {
        assert_eq!(strip_title_art("&8Shop"), ("&8Shop".into(), false));
        assert_eq!(strip_title_art("&f\u{E001}&8 Shop"), ("&f&8 Shop".into(), true));
        assert_eq!(strip_title_art("%img_bg%&#AABBCC"), (String::new(), true));
        assert_eq!(unique_id("C:\\menus\\Ранги.yaml", &[]), "menu");
        assert_eq!(unique_id("wardrobe_head_0.yml", &["wardrobe_head_0".into(), "wardrobe_head_0_2".into()]), "wardrobe_head_0_3");
    }
}
