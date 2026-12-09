//! Plugin-neutral model of a HUD: pictures, text and bars pinned to the game
//! screen. Stored as `huds/<id>.json`; BetterHud and MythicHUD read it through
//! their exporters.
//!
//! Positions follow both plugins: a point given in percent of the screen (so it
//! holds at any window size and GUI scale) plus an offset in GUI pixels, which
//! is where the element's top-left corner goes. Y grows downwards.

use crate::{is_valid_id, Condition};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Hud {
    pub schema_version: u32,
    pub id: String,
    pub elements: Vec<HudElement>,
}

impl Default for Hud {
    fn default() -> Self {
        Self { schema_version: crate::SCHEMA_VERSION, id: String::new(), elements: Vec::new() }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum HudKind {
    #[default]
    Image,
    Text,
    /// A picture cut to show how full something is: health, mana, a placeholder.
    Bar,
}

/// A sprite of the project.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SpriteRef {
    pub kind: SpriteKind,
    pub name: String,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default, PartialOrd, Ord, Hash)]
#[serde(rename_all = "camelCase")]
pub enum SpriteKind {
    #[default]
    Texture,
    Icon,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Align {
    #[default]
    Left,
    Center,
    Right,
}

/// What fills a bar.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum BarSource {
    #[default]
    Health,
    Food,
    Armor,
    Air,
    /// Experience towards the next level.
    Exp,
    /// `value` out of `max`, both PlaceholderAPI placeholders or numbers.
    Placeholder,
}

/// The side a bar fills from: a health bar fills from the left.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Side {
    #[default]
    Left,
    Right,
    Top,
    Bottom,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct HudElement {
    /// File-safe name, unique in the HUD.
    pub id: String,
    pub kind: HudKind,
    /// The screen point the element hangs from, in percent: 0,0 top-left, 100,100 bottom-right.
    pub anchor_x: f32,
    pub anchor_y: f32,
    /// GUI pixels from that point to the element's top-left corner.
    pub x: i32,
    pub y: i32,
    /// Higher layers are drawn on top.
    pub layer: i32,
    pub scale: f32,
    /// The picture of an image, the full picture of a bar.
    pub sprite: Option<SpriteRef>,
    /// Drawn under a bar: its empty look.
    pub background: Option<SpriteRef>,
    /// Text with `%placeholders%` and `&` colour codes.
    pub text: String,
    pub align: Align,
    pub outline: bool,
    pub source: BarSource,
    pub value: String,
    pub max: String,
    pub from: Side,
    /// How many steps a bar moves in; more is smoother and costs more glyphs.
    pub segments: u32,
    /// All must hold for the element to show.
    pub conditions: Vec<Condition>,
}

impl Default for HudElement {
    fn default() -> Self {
        Self {
            id: String::new(),
            kind: HudKind::Image,
            anchor_x: 50.0,
            anchor_y: 100.0,
            x: 0,
            y: -60,
            layer: 0,
            scale: 1.0,
            sprite: None,
            background: None,
            text: String::new(),
            align: Align::Left,
            outline: false,
            source: BarSource::Health,
            value: String::new(),
            max: String::new(),
            from: Side::Left,
            segments: 20,
            conditions: Vec::new(),
        }
    }
}

/// Problems every HUD plugin would trip over. Codes are shared with menu warnings' format.
pub fn validate(hud: &Hud) -> Vec<crate::Warning> {
    let mut out = Vec::new();
    let mut warn = |code, element: Option<&HudElement>, detail: String| {
        out.push(crate::Warning { code, menu: hud.id.clone(), item: element.map(|e| e.id.clone()), detail })
    };
    if !is_valid_id(&hud.id) {
        warn("badHudId", None, hud.id.clone());
    }
    let mut seen = std::collections::BTreeSet::new();
    for e in &hud.elements {
        if !is_valid_id(&e.id) {
            warn("badElementId", Some(e), e.id.clone());
        } else if !seen.insert(e.id.as_str()) {
            warn("duplicateElement", Some(e), e.id.clone());
        }
        match e.kind {
            HudKind::Image | HudKind::Bar if e.sprite.is_none() => warn("noSprite", Some(e), String::new()),
            HudKind::Text if e.text.trim().is_empty() => warn("emptyText", Some(e), String::new()),
            HudKind::Bar if e.source == BarSource::Placeholder && (e.value.trim().is_empty() || e.max.trim().is_empty()) => {
                warn("barNeedsValue", Some(e), String::new());
            }
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_fields_take_defaults() {
        let hud: Hud = serde_json::from_str(r#"{"id":"main","elements":[{"id":"hp","kind":"bar"}]}"#).unwrap();
        assert_eq!(hud.elements[0].segments, 20);
        assert_eq!(hud.elements[0].scale, 1.0);
        let warnings = validate(&hud);
        assert_eq!(warnings.iter().map(|w| w.code).collect::<Vec<_>>(), ["noSprite"]);
    }

    #[test]
    fn element_names_must_be_unique_and_safe() {
        let el = |id: &str| HudElement { id: id.into(), kind: HudKind::Text, text: "x".into(), ..HudElement::default() };
        let hud = Hud { id: "Main HUD".into(), elements: vec![el("a"), el("a"), el("B c")], ..Hud::default() };
        assert_eq!(validate(&hud).iter().map(|w| w.code).collect::<Vec<_>>(), ["badHudId", "duplicateElement", "badElementId"]);
    }
}
