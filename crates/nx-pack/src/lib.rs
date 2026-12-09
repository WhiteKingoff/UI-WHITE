//! Puts custom textures behind chest menus.
//!
//! How a texture ends up behind a menu: it becomes one character of a font, and
//! the menu title starts with that character. The geometry is fixed by the game's
//! chest screen, which draws the title at (8, 6) inside the window:
//!
//! - `ascent = 13` puts the top of the glyph at the top of the window
//!   (title y 6 + font ascent 7 − 13 = 0);
//! - a −8 shift moves the glyph to the window's left edge;
//! - a second shift moves the cursor back to x = 8, so the visible title text
//!   stays where the game normally draws it.
//!
//! The game measures a bitmap glyph up to its last non-transparent column, so the
//! "move back" distance depends on the pixels, not on the image width.
//!
//! The glyphs can be delivered in several ways ([`Delivery`]): as a standalone
//! resource pack, or as glyph definitions for a plugin that builds the pack itself.

mod craftengine;
mod plugins;
mod vanilla;

use nx_ir::{Menu, Warning};
use serde::Deserialize;
use std::collections::BTreeMap;

/// Where the chest screen draws its title, relative to the window.
pub(crate) const TITLE_X: i32 = 8;
/// See the module docs.
pub(crate) const GLYPH_ASCENT: u32 = 13;
/// The game rejects bitmap glyphs larger than this on either side.
const MAX_GLYPH: u32 = 256;

pub use vanilla::{mc_version, pack_format};

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PackSettings {
    /// Project name, used in the pack description.
    pub name: String,
    pub namespace: String,
    pub mc_version: String,
    /// First private-use character a standalone pack may claim.
    pub codepoint_start: u32,
}

/// Who turns the glyphs into something the client downloads.
#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Delivery {
    /// A ready resource pack zip; titles contain the raw characters.
    #[default]
    Vanilla,
    /// Glyph definitions for Nexo; titles use its PlaceholderAPI placeholders.
    Nexo,
    /// Glyph definitions for Oraxen; titles use its PlaceholderAPI placeholders.
    Oraxen,
    /// Font images for ItemsAdder; titles use its PlaceholderAPI placeholders.
    #[serde(rename = "itemsadder")]
    ItemsAdder,
    /// A CraftEngine resource folder; titles use its `<shift>` and `<image>` tags.
    #[serde(rename = "craftengine")]
    CraftEngine,
}

/// A flattened texture, straight RGBA8.
pub struct Texture<'a> {
    pub name: &'a str,
    pub width: u32,
    pub height: u32,
    pub rgba: &'a [u8],
}

/// One background texture that passed every check.
pub(crate) struct Glyph {
    /// 1-based, in order of first use; names the file (`gui_1.png`) and the glyph id.
    pub index: usize,
    pub png: Vec<u8>,
    pub height: u32,
    /// How far the cursor must move after the glyph to land on [`TITLE_X`] (negative).
    pub back: i32,
    /// The picture is drawn where the game writes "Inventory".
    pub covers_label: bool,
}

/// A small picture typed as one character in chat, a prefix or a scoreboard: a
/// rank tag, an emoji, a currency sign.
pub struct Symbol<'a> {
    pub texture: Texture<'a>,
    /// The character a standalone pack gives it. Chosen by the caller and kept
    /// between exports, because it ends up saved in other plugins' configs.
    pub codepoint: u32,
}

/// One symbol that passed every check.
pub(crate) struct Sign {
    pub name: String,
    /// File stem and, with the namespace in front, the glyph id: `sym_e800`.
    pub file: String,
    pub codepoint: u32,
    pub png: Vec<u8>,
    pub height: u32,
    pub ascent: u32,
}

/// Lines a symbol up with text: capitals are 7 pixels tall and stand on the
/// baseline, so a taller picture sticks out evenly above and below them.
fn symbol_ascent(height: u32) -> u32 {
    (7 + height.saturating_sub(7) / 2).min(height)
}

fn collect_symbols(symbols: &[Symbol], warnings: &mut Vec<Warning>) -> Vec<Sign> {
    let mut signs = Vec::new();
    for s in symbols {
        let t = &s.texture;
        let mut warn = |code, detail: String| warnings.push(Warning { code, menu: String::new(), item: None, detail });
        if t.width > MAX_GLYPH || t.height > MAX_GLYPH {
            warn("symbolTooLarge", t.name.to_string());
        } else if visible_width(t) == 0 {
            warn("symbolEmpty", t.name.to_string());
        } else if let Ok(png) = nx_pixel::encode_png(t.width, t.height, t.rgba) {
            signs.push(Sign { name: t.name.to_string(), file: format!("sym_{:04x}", s.codepoint), codepoint: s.codepoint, png, height: t.height, ascent: symbol_ascent(t.height) });
        }
    }
    signs
}

