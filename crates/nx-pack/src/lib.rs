//! Builds the resource pack that puts custom textures behind chest menus.
//!
//! How a texture ends up behind a menu: it becomes one character of the default
//! font, and the menu title starts with that character. The geometry is fixed by
//! the game's chest screen, which draws the title at (8, 6) inside the window:
//!
//! - `ascent = 13` puts the top of the glyph at the top of the window
//!   (title y 6 + font ascent 7 − 13 = 0);
//! - a space character with advance −8 moves the glyph to the window's left edge;
//! - a second space character moves the cursor back to x = 8, so the visible
//!   title text stays where the game normally draws it.
//!
//! The game measures a bitmap glyph up to its last non-transparent column, so the
//! "move back" distance depends on the pixels, not on the image width.

use nx_ir::{Menu, Warning};
use serde::Deserialize;
use std::collections::BTreeMap;

/// Where the chest screen draws its title, relative to the window.
const TITLE_X: i32 = 8;
/// See the module docs.
const GLYPH_ASCENT: u32 = 13;
/// The game rejects bitmap glyphs larger than this on either side.
const MAX_GLYPH: u32 = 256;
/// End of the Unicode private use area we allocate characters from.
const LAST_CODEPOINT: u32 = 0xF8FF;

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PackSettings {
    /// Project name, used in the pack description.
    pub name: String,
    pub namespace: String,
    pub mc_version: String,
    /// First private-use character the pack may claim.
    pub codepoint_start: u32,
}

/// A flattened texture, straight RGBA8.
pub struct Texture<'a> {
    pub name: &'a str,
    pub width: u32,
    pub height: u32,
    pub rgba: &'a [u8],
}

#[derive(Default, Debug)]
pub struct Pack {
    /// Pack files by path. Empty when no menu has a usable background.
    pub files: Vec<(String, Vec<u8>)>,
    /// Full title string per menu id, for menus that got a background.
    pub titles: BTreeMap<String, String>,
    pub warnings: Vec<Warning>,
}

