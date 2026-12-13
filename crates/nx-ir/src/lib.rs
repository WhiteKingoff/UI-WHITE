//! Plugin-neutral model of a menu.
//!
//! The editor stores menus in this shape (`menus/<id>.json`) and every exporter
//! reads it. Text fields use legacy colour codes (`&a`, `&l`, `&#RRGGBB`).

use serde::{Deserialize, Serialize};

pub mod dialog;
pub mod holo;
pub mod hud;

pub const SCHEMA_VERSION: u32 = 1;
pub const COLUMNS: u8 = 9;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Menu {
    pub schema_version: u32,
    /// File-safe identifier; also the name other menus open this one by.
    pub id: String,
    pub title: String,
    /// Chat command that opens the menu, without the slash. Empty = none.
    pub command: String,
    /// Chest rows, 1 to 6.
    pub rows: u8,
    /// Name of a texture sprite drawn behind the slots, if any.
    pub background: Option<String>,
    /// Where the background's top-left corner sits, relative to the window's:
    /// negative values let a frame or a banner reach past the window.
    pub background_x: i16,
    pub background_y: i16,
    pub items: Vec<Item>,
    /// Run when the menu opens and when it closes.
    pub on_open: Vec<Action>,
    pub on_close: Vec<Action>,
}

impl Default for Menu {
    fn default() -> Self {
        Self {
            schema_version: SCHEMA_VERSION,
            id: String::new(),
            title: String::new(),
            command: String::new(),
            rows: 3,
            background: None,
            background_x: 0,
            background_y: 0,
            items: Vec::new(),
            on_open: Vec::new(),
            on_close: Vec::new(),
        }
    }
}

