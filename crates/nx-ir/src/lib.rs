//! Plugin-neutral model of a menu.
//!
//! The editor stores menus in this shape (`menus/<id>.json`) and every exporter
//! reads it. Text fields use legacy colour codes (`&a`, `&l`, `&#RRGGBB`).

use serde::{Deserialize, Serialize};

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
    pub items: Vec<Item>,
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
            items: Vec::new(),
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

fn is_valid_material(m: &str) -> bool {
    let path = m.strip_prefix("minecraft:").unwrap_or(m);
    !path.is_empty() && path.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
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

    let mut owner: Vec<Option<&str>> = vec![None; usize::from(menu.size())];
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
            match owner.get_mut(usize::from(slot)) {
                None => warn("slotOutOfRange", Some(item), slot.to_string()),
                Some(Some(other)) if *other != item.id => warn("slotTaken", Some(item), slot.to_string()),
                Some(cell) => *cell = Some(&item.id),
            }
        }
        for (click, actions) in item.actions.each() {
            for action in actions {
                if action.kind.needs_value() && action.value.trim().is_empty() {
                    warn("emptyAction", Some(item), click.to_string());
                }
            }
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
