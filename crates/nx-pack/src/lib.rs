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
//! A background may sit elsewhere than the window's corner (a frame around the
//! window, a banner above it): x changes the shifts, y changes the ascent, so one
//! texture shown at two heights becomes two glyphs.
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

/// One background texture at one height that passed every check.
pub(crate) struct Glyph {
    /// 1-based, in order of first use; names the file (`gui_1.png`) and the glyph id.
    pub index: usize,
    pub png: Vec<u8>,
    pub height: u32,
    /// [`GLYPH_ASCENT`] for a picture at the window's top edge, more for one above it.
    pub ascent: i32,
    /// The picture is drawn where the game writes "Inventory".
    pub covers_label: bool,
}

/// A glyph at one horizontal position: what a title writes before the menu's name.
pub(crate) struct Placement {
    /// Position in the glyph list.
    pub glyph: usize,
    /// Cursor move before the glyph: from [`TITLE_X`] to the picture's left edge.
    pub lead: i32,
    /// Cursor move after the glyph, back to [`TITLE_X`].
    pub back: i32,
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
/// for rounded corners. `(x, y)` is where the picture's corner sits in the window.
fn see_through(t: &Texture, rows: u32, x: i32, y: i32) -> usize {
    let window = 114 + rows as i32 * 18;
    let (w, h) = (t.width as i32, t.height as i32);
    // Where the picture leaves the window uncovered the game's own texture shows on
    // purpose (some packs draw only the menu part), so only the picture is checked.
    (0..window)
        .flat_map(|wy| (0..176).map(move |wx| (wx, wy)))
        .filter(|&(wx, wy)| {
            let (tx, ty) = (wx - x, wy - y);
            (0..w).contains(&tx)
                && (0..h).contains(&ty)
                && wx.min(175 - wx) + wy.min(window - 1 - wy) >= 3
                && t.rgba[((ty * w + tx) * 4 + 3) as usize] != 255
        })
        .count()
}

/// Whether the picture reaches the "Inventory" label the game draws above the
/// player's inventory, at 94 pixels from the bottom of the window.
fn covers_inventory_label(t: &Texture, rows: u32, x: i32, y: i32) -> bool {
    y + t.height as i32 > 114 + rows as i32 * 18 - 94 && x < 176 && x + t.width as i32 > TITLE_X
}

/// Checks every referenced texture once. Returns the usable glyphs, the placements
/// and, per menu id, the position of its placement.
fn collect(menus: &[Menu], textures: &[Texture], warnings: &mut Vec<Warning>) -> (Vec<Glyph>, Vec<Placement>, BTreeMap<String, usize>) {
    let mut glyphs: Vec<Glyph> = Vec::new();
    let mut placements: Vec<Placement> = Vec::new();
    let mut by_menu = BTreeMap::new();
    // Each texture is checked and encoded once, however many menus share it.
    let mut checked: BTreeMap<&str, Option<(&Texture, Vec<u8>, u32)>> = BTreeMap::new();
    let mut glyph_of: BTreeMap<(&str, i32), usize> = BTreeMap::new();
    let mut warned = std::collections::BTreeSet::new();

    for menu in menus {
        let Some(name) = menu.background.as_deref() else { continue };
        let size = |t: &Texture| format!("{}×{}", t.width, t.height);
        let usable = checked.entry(name).or_insert_with(|| {
            let mut warn = |code, detail: String| {
                warnings.push(Warning { code, menu: menu.id.clone(), item: None, detail });
                None
            };
            match textures.iter().find(|t| t.name == name) {
                None => warn("textureMissing", name.to_string()),
                Some(t) if t.width > MAX_GLYPH || t.height > MAX_GLYPH => warn("textureTooLarge", size(t)),
                Some(t) => match (visible_width(t), nx_pixel::encode_png(t.width, t.height, t.rgba)) {
                    (0, _) => warn("textureEmpty", name.to_string()),
                    (_, Err(e)) => warn("textureMissing", e.to_string()),
                    (width, Ok(png)) => Some((t, png, width)),
                },
            }
        });
        let Some((t, png, width)) = usable else { continue };
        let (x, y) = (i32::from(menu.background_x), i32::from(menu.background_y));
        let ascent = GLYPH_ASCENT as i32 - y;
        // The game refuses a glyph whose ascent is larger than its height: the picture
        // has to reach down to the title line.
        if ascent > t.height as i32 {
            warnings.push(Warning { code: "textureTooSmall", menu: menu.id.clone(), item: None, detail: size(t) });
            continue;
        }
        let rows = u32::from(menu.rows).clamp(1, 6);
        let holes = see_through(t, rows, x, y);
        if holes > 0 && warned.insert(name) {
            warnings.push(Warning { code: "textureSeeThrough", menu: menu.id.clone(), item: None, detail: format!("{name}: {holes}") });
        }
        let glyph = *glyph_of.entry((name, ascent)).or_insert_with(|| {
            glyphs.push(Glyph { index: glyphs.len() + 1, png: png.clone(), height: t.height, ascent, covers_label: false });
            glyphs.len() - 1
        });
        glyphs[glyph].covers_label |= covers_inventory_label(t, rows, x, y);
        // From TITLE_X to the picture's edge; the glyph then advances by width + 1.
        let (lead, back) = (x - TITLE_X, TITLE_X - (x + *width as i32 + 1));
        let position = placements.iter().position(|p| p.glyph == glyph && p.lead == lead).unwrap_or_else(|| {
            placements.push(Placement { glyph, lead, back });
            placements.len() - 1
        });
        by_menu.insert(menu.id.clone(), position);
    }
    (glyphs, placements, by_menu)
}

/// Builds everything needed to show the menus' background textures and the symbols.
pub fn build(delivery: Delivery, settings: &PackSettings, menus: &[Menu], textures: &[Texture], symbols: &[Symbol]) -> Pack {
    let mut pack = Pack::default();
    let (glyphs, placements, by_menu) = collect(menus, textures, &mut pack.warnings);
    let signs = collect_symbols(symbols, &mut pack.warnings);
    if glyphs.is_empty() && signs.is_empty() {
        return pack;
    }

    // What a title writes for each placement: shift, glyph, shift back.
    let prefix: Vec<String> = match delivery {
        Delivery::Vanilla => vanilla::render(settings, &glyphs, &placements, &signs, &mut pack),
        Delivery::Nexo => plugins::nexo(settings, &glyphs, &placements, &signs, &mut pack),
        Delivery::Oraxen => plugins::oraxen(settings, &glyphs, &placements, &signs, &mut pack),
        Delivery::ItemsAdder => plugins::itemsadder(settings, &glyphs, &placements, &signs, &mut pack),
        Delivery::CraftEngine => craftengine::render(settings, &glyphs, &placements, &signs, &mut pack),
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