impl Menu {
    pub fn size(&self) -> u16 {
        u16::from(self.rows) * u16::from(COLUMNS)
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Item {
    pub id: String,
    /// Every slot this item is shown in (0 = top-left).
    pub slots: Vec<u16>,
    /// Namespaced id such as `minecraft:diamond_sword`.
    pub material: String,
    pub amount: u8,
    pub name: String,
    pub lore: Vec<String>,
    pub model_data: Option<u32>,
    /// Enchantment glint without visible enchantments.
    pub glow: bool,
    /// For player heads: a player name, a base64 texture value or a texture hash.
    pub head: String,
    pub actions: Actions,
    /// Among items sharing a slot the lowest number is tried first.
    pub priority: u32,
    /// The item is shown only while all of these hold.
    pub view: Vec<Condition>,
    /// What each kind of click requires before its actions run.
    pub gates: Gates,
    /// Keep placeholders in the name and lore fresh while the menu is open.
    pub update: bool,
}

impl Default for Item {
    fn default() -> Self {
        Self {
            id: String::new(),
            slots: Vec::new(),
            material: "minecraft:stone".into(),
            amount: 1,
            name: String::new(),
            lore: Vec::new(),
            model_data: None,
            glow: false,
            head: String::new(),
            actions: Actions::default(),
            priority: 0,
            view: Vec::new(),
            gates: Gates::default(),
            update: false,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Actions {
    pub left: Vec<Action>,
    pub right: Vec<Action>,
    pub shift_left: Vec<Action>,
    pub shift_right: Vec<Action>,
    pub middle: Vec<Action>,
}

impl Actions {
    /// Click kinds in a fixed order, with their neutral names.
    pub fn each(&self) -> [(&'static str, &[Action]); 5] {
        [
            ("left", &self.left),
            ("right", &self.right),
            ("shiftLeft", &self.shift_left),
            ("shiftRight", &self.shift_right),
            ("middle", &self.middle),
        ]
    }
}

/// The conditions of one kind of click.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Gate {
    /// The click's actions run only while all of these hold.
    pub conditions: Vec<Condition>,
    /// Run instead of the actions when a condition fails.
    pub deny: Vec<Action>,
    /// Seconds a player must wait before the click works again; 0 = no cooldown.
    pub cooldown: u32,
}

impl Gate {
    /// The click is checked before it runs: by conditions, a cooldown or both.
    pub fn is_guarded(&self) -> bool {
        !self.conditions.is_empty() || self.cooldown > 0
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Gates {
    pub left: Gate,
    pub right: Gate,
    pub shift_left: Gate,
    pub shift_right: Gate,
    pub middle: Gate,
}

impl Gates {
    /// The gate of a click kind named as in [`Actions::each`].
    pub fn of(&self, click: &str) -> &Gate {
        match click {
            "left" => &self.left,
            "right" => &self.right,
            "shiftLeft" => &self.shift_left,
            "shiftRight" => &self.shift_right,
            _ => &self.middle,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct Action {
    #[serde(rename = "type")]
    pub kind: ActionKind,
    pub value: String,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum ActionKind {
    /// Run a command as the player.
    #[default]
    Player,
    /// Run a command from the console.
    Console,
    Message,
    OpenMenu,
    Close,
    Sound,
    Refresh,
}

impl ActionKind {
    /// Whether the action is meaningless without a value.
    pub fn needs_value(self) -> bool {
        !matches!(self, Self::Close | Self::Refresh)
    }
}

/// Something that must hold for an item to show or react.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Condition {
    #[serde(rename = "type")]
    pub kind: ConditionKind,
    /// The permission, the amount, or the placeholder being looked at.
    pub value: String,
    /// Placeholder conditions only: how `value` is compared with `other`.
    pub compare: Compare,
    pub other: String,
    /// Turns the condition around: "does not have", "is not".
    pub negate: bool,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum ConditionKind {
    #[default]
    Permission,
    Money,
    /// Experience levels.
    Levels,
    Placeholder,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Compare {
    /// Same text.
    #[default]
    Is,
    Contains,
    AtLeast,
    AtMost,
    More,
    Less,
}

/// A problem found in a menu. `code` is stable and maps to a UI message.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Warning {
    pub code: &'static str,
    pub menu: String,
    pub item: Option<String>,
    pub detail: String,
}

/// `[a-z0-9_-]+`, the only names safe as file names and plugin keys everywhere.
pub fn is_valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 48
        && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

/// A vanilla id, or a pack plugin's item (`nexo-id`, `oraxen:id`, `itemsadder-ns:id`, `craftengine-ns:id`).
pub fn is_valid_material(m: &str) -> bool {
    let id = |s: &str, extra: &[u8]| !s.is_empty() && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || extra.contains(&b));
    if let Some(custom) = ["nexo", "oraxen", "itemsadder", "craftengine"].iter().find_map(|p| m.strip_prefix(p).and_then(|r| r.strip_prefix('-').or_else(|| r.strip_prefix(':')))) {
        return id(custom, b"-:./");
    }
    id(m.strip_prefix("minecraft:").unwrap_or(m), b"")
}

/// Checks that hold for every target plugin.
pub fn validate(menu: &Menu) -> Vec<Warning> {
    let mut out = Vec::new();
    let mut warn = |code, item: Option<&Item>, detail: String| {
        out.push(Warning { code, menu: menu.id.clone(), item: item.map(|i| i.id.clone()), detail })
    };

    if !is_valid_id(&menu.id) {
        warn("badMenuId", None, menu.id.clone());
    }
    if !(1..=6).contains(&menu.rows) {
        warn("badRows", None, menu.rows.to_string());
    }
    if menu.command.contains(char::is_whitespace) || menu.command.starts_with('/') {
        warn("badCommand", None, menu.command.clone());
    }
    for (when, actions) in [("open", &menu.on_open), ("close", &menu.on_close)] {
        if actions.iter().any(|a| a.kind.needs_value() && a.value.trim().is_empty()) {
            warn("emptyAction", None, when.to_string());
        }
    }

    let mut cells: Vec<Vec<&Item>> = vec![Vec::new(); usize::from(menu.size())];
    for item in &menu.items {
        if !is_valid_material(&item.material) {
            warn("badMaterial", Some(item), item.material.clone());
        }
        if !(1..=64).contains(&item.amount) {
            warn("badAmount", Some(item), item.amount.to_string());
        }
        if item.slots.is_empty() {
            warn("noSlot", Some(item), String::new());
        }
        for &slot in &item.slots {
            match cells.get_mut(usize::from(slot)) {
                None => warn("slotOutOfRange", Some(item), slot.to_string()),
                Some(cell) => {
                    // Items may share a slot as states of it, told apart by priority.
                    if cell.iter().any(|o| o.id != item.id && o.priority == item.priority) {
                        warn("slotTaken", Some(item), slot.to_string());
                    }
                    cell.push(item);
                }
            }
        }
        for (click, actions) in item.actions.each() {
            for action in actions {
                if action.kind.needs_value() && action.value.trim().is_empty() {
                    warn("emptyAction", Some(item), click.to_string());
                }
            }
        }
        let gates = item.actions.each().map(|(click, actions)| (item.gates.of(click), actions));
        if gates.iter().any(|(g, _)| g.deny.iter().any(|a| a.kind.needs_value() && a.value.trim().is_empty())) {
            warn("emptyAction", Some(item), "deny".to_string());
        }
        for condition in item.view.iter().chain(gates.iter().flat_map(|(g, _)| &g.conditions)) {
            let value = condition.value.trim();
            let amount = matches!(condition.kind, ConditionKind::Money | ConditionKind::Levels);
            if value.is_empty() {
                warn("emptyCondition", Some(item), String::new());
            } else if amount && !value.contains('%') && value.parse::<f64>().is_err() {
                warn("badCondition", Some(item), value.to_string());
            }
        }
        // Plugins check click conditions only when the click does something.
        if gates.iter().any(|(g, actions)| g.is_guarded() && actions.is_empty()) {
            warn("conditionWithoutActions", Some(item), String::new());
        }
    }
    // An item that is always shown never lets the ones behind it through.
    for item in menu.items.iter().filter(|i| i.view.is_empty()) {
        let behind = |slot: &u16| cells.get(usize::from(*slot)).is_some_and(|c| c.iter().any(|o| o.priority > item.priority));
        if item.slots.iter().any(behind) {
            warn("hidesOthers", Some(item), String::new());
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(id: &str, slots: &[u16]) -> Item {
        Item { id: id.into(), slots: slots.to_vec(), ..Item::default() }
    }

    fn codes(menu: &Menu) -> Vec<&'static str> {
        validate(menu).into_iter().map(|w| w.code).collect()
    }

    #[test]
    fn clean_menu_has_no_warnings() {
        let menu = Menu { id: "shop".into(), command: "shop".into(), items: vec![item("a", &[0, 26])], ..Menu::default() };
        assert!(validate(&menu).is_empty());
    }

    #[test]
    fn reports_slot_problems() {
        let menu = Menu {
            id: "shop".into(),
            rows: 1,
            items: vec![item("a", &[0, 0]), item("b", &[0]), item("c", &[9]), item("d", &[])],
            ..Menu::default()
        };
        assert_eq!(codes(&menu), ["slotTaken", "slotOutOfRange", "noSlot"]);
    }

    #[test]
    fn states_share_a_slot_by_priority() {
        let has = |p: &str| Condition { value: p.into(), ..Condition::default() };
        let mut vip = item("vip", &[4]);
        vip.view = vec![has("shop.vip")];
        let mut plain = item("plain", &[4]);
        plain.priority = 1;
        let mut menu = Menu { id: "shop".into(), items: vec![vip, plain], ..Menu::default() };
        assert!(validate(&menu).is_empty());

        // Without a condition the first state would always win.
        menu.items[0].view.clear();
        assert_eq!(codes(&menu), ["hidesOthers"]);

        menu.items[0].view = vec![has(" "), Condition { kind: ConditionKind::Money, value: "lots".into(), ..Condition::default() }, Condition { kind: ConditionKind::Levels, value: "%lvl%".into(), ..Condition::default() }];
        menu.items[1].gates.right.conditions = vec![has("shop.buy")];
        assert_eq!(codes(&menu), ["emptyCondition", "badCondition", "conditionWithoutActions"]);
    }

    #[test]
    fn reports_field_problems() {
        let mut bad = item("a", &[0]);
        bad.material = "Diamond Sword".into();
        bad.amount = 0;
        bad.actions.left = vec![Action { kind: ActionKind::Console, value: " ".into() }, Action { kind: ActionKind::Close, value: String::new() }];
        let menu = Menu { id: "My Shop".into(), rows: 7, command: "/shop".into(), items: vec![bad], ..Menu::default() };
        // rows = 7 also makes slot 0 valid, so only field problems show up.
        assert_eq!(codes(&menu), ["badMenuId", "badRows", "badCommand", "badMaterial", "badAmount", "emptyAction"]);
    }

    #[test]
    fn json_uses_camel_case_and_fills_defaults() {
        let menu: Menu = serde_json_like(r#"{"id":"m","items":[{"id":"i","slots":[4],"modelData":7,"actions":{"shiftLeft":[{"type":"openMenu","value":"x"}]}}]}"#);
        assert_eq!(menu.rows, 3);
        assert_eq!(menu.items[0].model_data, Some(7));
        assert_eq!(menu.items[0].amount, 1);
        assert_eq!(menu.items[0].actions.shift_left[0].kind, ActionKind::OpenMenu);
    }

    fn serde_json_like(s: &str) -> Menu {
        serde_json::from_str(s).unwrap()
    }
}
