//! Reads the default font of a server resource pack and lays out text with its
//! custom characters the way the game does: bitmap glyphs (menu backgrounds,
//! icons) and the "negative space" characters that shift what follows.
//!
//! Only characters the pack defines are drawn; ordinary letters are left to the
//! caller, which gets told where the text cursor ends up.

use crate::jar::Jar;
use crate::render::Image;
use crate::Error;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::rc::Rc;

/// Distance from the top of a text line to its baseline.
const BASELINE: i32 = 7;
/// Advance assumed for a letter the pack does not define.
const LETTER: f32 = 6.;
/// Largest picture a title may produce on either side.
const MAX_SIDE: i32 = 1024;

enum Glyph {
    Space(f32),
    Bitmap { sheet: Rc<Image>, cell: [u32; 4], height: i32, ascent: i32 },
}

/// How far a bitmap glyph moves the cursor: its inked width at the drawn scale,
/// plus one. The game measures a glyph up to its last column with any ink.
fn advance(sheet: &Image, [cx, cy, cw, ch]: [u32; 4], height: i32) -> f32 {
    let ink = (0..cw).rev().find(|&x| (0..ch).any(|y| sheet.rgba[(((cy + y) * sheet.w + cx + x) * 4 + 3) as usize] != 0)).map_or(0, |x| x + 1);
    (0.5 + ink as f32 * height as f32 / ch as f32).trunc() + 1.
}

/// One custom character of the pack, for a palette.
#[derive(Serialize, Debug, PartialEq)]
pub struct GlyphInfo {
    pub code: u32,
    /// Draws a picture (otherwise it only moves the cursor).
    pub image: bool,
    pub advance: f32,
    /// Drawn size in GUI pixels; zero for shifts.
    pub width: u32,
    pub height: u32,
}

#[derive(Default)]
pub struct Fonts {
    glyphs: HashMap<char, Glyph>,
}

/// Custom characters of a string, drawn. Coordinates are GUI pixels relative to
/// where the text starts (left edge, top of the line).
#[derive(Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Title {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    /// Where the first ordinary letter goes.
    pub text_x: i32,
    /// How many characters of the string the pack defines.
    pub glyphs: u32,
    #[serde(skip)]
    pub rgba: Vec<u8>,
}

fn split(id: &str) -> (&str, &str) {
    id.split_once(':').unwrap_or(("minecraft", id))
}

/// A pack's files with its overlays applied: the last overlay that has a file wins.
struct Pack<'a> {
    jar: Jar<'a>,
    overlays: Vec<String>,
}

impl Pack<'_> {
    fn read(&self, path: &str) -> Option<Vec<u8>> {
        self.overlays.iter().rev().find_map(|o| self.jar.read(&format!("{o}/{path}"))).or_else(|| self.jar.read(path))
    }

    fn json(&self, path: &str) -> Option<Value> {
        let bytes = self.read(path)?;
        // Some generators write a byte order mark.
        serde_json::from_slice(bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes)).ok()
    }

    /// Providers of a font with `reference` providers followed.
    fn providers(&self, font: &str, seen: &mut Vec<String>, out: &mut Vec<Value>) {
        if seen.len() > 16 || seen.iter().any(|s| s == font) {
            return;
        }
        seen.push(font.to_string());
        let (ns, path) = split(font);
        let Some(definition) = self.json(&format!("assets/{ns}/font/{path}.json")) else { return };
        for provider in definition.get("providers").and_then(Value::as_array).into_iter().flatten() {
            match (provider.get("type").and_then(Value::as_str).map(|t| split(t).1), provider.get("id").and_then(Value::as_str)) {
                (Some("reference"), Some(id)) => self.providers(id, seen, out),
                _ => out.push(provider.clone()),
            }
        }
    }
}