#[derive(Default, Debug)]
pub struct Pack {
    /// Every produced file by path. For [`Delivery::Vanilla`] paths are relative to
    /// the pack root, otherwise to the server folder. Empty when no menu has a usable background.
    pub files: Vec<(String, Vec<u8>)>,
    /// The subset of `files` worth showing to the user as text (plugin configs).
    pub configs: Vec<String>,
    /// Full title string per menu id, for menus that got a background.
    pub titles: BTreeMap<String, String>,
    /// What to type for each symbol, by sprite name: the character itself, or the
    /// pack plugin's placeholder.
    pub symbols: BTreeMap<String, String>,
    pub warnings: Vec<Warning>,
    /// Suggested file name for [`Pack::zip`].
    pub zip_name: &'static str,
}

impl Pack {
    /// All files as one zip archive, or `None` when there is nothing to pack.
    pub fn zip(&self) -> Option<Vec<u8>> {
        if self.files.is_empty() {
            return None;
        }
        let mut zip = nx_pixel::ZipWriter::new();
        for (path, data) in &self.files {
            zip.add(path, data);
        }
        Some(zip.finish())
    }
}

/// Width the game gives a bitmap glyph: up to the last column with any visible pixel.
fn visible_width(t: &Texture) -> u32 {
    let (w, h) = (t.width as usize, t.height as usize);
    (0..w).rev().find(|&x| (0..h).any(|y| t.rgba[(y * w + x) * 4 + 3] != 0)).map_or(0, |x| x as u32 + 1)
}

/// Pixels inside the container window that are not fully opaque: the game's own
/// chest texture shows through them. A few pixels in each corner may be cut away
/// for rounded corners.
fn see_through(t: &Texture, rows: u32) -> usize {
    let window = (114 + rows * 18) as usize;
    let (w, h, tw) = (t.width.min(176) as usize, (t.height as usize).min(window), t.width as usize);
    // Below a shorter picture the game's own texture shows on purpose (some packs draw
    // only the menu part), so only the picture itself is checked.
    (0..h)
        .flat_map(|y| (0..w).map(move |x| (x, y)))
        .filter(|&(x, y)| x.min(175 - x) + y.min(window - 1 - y) >= 3 && t.rgba[(y * tw + x) * 4 + 3] != 255)
        .count()
}

/// Whether the texture reaches the "Inventory" label the game draws above the
/// player's inventory, at 94 pixels from the bottom of the window.
fn covers_inventory_label(t: &Texture, rows: u32) -> bool {
    t.height > 114 + rows * 18 - 94
}

/// Checks every referenced texture once. Returns the usable glyphs and, per menu id,
/// the position of its glyph in that list.
fn collect(menus: &[Menu], textures: &[Texture], warnings: &mut Vec<Warning>) -> (Vec<Glyph>, BTreeMap<String, usize>) {
    let mut glyphs = Vec::new();
    let mut by_menu = BTreeMap::new();
    // One glyph per texture, however many menus share it.
    let mut seen: BTreeMap<&str, Option<usize>> = BTreeMap::new();

    for menu in menus {
        let Some(name) = menu.background.as_deref() else { continue };
        let slot = *seen.entry(name).or_insert_with(|| {
            let mut warn = |code, detail: String| {
                warnings.push(Warning { code, menu: menu.id.clone(), item: None, detail });
                None
            };
            let size = |t: &Texture| format!("{}×{}", t.width, t.height);
            match textures.iter().find(|t| t.name == name) {
                None => warn("textureMissing", name.to_string()),
                Some(t) if t.width > MAX_GLYPH || t.height > MAX_GLYPH => warn("textureTooLarge", size(t)),
                Some(t) if t.height < GLYPH_ASCENT => warn("textureTooSmall", size(t)),
                Some(t) => match (visible_width(t), nx_pixel::encode_png(t.width, t.height, t.rgba)) {
                    (0, _) => warn("textureEmpty", name.to_string()),
                    (_, Err(e)) => warn("textureMissing", e.to_string()),
                    (width, Ok(png)) => {
                        let rows = u32::from(menu.rows).clamp(1, 6);
                        let holes = see_through(t, rows);
                        if holes > 0 {
                            warnings.push(Warning { code: "textureSeeThrough", menu: menu.id.clone(), item: None, detail: format!("{name}: {holes}") });
                        }
                        // After the −8 shift the glyph advances by width + 1; land back on TITLE_X.
                        glyphs.push(Glyph {
                            index: glyphs.len() + 1,
                            png,
                            height: t.height,
                            back: TITLE_X - (width as i32 + 1),
                            covers_label: covers_inventory_label(t, rows),
                        });
                        Some(glyphs.len() - 1)
                    }
                },
            }
        });
        if let Some(position) = slot {
            by_menu.insert(menu.id.clone(), position);
        }
    }
    (glyphs, by_menu)
}