impl Pack {
    /// The pack as a zip archive, or `None` when there is nothing to pack.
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

/// `pack_format` for a Java Edition version; unknown newer versions get the newest known value.
pub fn pack_format(mc_version: &str) -> u32 {
    let mut parts = mc_version.split('.').skip(1).map(|p| p.parse::<u32>().unwrap_or(0));
    match (parts.next().unwrap_or(0), parts.next().unwrap_or(0)) {
        (0..=19, _) | (20, 0 | 1) => 15,
        (20, 2) => 18,
        (20, 3 | 4) => 22,
        (20, _) => 32,
        (21, 0 | 1) => 34,
        (21, 2 | 3) => 42,
        (21, 4) => 46,
        (21, 5) => 55,
        (21, 6) => 63,
        _ => 64,
    }
}

/// Width the game gives a bitmap glyph: up to the last column with any visible pixel.
fn visible_width(t: &Texture) -> u32 {
    let (w, h) = (t.width as usize, t.height as usize);
    (0..w).rev().find(|&x| (0..h).any(|y| t.rgba[(y * w + x) * 4 + 3] != 0)).map_or(0, |x| x as u32 + 1)
}

fn escape(codepoint: u32) -> String {
    format!("\\u{codepoint:04X}")
}

fn json_string(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => out.push_str(&escape(c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

struct Glyph {
    file: String,
    height: u32,
    glyph: u32,
    back: u32,
    back_advance: i32,
}

pub fn build(settings: &PackSettings, menus: &[Menu], textures: &[Texture]) -> Pack {
    let mut pack = Pack::default();
    let shift = settings.codepoint_start;
    let mut next = shift + 1;
    // One glyph per texture, however many menus share it.
    let mut glyphs: BTreeMap<&str, Option<Glyph>> = BTreeMap::new();

    for menu in menus {
        let Some(name) = menu.background.as_deref() else { continue };
        let mut warn = |code, detail: String| {
            pack.warnings.push(Warning { code, menu: menu.id.clone(), item: None, detail });
        };
        if !glyphs.contains_key(name) {
            let glyph = match textures.iter().find(|t| t.name == name) {
                None => {
                    warn("textureMissing", name.to_string());
                    None
                }
                Some(t) if t.width > MAX_GLYPH || t.height > MAX_GLYPH => {
                    warn("textureTooLarge", format!("{}×{}", t.width, t.height));
                    None
                }
                Some(t) if t.height < GLYPH_ASCENT => {
                    warn("textureTooSmall", format!("{}×{}", t.width, t.height));
                    None
                }
                Some(t) => match visible_width(t) {
                    0 => {
                        warn("textureEmpty", name.to_string());
                        None
                    }
                    _ if next + 1 > LAST_CODEPOINT => {
                        warn("outOfCodepoints", String::new());
                        None
                    }
                    width => match nx_pixel::encode_png(t.width, t.height, t.rgba) {
                        Err(e) => {
                            warn("textureMissing", e.to_string());
                            None
                        }
                        Ok(png) => {
                            let file = format!("gui_{}.png", pack.files.len() + 1);
                            pack.files.push((format!("assets/{}/textures/font/{file}", settings.namespace), png));
                            next += 2;
                            // After the −8 shift the glyph advances by width + 1; land back on TITLE_X.
                            Some(Glyph { file, height: t.height, glyph: next - 2, back: next - 1, back_advance: TITLE_X - (width as i32 + 1) })
                        }
                    },
                },
            };
            glyphs.insert(name, glyph);
        }
        if let Some(Some(g)) = glyphs.get(name) {
            let ch = |cp: u32| char::from_u32(cp).unwrap_or(' ');
            // White so the title colour does not tint the texture; `&r` restores it for the text.
            pack.titles.insert(menu.id.clone(), format!("&f{}{}{}&r{}", ch(shift), ch(g.glyph), ch(g.back), menu.title));
        }
    }

    let used: Vec<&Glyph> = glyphs.values().flatten().collect();
    if used.is_empty() {
        return pack;
    }

    let mut advances = vec![format!("\"{}\": {}", escape(shift), -TITLE_X)];
    advances.extend(used.iter().map(|g| format!("\"{}\": {}", escape(g.back), g.back_advance)));
    let mut providers = vec![format!("    {{ \"type\": \"space\", \"advances\": {{ {} }} }}", advances.join(", "))];
    providers.extend(used.iter().map(|g| {
        format!(
            "    {{ \"type\": \"bitmap\", \"file\": \"{}:font/{}\", \"ascent\": {GLYPH_ASCENT}, \"height\": {}, \"chars\": [\"{}\"] }}",
            settings.namespace,
            g.file,
            g.height,
            escape(g.glyph)
        )
    }));
    let font = format!("{{\n  \"providers\": [\n{}\n  ]\n}}\n", providers.join(",\n"));
    let description = if settings.name.is_empty() { "UI White".to_string() } else { format!("{} · UI White", settings.name) };
    let mcmeta = format!(
        "{{\n  \"pack\": {{\n    \"pack_format\": {},\n    \"description\": {}\n  }}\n}}\n",
        pack_format(&settings.mc_version),
        json_string(&description)
    );

    pack.files.insert(0, ("pack.mcmeta".into(), mcmeta.into_bytes()));
    // The default font, so the characters work in any plugin's plain-text title.
    pack.files.insert(1, ("assets/minecraft/font/default.json".into(), font.into_bytes()));
    pack
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> PackSettings {
        PackSettings { name: "Daily \"Gifts\"".into(), namespace: "daily".into(), mc_version: "1.21.4".into(), codepoint_start: 0xE000 }
    }

    /// `width`×`height` image whose columns from `opaque` on are transparent.
    fn image(width: u32, height: u32, opaque: u32) -> Vec<u8> {
        (0..height).flat_map(|_| (0..width).flat_map(|x| [200, 200, 200, if x < opaque { 255 } else { 0 }])).collect()
    }

    fn menu(id: &str, background: Option<&str>) -> Menu {
        Menu { id: id.into(), title: "&8Shop".into(), background: background.map(Into::into), ..Menu::default() }
    }

    #[test]
    fn pack_formats() {
        for (version, format) in [("1.20.1", 15), ("1.20.4", 22), ("1.20.6", 32), ("1.21.1", 34), ("1.21.4", 46), ("1.21.8", 64), ("1.22", 64), ("1.21", 34)] {
            assert_eq!(pack_format(version), format, "{version}");
        }
    }

    #[test]
    fn no_backgrounds_means_no_pack() {
        let pack = build(&settings(), &[menu("a", None)], &[]);
        assert!(pack.files.is_empty() && pack.titles.is_empty() && pack.warnings.is_empty());
        assert!(pack.zip().is_none());
    }

    #[test]
    fn builds_font_titles_and_files() {
        let (full, trimmed) = (image(176, 166, 176), image(200, 100, 150));
        let textures = [
            Texture { name: "Chest", width: 176, height: 166, rgba: &full },
            Texture { name: "Wide", width: 200, height: 100, rgba: &trimmed },
        ];
        let menus = [menu("a", Some("Chest")), menu("b", Some("Wide")), menu("c", Some("Chest")), menu("d", None)];
        let pack = build(&settings(), &menus, &textures);

        assert!(pack.warnings.is_empty());
        let paths: Vec<&str> = pack.files.iter().map(|f| f.0.as_str()).collect();
        assert_eq!(paths, ["pack.mcmeta", "assets/minecraft/font/default.json", "assets/daily/textures/font/gui_1.png", "assets/daily/textures/font/gui_2.png"]);
        assert_eq!(
            String::from_utf8_lossy(&pack.files[0].1),
            "{\n  \"pack\": {\n    \"pack_format\": 46,\n    \"description\": \"Daily \\\"Gifts\\\" · UI White\"\n  }\n}\n"
        );
        // 176 visible columns → back by 8 − 177; 150 visible of 200 → back by 8 − 151.
        assert_eq!(
            String::from_utf8_lossy(&pack.files[1].1),
            "{\n  \"providers\": [\n\
             \x20   { \"type\": \"space\", \"advances\": { \"\\uE000\": -8, \"\\uE002\": -169, \"\\uE004\": -143 } },\n\
             \x20   { \"type\": \"bitmap\", \"file\": \"daily:font/gui_1.png\", \"ascent\": 13, \"height\": 166, \"chars\": [\"\\uE001\"] },\n\
             \x20   { \"type\": \"bitmap\", \"file\": \"daily:font/gui_2.png\", \"ascent\": 13, \"height\": 100, \"chars\": [\"\\uE003\"] }\n\
             \x20 ]\n}\n"
        );
        assert_eq!(pack.titles["a"], "&f\u{E000}\u{E001}\u{E002}&r&8Shop");
        assert_eq!(pack.titles["b"], "&f\u{E000}\u{E003}\u{E004}&r&8Shop");
        assert_eq!(pack.titles["c"], pack.titles["a"]);
        assert!(!pack.titles.contains_key("d"));

        let (w, h, pixels) = nx_pixel::decode_png(&pack.files[2].1).unwrap();
        assert_eq!((w, h, pixels), (176, 166, full));
        assert!(pack.zip().unwrap().starts_with(b"PK"));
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
        let pack = build(&settings(), &menus, &textures);
        assert_eq!(pack.warnings.iter().map(|w| w.code).collect::<Vec<_>>(), ["textureTooLarge", "textureTooSmall", "textureEmpty", "textureMissing"]);
        assert!(pack.files.is_empty() && pack.titles.is_empty());
    }
}
