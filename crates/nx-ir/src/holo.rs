//! Holograms: floating lines of text, items and heads placed in the world, with
//! pages and click actions. Stored as `holograms/<id>.json`; exported to
//! DecentHolograms.

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Hologram {
    pub schema_version: u32,
    pub id: String,
    pub location: Location,
    /// Blocks from which players see it.
    pub display_range: u32,
    /// Blocks from which its placeholders update.
    pub update_range: u32,
    /// Ticks between placeholder updates.
    pub update_interval: u32,
    /// Yaw in degrees the lines face; matters for heads and items.
    pub facing: f64,
    /// Lines grow upwards from the location instead of downwards.
    pub down_origin: bool,
    pub pages: Vec<Page>,
    /// Test values of placeholders for the preview, keyed without percent signs. Not exported.
    pub preview: std::collections::BTreeMap<String, String>,
}

impl Default for Hologram {
    fn default() -> Self {
        Self {
            schema_version: crate::SCHEMA_VERSION,
            id: String::new(),
            location: Location::default(),
            display_range: 48,
            update_range: 48,
            update_interval: 20,
            facing: 0.0,
            down_origin: false,
            pages: vec![Page::default()],
            preview: Default::default(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Location {
    pub world: String,
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

impl Default for Location {
    fn default() -> Self {
        Self { world: "world".into(), x: 0.5, y: 100.0, z: 0.5 }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Page {
    pub lines: Vec<Line>,
    pub actions: Vec<Action>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum LineKind {
    #[default]
    Text,
    Icon,
    Head,
    SmallHead,
    Entity,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Line {
    pub kind: LineKind,
    /// Text lines: the text, with `&` codes and placeholders.
    pub text: String,
    /// Icon lines: the item; entity lines: the entity type.
    pub material: String,
    pub model_data: Option<u32>,
    /// Head lines: a player name, a placeholder such as `%player_name%`, or a base64 texture.
    pub skin: String,
    /// Space this line takes, in blocks.
    pub height: f64,
    /// Only players with this permission see the line.
    pub permission: String,
}

impl Default for Line {
    fn default() -> Self {
        Self {
            kind: LineKind::Text,
            text: String::new(),
            material: "minecraft:diamond".into(),
            model_data: None,
            skin: String::new(),
            height: 0.3,
            permission: String::new(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Click {
    #[default]
    Left,
    Right,
    ShiftLeft,
    ShiftRight,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ActionKind {
    /// A command run by the player.
    #[default]
    Command,
    /// A command run by the console.
    Console,
    Message,
    NextPage,
    PrevPage,
    /// Go to page `value` (1-based).
    Page,
    /// Send the player to another server of the network.
    Connect,
    Sound,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Action {
    pub click: Click,
    pub kind: ActionKind,
    pub value: String,
}

impl ActionKind {
    pub fn needs_value(self) -> bool {
        !matches!(self, Self::NextPage | Self::PrevPage)
    }
}

/// `%name%` placeholders a text uses, without the percent signs.
pub fn placeholders(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(at) = rest.find('%') {
        let after = &rest[at + 1..];
        let Some(end) = after.find('%') else { break };
        let name = &after[..end];
        if !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == ':' || c == '-' || c == '.') {
            out.push(name);
            rest = &after[end + 1..];
        } else {
            rest = after;
        }
    }
    out
}

/// The ajLeaderboards board a placeholder reads, such as `vault_eco_balance`
/// for `ajlb_lb_vault_eco_balance_1_alltime_name`.
pub fn ajlb_board(placeholder: &str) -> Option<&str> {
    const PERIODS: [&str; 6] = ["_alltime", "_hourly", "_daily", "_weekly", "_monthly", "_yearly"];
    if let Some(rest) = placeholder.strip_prefix("ajlb_lb_") {
        // <board>_<n>_<period>_<field>
        let cut = PERIODS.iter().filter_map(|p| rest.rfind(p)).max()?;
        let head = &rest[..cut];
        let (board, n) = head.rsplit_once('_')?;
        return n.parse::<u32>().ok().map(|_| board);
    }
    if let Some(rest) = placeholder.strip_prefix("ajlb_position_") {
        let cut = PERIODS.iter().filter_map(|p| rest.rfind(p)).max()?;
        return Some(&rest[..cut]);
    }
    None
}

pub fn validate(h: &Hologram) -> Vec<crate::Warning> {
    let mut out = Vec::new();
    let mut warn = |code, item: Option<String>, detail: String| out.push(crate::Warning { code, menu: h.id.clone(), item, detail });
    if !crate::is_valid_id(&h.id) {
        warn("holoBadId", None, h.id.clone());
    }
    if h.location.world.trim().is_empty() {
        warn("holoNoWorld", None, String::new());
    }
    if h.pages.is_empty() {
        warn("holoEmpty", None, "1".into());
    }
    let mut flips = false;
    for (p, page) in h.pages.iter().enumerate() {
        let number = (p + 1).to_string();
        if page.lines.is_empty() {
            warn("holoEmpty", None, number.clone());
        }
        for line in &page.lines {
            match line.kind {
                LineKind::Head | LineKind::SmallHead if line.skin.trim().is_empty() => warn("holoNoSkin", Some(number.clone()), String::new()),
                LineKind::Icon | LineKind::Entity if line.material.trim().is_empty() => warn("holoNoMaterial", Some(number.clone()), String::new()),
                _ => {}
            }
        }
        for a in &page.actions {
            match a.kind {
                ActionKind::NextPage | ActionKind::PrevPage => flips = true,
                ActionKind::Page => {
                    flips = true;
                    match a.value.trim().parse::<usize>() {
                        Ok(n) if n >= 1 && n <= h.pages.len() => {}
                        _ => warn("holoBadPage", Some(number.clone()), a.value.clone()),
                    }
                }
                k if k.needs_value() && a.value.trim().is_empty() => warn("holoEmptyAction", Some(number.clone()), String::new()),
                _ => {}
            }
        }
    }
    if h.pages.len() > 1 && !flips {
        warn("holoNoFlip", None, h.pages.len().to_string());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn boards_and_placeholders() {
        assert_eq!(placeholders("&6%ajlb_lb_x_1_alltime_name% 50% off %player_name%"), ["ajlb_lb_x_1_alltime_name", "player_name"]);
        assert_eq!(ajlb_board("ajlb_lb_statistic_player_kills_10_alltime_value"), Some("statistic_player_kills"));
        assert_eq!(ajlb_board("ajlb_position_vault_eco_balance_weekly"), Some("vault_eco_balance"));
        assert_eq!(ajlb_board("player_name"), None);
    }

    #[test]
    fn warnings() {
        let h: Hologram = serde_json::from_str(
            r#"{"id":"Top","pages":[{"lines":[{"kind":"head"}],"actions":[{"kind":"page","value":"3"},{"kind":"command"}]},{"lines":[]}]}"#,
        )
        .unwrap();
        assert_eq!(h.display_range, 48);
        assert_eq!(h.pages[0].lines[0].height, 0.3);
        let codes: Vec<_> = validate(&h).iter().map(|w| (w.code, w.detail.clone())).collect();
        assert_eq!(
            codes,
            [("holoBadId", "Top".into()), ("holoNoSkin", String::new()), ("holoBadPage", "3".into()), ("holoEmptyAction", String::new()), ("holoEmpty", "2".into())]
        );
    }
}