impl Fonts {
    /// Reads `minecraft:default` from a resource pack zip.
    pub fn load(zip: &[u8]) -> Result<Fonts, Error> {
        let jar = Jar::open(zip)?;
        let mut pack = Pack { jar, overlays: Vec::new() };
        if let Some(meta) = pack.json("pack.mcmeta") {
            let entries = meta.get("overlays").and_then(|o| o.get("entries")).and_then(Value::as_array);
            pack.overlays = entries.into_iter().flatten().filter_map(|e| Some(e.get("directory")?.as_str()?.to_string())).collect();
        }
        let mut providers = Vec::new();
        pack.providers("minecraft:default", &mut Vec::new(), &mut providers);

        let mut fonts = Fonts::default();
        let mut sheets: HashMap<String, Option<Rc<Image>>> = HashMap::new();
        for provider in &providers {
            match provider.get("type").and_then(Value::as_str).map(|t| split(t).1) {
                Some("space") => {
                    for (key, advance) in provider.get("advances").and_then(Value::as_object).into_iter().flatten() {
                        if let (Some(c), Some(advance)) = (key.chars().next(), advance.as_f64()) {
                            // The first provider that defines a character keeps it.
                            fonts.glyphs.entry(c).or_insert(Glyph::Space(advance as f32));
                        }
                    }
                }
                Some("bitmap") => {
                    let Some(file) = provider.get("file").and_then(Value::as_str) else { continue };
                    let rows: Vec<Vec<char>> =
                        provider.get("chars").and_then(Value::as_array).into_iter().flatten().filter_map(|r| Some(r.as_str()?.chars().collect())).collect();
                    let columns = rows.iter().map(Vec::len).max().unwrap_or(0) as u32;
                    if columns == 0 {
                        continue;
                    }
                    let sheet = sheets.entry(file.to_string()).or_insert_with(|| {
                        let (ns, path) = split(file);
                        let (w, h, rgba) = nx_pixel::decode_png(&pack.read(&format!("assets/{ns}/textures/{path}"))?).ok()?;
                        Some(Rc::new(Image { w, h, rgba }))
                    });
                    let Some(sheet) = sheet.clone() else { continue };
                    let (cw, ch) = (sheet.w / columns, sheet.h / rows.len() as u32);
                    if cw == 0 || ch == 0 {
                        continue;
                    }
                    let number = |key: &str, default: i64| provider.get(key).and_then(Value::as_i64).unwrap_or(default) as i32;
                    for (row, chars) in rows.iter().enumerate() {
                        for (column, &c) in chars.iter().enumerate() {
                            // U+0000 pads rows in the game's own font files.
                            if c != '\0' {
                                fonts.glyphs.entry(c).or_insert(Glyph::Bitmap {
                                    sheet: sheet.clone(),
                                    cell: [column as u32 * cw, row as u32 * ch, cw, ch],
                                    height: number("height", 8),
                                    ascent: number("ascent", 7),
                                });
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        if fonts.glyphs.is_empty() {
            return Err(Error::NoFont);
        }
        Ok(fonts)
    }

    pub fn len(&self) -> usize {
        self.glyphs.len()
    }

    pub fn is_empty(&self) -> bool {
        self.glyphs.is_empty()
    }

    /// The pack's private-use characters in code order. Letters a pack restyles
    /// are left out: they are typed, not picked.
    pub fn list(&self) -> Vec<GlyphInfo> {
        let mut list: Vec<GlyphInfo> = self
            .glyphs
            .iter()
            .filter(|(c, _)| matches!(**c as u32, 0xE000..=0xF8FF | 0xF0000..=0x10FFFD))
            .map(|(c, glyph)| match glyph {
                Glyph::Space(advance) => GlyphInfo { code: *c as u32, image: false, advance: *advance, width: 0, height: 0 },
                Glyph::Bitmap { sheet, cell, height, .. } => {
                    let image = *height > 0;
                    let width = if image { (cell[2] as f32 * *height as f32 / cell[3] as f32).round() as u32 } else { 0 };
                    GlyphInfo { code: *c as u32, image, advance: advance(sheet, *cell, *height), width, height: (*height).max(0) as u32 }
                }
            })
            .collect();
        list.sort_by_key(|g| g.code);
        list
    }

    /// Lays out `text` and draws the characters this pack defines. `&` and `§`
    /// formatting codes take no room.
    pub fn render(&self, text: &str) -> Title {
        struct Placed<'a> {
            x: i32,
            y: i32,
            w: i32,
            h: i32,
            sheet: &'a Image,
            cell: [u32; 4],
        }
        let mut placed = Vec::new();
        let (mut cursor, mut text_x, mut glyphs) = (0f32, None, 0u32);
        let chars: Vec<char> = text.chars().collect();
        let mut i = 0;
        while i < chars.len() {
            let c = chars[i];
            i += 1;
            if matches!(c, '&' | '§') {
                let hex = c == '&' && chars.get(i) == Some(&'#') && chars.len() >= i + 7 && chars[i + 1..i + 7].iter().all(char::is_ascii_hexdigit);
                if hex {
                    i += 7;
                    continue;
                }
                if chars.get(i).is_some_and(|k| "0123456789abcdefklmnorxABCDEFKLMNORX".contains(*k)) {
                    i += 1;
                    continue;
                }
            }
            match self.glyphs.get(&c) {
                Some(Glyph::Space(advance)) => {
                    cursor += advance;
                    glyphs += 1;
                }
                Some(Glyph::Bitmap { sheet, cell, height, ascent }) => {
                    let [_, _, cw, ch] = *cell;
                    let scale = *height as f32 / ch as f32;
                    if *height > 0 {
                        let w = (cw as f32 * scale).round() as i32;
                        placed.push(Placed { x: cursor.floor() as i32, y: BASELINE - ascent, w, h: *height, sheet, cell: *cell });
                    }
                    // A negative height draws nothing and moves the cursor back.
                    cursor += advance(sheet, *cell, *height);
                    glyphs += 1;
                }
                None => {
                    text_x.get_or_insert(cursor.floor() as i32);
                    cursor += LETTER;
                }
            }
        }

        let mut title = Title { text_x: text_x.unwrap_or(cursor.floor() as i32), glyphs, ..Title::default() };
        let (Some(x0), Some(y0)) = (placed.iter().map(|p| p.x).min(), placed.iter().map(|p| p.y).min()) else { return title };
        let x1 = placed.iter().map(|p| p.x + p.w).max().unwrap_or(x0).min(x0 + MAX_SIDE);
        let y1 = placed.iter().map(|p| p.y + p.h).max().unwrap_or(y0).min(y0 + MAX_SIDE);
        let (width, height) = ((x1 - x0).max(0) as u32, (y1 - y0).max(0) as u32);
        let mut rgba = vec![0u8; (width * height * 4) as usize];
        for p in &placed {
            let [cx, cy, cw, ch] = p.cell;
            for y in 0..p.h {
                for x in 0..p.w {
                    let (tx, ty) = (p.x + x - x0, p.y + y - y0);
                    if tx < 0 || ty < 0 || tx >= width as i32 || ty >= height as i32 {
                        continue;
                    }
                    let (sx, sy) = ((x as u32 * cw / p.w as u32).min(cw - 1), (y as u32 * ch / p.h as u32).min(ch - 1));
                    let from = (((cy + sy) * p.sheet.w + cx + sx) * 4) as usize;
                    let source = &p.sheet.rgba[from..from + 4];
                    if source[3] != 0 {
                        // Later glyphs simply cover earlier ones; partial alpha is rare in GUI art.
                        let to = ((ty as u32 * width + tx as u32) * 4) as usize;
                        rgba[to..to + 4].copy_from_slice(source);
                    }
                }
            }
        }
        title.x = x0;
        title.y = y0;
        title.width = width;
        title.height = height;
        title.rgba = rgba;
        title
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jar::tests::zip;

    fn pack() -> Vec<u8> {
        // 20×30 background whose last 4 columns are empty; a 4×2 sheet of two 2×2 icons;
        // a 4×1 strip for negative spaces.
        let background: Vec<u8> = (0..30).flat_map(|_| (0..20).flat_map(|x| [9, 9, 9, if x < 16 { 255 } else { 0 }])).collect();
        let icons: Vec<u8> = [[1, 0, 0, 255], [1, 0, 0, 255], [2, 0, 0, 255], [0, 0, 0, 0]].concat().repeat(2);
        let strip = [7u8, 7, 7, 255].repeat(4);
        let png = |w, h, data: &[u8]| nx_pixel::encode_png(w, h, data).unwrap();
        let default = r#"{"providers":[
            {"type":"reference","id":"minecraft:include/extra"},
            {"type":"minecraft:bitmap","file":"ui:gui/bg.png","height":30,"ascent":13,"chars":["\uE000"]},
            {"type":"bitmap","file":"ui:gui/old.png","height":30,"ascent":13,"chars":["\uE000"]},
            {"type":"bitmap","file":"ui:icons.png","ascent":7,"chars":["\uE010\uE011"]},
            {"type":"bitmap","file":"minecraft:font/split.png","height":-8,"ascent":-5000,"chars":["\uF808"]}
        ]}"#;
        zip(&[
            ("pack.mcmeta", br#"{"pack":{"pack_format":46},"overlays":{"entries":[{"directory":"over"}]}}"#),
            ("assets/minecraft/font/default.json", br#"{"providers":[]}"#),
            ("over/assets/minecraft/font/default.json", format!("\u{FEFF}{default}").as_bytes()),
            ("assets/minecraft/font/include/extra.json", r#"{"providers":[{"type":"space","advances":{"\uF801":-1,"\uF821":5}}]}"#.as_bytes()),
            ("assets/ui/textures/gui/bg.png", &png(20, 30, &background)),
            ("assets/ui/textures/icons.png", &png(4, 2, &icons)),
            ("assets/minecraft/textures/font/split.png", &png(4, 1, &strip)),
        ])
    }

    #[test]
    fn lays_out_a_menu_title_like_the_game() {
        let fonts = Fonts::load(&pack()).unwrap();
        assert_eq!(fonts.len(), 6);

        // Shift left 8 (4 px strip at height −8 → −32 + 1… scale −8: trunc(0.5 − 32) + 1 = −30).
        let shift = fonts.render("\u{F808}");
        assert_eq!((shift.text_x, shift.glyphs, shift.width), (-30, 1, 0));

        // Background at the cursor, 13 above the baseline; text continues after its inked width + 1.
        let title = fonts.render("&f\u{F801}\u{E000}&#404040Shop");
        assert_eq!((title.x, title.y, title.width, title.height), (-1, -6, 20, 30));
        assert_eq!((title.text_x, title.glyphs), (-1 + 16 + 1, 2));
        assert_eq!(&title.rgba[..4], [9, 9, 9, 255]);
        assert_eq!(title.rgba[19 * 4 + 3], 0);

        // Default height 8 scales a 2 px cell ×4; the second icon has one inked column.
        let icons = fonts.render("a\u{E010}\u{E011}b");
        assert_eq!((icons.x, icons.y, icons.width, icons.height), (6, 0, 9 + 8, 8));
        assert_eq!(icons.text_x, 0);
        assert_eq!(&icons.rgba[..4], [1, 0, 0, 255]);
        assert_eq!(&icons.rgba[9 * 4..9 * 4 + 4], [2, 0, 0, 255]);

        let info = |code, image, advance, width, height| GlyphInfo { code, image, advance, width, height };
        assert_eq!(
            fonts.list(),
            [
                info(0xE000, true, 17., 20, 30),
                info(0xE010, true, 9., 8, 8),
                info(0xE011, true, 5., 8, 8),
                info(0xF801, false, -1., 0, 0),
                info(0xF808, false, -30., 0, 0),
                info(0xF821, false, 5., 0, 0)
            ]
        );

        let plain = fonts.render("Just text");
        assert_eq!((plain.glyphs, plain.width, plain.text_x), (0, 0, 0));
    }

    #[test]
    fn packs_without_a_font_are_rejected() {
        assert_eq!(Fonts::load(&zip(&[("pack.mcmeta", b"{}")])).err(), Some(Error::NoFont));
        assert_eq!(Fonts::load(b"nope").err(), Some(Error::NotAJar));
    }
}
