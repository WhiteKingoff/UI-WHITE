//! Exporters: neutral menus in, plugin files out.
//!
//! Exporters never touch the disk. They return file paths (relative to the
//! server folder) with their contents, so the same code runs natively and in WASM.

pub mod deluxemenus;
mod yaml;

use nx_ir::{Menu, Warning};
use nx_pack::{PackSettings, Texture};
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
    /// The resource pack as a zip, when any menu needs one.
    #[serde(skip)]
    pub pack: Option<Vec<u8>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    DeluxeMenus,
}

/// Builds the resource pack, then the plugin files that reference it.
pub fn export(target: Target, settings: &PackSettings, menus: &[Menu], textures: &[Texture]) -> Export {
    let pack = nx_pack::build(settings, menus, textures);
    let mut out = match target {
        Target::DeluxeMenus => deluxemenus::export(menus, &pack.titles),
    };
    out.pack = pack.zip();
    out.warnings.extend(pack.warnings);
    out.titles = pack.titles;
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn background_title_reaches_the_plugin_file() {
        let rgba = [255u8; 20 * 20 * 4];
        let textures = [Texture { name: "bg", width: 20, height: 20, rgba: &rgba }];
        let menus = [
            Menu { id: "a".into(), title: "Shop".into(), background: Some("bg".into()), ..Menu::default() },
            Menu { id: "b".into(), title: "Plain".into(), background: Some("gone".into()), ..Menu::default() },
        ];
        let settings = PackSettings { namespace: "ns".into(), mc_version: "1.21.4".into(), codepoint_start: 0xE000, ..PackSettings::default() };
        let out = export(Target::DeluxeMenus, &settings, &menus, &textures);

        assert!(out.files[0].content.contains("menu_title: '&f\u{E000}\u{E001}\u{E002}&rShop'\n"));
        assert!(out.files[1].content.contains("menu_title: 'Plain'\n"));
        assert_eq!(out.titles.len(), 1);
        assert_eq!(out.warnings.iter().map(|w| w.code).collect::<Vec<_>>(), ["textureMissing"]);
        assert!(out.pack.is_some());
    }
}