/// Builds everything needed to show the menus' background textures and the symbols.
pub fn build(delivery: Delivery, settings: &PackSettings, menus: &[Menu], textures: &[Texture], symbols: &[Symbol]) -> Pack {
    let mut pack = Pack::default();
    let (glyphs, by_menu) = collect(menus, textures, &mut pack.warnings);
    let signs = collect_symbols(symbols, &mut pack.warnings);
    if glyphs.is_empty() && signs.is_empty() {
        return pack;
    }

    // What to write in a title for "the glyph at this position": shift, glyph, shift back.
    let prefix: Vec<String> = match delivery {
        Delivery::Vanilla => vanilla::render(settings, &glyphs, &signs, &mut pack),
        Delivery::Nexo => plugins::nexo(settings, &glyphs, &signs, &mut pack),
        Delivery::Oraxen => plugins::oraxen(settings, &glyphs, &signs, &mut pack),
        Delivery::ItemsAdder => plugins::itemsadder(settings, &glyphs, &signs, &mut pack),
        Delivery::CraftEngine => craftengine::render(settings, &glyphs, &signs, &mut pack),
    };
    if prefix.is_empty() {
        return pack;
    }
    if !matches!(delivery, Delivery::Vanilla | Delivery::CraftEngine) && glyphs.iter().any(|g| g.covers_label) {
        // Only the standalone pack and CraftEngine's language files blank the label out.
        pack.warnings.push(Warning { code: "inventoryLabelOverArt", menu: String::new(), item: None, detail: String::new() });
    }
    for menu in menus {
        if let Some(&position) = by_menu.get(&menu.id) {
            // White so the title colour does not tint the texture; `&r` restores it for the text.
            pack.titles.insert(menu.id.clone(), format!("&f{}&r{}", prefix[position], menu.title));
        }
    }
    pack
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub fn settings() -> PackSettings {
        PackSettings { name: "Daily \"Gifts\"".into(), namespace: "daily".into(), mc_version: "1.21.4".into(), codepoint_start: 0xE000 }
    }

    /// `width`×`height` image whose columns from `opaque` on are transparent.
    pub fn image(width: u32, height: u32, opaque: u32) -> Vec<u8> {
        (0..height).flat_map(|_| (0..width).flat_map(|x| [200, 200, 200, if x < opaque { 255 } else { 0 }])).collect()
    }

    pub fn menu(id: &str, background: Option<&str>) -> Menu {
        Menu { id: id.into(), title: "&8Shop".into(), background: background.map(Into::into), ..Menu::default() }
    }

    #[test]
    fn no_backgrounds_means_no_pack() {
        for delivery in [Delivery::Vanilla, Delivery::Nexo, Delivery::Oraxen, Delivery::ItemsAdder, Delivery::CraftEngine] {
            let pack = build(delivery, &settings(), &[menu("a", None)], &[], &[]);
            assert!(pack.files.is_empty() && pack.titles.is_empty() && pack.warnings.is_empty());
            assert!(pack.zip().is_none());
        }
    }

    #[test]
    fn unusable_textures_are_reported_once_and_skipped() {
        let (big, small, empty) = (image(300, 20, 300), image(20, 10, 20), image(20, 20, 0));
        let textures = [
            Texture { name: "big", width: 300, height: 20, rgba: &big },
            Texture { name: "small", width: 20, height: 10, rgba: &small },
            Texture { name: "empty", width: 20, height: 20, rgba: &empty },
        ];
        let menus = [menu("a", Some("big")), menu("b", Some("small")), menu("c", Some("empty")), menu("d", Some("gone")), menu("e", Some("big"))];
        let pack = build(Delivery::Vanilla, &settings(), &menus, &textures, &[]);
        assert_eq!(pack.warnings.iter().map(|w| w.code).collect::<Vec<_>>(), ["textureTooLarge", "textureTooSmall", "textureEmpty", "textureMissing"]);
        assert!(pack.files.is_empty() && pack.titles.is_empty());
    }
}
