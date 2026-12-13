//! Exporters: neutral menus in, plugin files out.
//!
//! Exporters never touch the disk. They return file paths (relative to the
//! server folder) with their contents, so the same code runs natively and in WASM.

pub mod commandpanels;
pub mod compass;
pub mod deluxemenus;
pub mod dialog;
pub mod dialogmaster;
pub mod holo;
pub mod hud;
mod yaml;

use nx_ir::{Menu, Warning};
use nx_pack::{Delivery, PackSettings, Symbol, Texture};
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ExportFile {
    pub path: String,
    pub content: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct Export {
    pub files: Vec<ExportFile>,
    pub warnings: Vec<Warning>,
    /// Ready-to-paste title per menu that has a background texture.
    pub titles: BTreeMap<String, String>,
    /// What to type for each chat symbol, by sprite name.
    pub symbols: BTreeMap<String, String>,
    /// Suggested name for `pack`.
    #[serde(rename = "packName")]
    pub pack_name: &'static str,
    /// Everything the background textures need (a resource pack, or files for the
    /// plugin that builds it) as one zip, when any menu needs it.
    #[serde(skip)]
    pub pack: Option<Vec<u8>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    DeluxeMenus,
    CommandPanels,
}

/// A pack plugin's own item (`nexo-id`, `oraxen:id`, `itemsadder-ns:id`, `craftengine-ns:id`),
/// written the way menu plugins expect it: the plugin, a dash, then the id.
pub(crate) fn plugin_item(material: &str) -> Option<String> {
    let m = material.trim().to_ascii_lowercase();
    ["nexo", "oraxen", "itemsadder", "craftengine"].iter().find_map(|p| {
        let id = m.strip_prefix(p)?;
        let id = id.strip_prefix('-').or_else(|| id.strip_prefix(':'))?;
        (!id.is_empty()).then(|| format!("{p}-{id}"))
    })
}

/// Whether a material is the player head, the only item a head value applies to.
pub(crate) fn is_player_head(material: &str) -> bool {
    material.trim().strip_prefix("minecraft:").unwrap_or(material.trim()) == "player_head"
}

/// Builds the background glyphs, then the menu plugin's files that reference them.
pub fn export(target: Target, delivery: Delivery, settings: &PackSettings, menus: &[Menu], textures: &[Texture], symbols: &[Symbol]) -> Export {
    let pack = nx_pack::build(delivery, settings, menus, textures, symbols);
    let mut out = match target {
        Target::DeluxeMenus => deluxemenus::export(menus, &pack.titles, &settings.mc_version),
        Target::CommandPanels => commandpanels::export(menus, &pack.titles),
    };
    // Configs written for the pack plugin are shown next to the menu files.
    for (path, data) in pack.files.iter().filter(|f| pack.configs.contains(&f.0)) {
        out.files.push(ExportFile { path: path.clone(), content: String::from_utf8_lossy(data).into_owned() });
    }
    out.pack = pack.zip();
    out.pack_name = pack.zip_name;
    out.warnings.extend(pack.warnings);
    out.titles = pack.titles;
    out.symbols = pack.symbols;
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plugin_items_keep_their_id() {
        assert_eq!(plugin_item("nexo-invisible_item").as_deref(), Some("nexo-invisible_item"));
        assert_eq!(plugin_item("nexo:dark_back").as_deref(), Some("nexo-dark_back"));
        assert_eq!(plugin_item("itemsadder-items:invisible").as_deref(), Some("itemsadder-items:invisible"));
        assert_eq!(plugin_item("minecraft:stone"), None);
    }

    #[test]
    fn background_title_reaches_the_plugin_file() {
        let rgba = [255u8; 20 * 20 * 4];
        let textures = [Texture { name: "bg", width: 20, height: 20, rgba: &rgba }];
        let menus = [
            Menu { id: "a".into(), title: "Shop".into(), background: Some("bg".into()), ..Menu::default() },
            Menu { id: "b".into(), title: "Plain".into(), background: Some("gone".into()), ..Menu::default() },
        ];
        let settings = PackSettings { namespace: "ns".into(), mc_version: "1.21.4".into(), codepoint_start: 0xE000, ..PackSettings::default() };
        let out = export(Target::DeluxeMenus, Delivery::Vanilla, &settings, &menus, &textures, &[]);

        assert!(out.files[0].content.contains("menu_title: '&f\u{E000}\u{E001}\u{E002}&rShop'\n"));
        assert!(out.files[1].content.contains("menu_title: 'Plain'\n"));
        assert_eq!(out.titles.len(), 1);
        assert_eq!(out.warnings.iter().map(|w| w.code).collect::<Vec<_>>(), ["textureMissing"]);
        assert!(out.pack.is_some());
        assert_eq!(out.pack_name, "resourcepack.zip");

        let nexo = export(Target::DeluxeMenus, Delivery::Nexo, &settings, &menus, &textures, &[]);
        assert!(nexo.files[0].content.contains("menu_title: '&f%nexo_shift_-8%%nexo_ns_gui_1%%nexo_shift_-13%&rShop'\n"));
        assert_eq!(nexo.files.last().unwrap().path, "plugins/Nexo/glyphs/ui_white.yml");
        assert_eq!(nexo.pack_name, "nexo-files.zip");
    }
}
