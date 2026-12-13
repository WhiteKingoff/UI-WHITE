//! GUI packs as they are sold for servers: one zip with the menus (DeluxeMenus,
//! or a plugin's own `name` / `size` / `items` files) and their backgrounds as
//! font glyphs for Nexo, Oraxen, ItemsAdder or a plain resource pack.
//!
//! A pack usually ships the same menus once per pack plugin. One copy is taken
//! (the plugin the project delivers through, when the pack has it), and every
//! background glyph becomes a texture of the project, placed behind its menu
//! where the title's shifts and the glyph's ascent put it in the game:
//!
//! - the chest screen draws its title at (8, 6), so the glyph's left edge is
//!   8 plus every shift before it;
//! - its top is `13 − ascent` (title y 6 + font ascent 7 − glyph ascent).

use crate::deluxemenus::{self, material, number, only_colour_codes, scalar, slots, strings, text_of, unique_id, Out};
use crate::unzip::Archive;
use nx_ir::{Item, Menu, Warning, COLUMNS};
use std::collections::{BTreeMap, HashMap};
use yaml_rust2::{Yaml, YamlLoader};

const TITLE_X: i32 = 8;
const GLYPH_ASCENT: i32 = 13;
/// The default font's space advances the cursor this far.
const SPACE: i32 = 4;
/// Glyphs at least this large on both sides are backgrounds rather than icons.
const BACKGROUND_MIN: u32 = 100;
/// Pack plugins in the order a pack's copies are preferred.
const FLAVOURS: [&str; 5] = ["nexo", "itemsadder", "oraxen", "craftengine", "plain"];

/// A background found in the pack, as a sprite file for the project.
pub struct Texture {
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub nxs: Vec<u8>,
}

pub struct Imported {
    pub menus: Vec<Menu>,
    pub warnings: Vec<Warning>,
    /// Menu files that could not be read, with the reason.
    pub failed: Vec<(String, String)>,
    pub textures: Vec<Texture>,
    /// Whose copy of the menus was taken: `nexo`, `itemsadder`, `oraxen`, `craftengine` or `plain`.
    pub flavour: String,
}

/// Which pack plugin a path belongs to, judged by its folders.
fn flavour(path: &str) -> &'static str {
    let p = path.to_ascii_lowercase();
    FLAVOURS[..4].iter().copied().find(|f| p.contains(f)).unwrap_or("plain")
}

struct Glyph {
    id: String,
    flavour: &'static str,
    /// Paths that may hold the picture, most specific first.
    wants: Vec<String>,
    ascent: i32,
    /// The drawn height; `None` draws the picture at its own size.
    height: Option<i32>,
    chars: Vec<char>,
}

fn lower(s: &str) -> String {
    s.replace('\\', "/").to_ascii_lowercase()
}

/// `ns:path` → the places a resource pack keeps that texture.
fn texture_paths(texture: &str, default_ns: Option<&str>) -> Vec<String> {
    let t = lower(texture);
    let t = if t.ends_with(".png") { t } else { format!("{t}.png") };
    let (ns, path) = match t.split_once(':') {
        Some((ns, path)) => (Some(ns.to_string()), path.to_string()),
        None => (default_ns.map(str::to_string), t.clone()),
    };
    let mut out = Vec::new();
    if let Some(ns) = &ns {
        out.push(format!("assets/{ns}/textures/{path}"));
        out.push(format!("{ns}/textures/{path}"));
    }
    out.push(format!("textures/{path}"));
    out.push(format!("/{path}"));
    out
}

fn glyphs_of(path: &str, doc: &Yaml, out: &mut Vec<Glyph>) {
    let f = flavour(path);
    // ItemsAdder: `font_images` with the namespace in `info`.
    if let Some(images) = doc["font_images"].as_hash() {
        let ns = text_of(&doc["info"]["namespace"]);
        for (key, node) in images {
            let (Some(id), Some(file)) = (scalar(key), text_of(&node["path"])) else { continue };
            out.push(Glyph {
                id,
                flavour: f,
                wants: texture_paths(&file, ns.as_deref()),
                ascent: number(&node["y_position"]).unwrap_or(8) as i32,
                height: number(&node["scale_ratio"]).map(|h| h as i32),
                chars: text_of(&node["symbol"]).map(|s| s.chars().collect()).unwrap_or_default(),
            });
        }
        return;
    }
    // Nexo and Oraxen: `id: { texture, ascent, height, char }` under a glyphs folder.
    if !lower(path).contains("glyphs/") {
        return;
    }
    for (key, node) in doc.as_hash().into_iter().flatten() {
        let (Some(id), Some(texture)) = (scalar(key), text_of(&node["texture"])) else { continue };
        out.push(Glyph {
            id,
            flavour: f,
            wants: texture_paths(&texture, None),
            ascent: number(&node["ascent"]).unwrap_or(8) as i32,
            height: number(&node["height"]).map(|h| h as i32),
            chars: text_of(&node["char"]).map(|s| s.chars().collect()).unwrap_or_default(),
        });
    }
}

/// A resource pack's font: one-character bitmaps are pictures, `space` providers move the cursor.
fn font_of(path: &str, json: &serde_json::Value, glyphs: &mut Vec<Glyph>, spaces: &mut HashMap<char, i32>) {
    for p in json["providers"].as_array().into_iter().flatten() {
        match p["type"].as_str().unwrap_or("").trim_start_matches("minecraft:") {
            "space" => {
                for (k, v) in p["advances"].as_object().into_iter().flatten() {
                    if let (Some(c), Some(n)) = (k.chars().next(), v.as_f64()) {
                        spaces.insert(c, n.round() as i32);
                    }
                }
            }
            "bitmap" => {
                let chars: Vec<char> = p["chars"].as_array().into_iter().flatten().filter_map(|r| r.as_str()).flat_map(str::chars).collect();
                let (Some(file), [c]) = (p["file"].as_str(), chars.as_slice()) else { continue };
                let height = p["height"].as_i64().unwrap_or(8) as i32;
                if height <= 0 {
                    continue; // old negative-space tricks, not pictures
                }
                let id = file.rsplit('/').next().unwrap_or(file).trim_end_matches(".png").to_string();
                let ns = file.split_once(':').map_or("minecraft", |(ns, _)| ns);
                glyphs.push(Glyph {
                    id,
                    flavour: flavour(path),
                    wants: texture_paths(file, Some(ns)),
                    ascent: p["ascent"].as_i64().unwrap_or(7) as i32,
                    height: Some(height),
                    chars: vec![*c],
                });
            }
            _ => {}
        }
    }
}

/// What a title draws: its text without the art, and the first picture with where it starts.
#[derive(Debug, PartialEq)]
struct Title {
    plain: String,
    /// Glyph name or character, and the x where the cursor stood.
    picture: Option<(String, i32)>,
    /// Pictures after the first, and names nothing in the pack defines.
    more: Vec<String>,
    unknown: Vec<String>,
}

fn shift_of(name: &str) -> Option<i32> {
    let n = name.to_ascii_lowercase();
    if let Some(v) = n.strip_prefix("neg_shift_").or_else(|| n.strip_prefix("shift_-")) {
        return v.parse::<i32>().ok().map(|v| -v);
    }
    n.strip_prefix("shift_").and_then(|v| v.parse().ok())
}

fn read_title(title: &str, known: &dyn Fn(&str) -> bool, chars: &HashMap<char, String>, spaces: &HashMap<char, i32>) -> Title {
    let mut t = Title { plain: String::new(), picture: None, more: Vec::new(), unknown: Vec::new() };
    let mut x = TITLE_X;
    let mut rest = title;
    let place = |t: &mut Title, name: String, x: i32| {
        if t.picture.is_none() {
            t.picture = Some((name, x));
        } else {
            t.more.push(name);
        }
    };
    // `(open, close)` around a name; the name decides between a shift and a picture.
    const TAGS: [(&str, char); 9] =
        [("<shift:", '>'), ("<glyph:", '>'), ("<g:", '>'), ("<image:", '>'), ("%nexo_", '%'), ("%oraxen_", '%'), ("%img_", '%'), (":offset_", ':'), ("%itemsadder_", '%')];
    'scan: while let Some(c) = rest.chars().next() {
        for (open, close) in TAGS {
            if !rest.starts_with(open) {
                continue;
            }
            let Some(end) = rest[open.len()..].find(close) else { continue };
            let inner = &rest[open.len()..open.len() + end];
            rest = &rest[open.len() + end + 1..];
            if open == "<shift:" || open == ":offset_" {
                x += inner.trim().parse::<i32>().unwrap_or(0);
            } else if let Some(s) = shift_of(inner) {
                x += s;
            } else {
                // `<glyph:id:colorable>` and `<image:ns:id>`: the id is the part the pack defines.
                let name = inner.split(':').find(|part| known(part)).unwrap_or(inner.split(':').next().unwrap_or(inner)).to_string();
                if known(&name) {
                    place(&mut t, name, x);
                } else {
                    t.unknown.push(name);
                }
            }
            continue 'scan;
        }
        // ItemsAdder's `:id:` for its font images.
        if c == ':' {
            if let Some(end) = rest[1..].find(':') {
                let name = &rest[1..1 + end];
                if known(name) {
                    place(&mut t, name.to_string(), x);
                    rest = &rest[end + 2..];
                    continue;
                }
            }
        }
        rest = &rest[c.len_utf8()..];
        if let Some(name) = chars.get(&c) {
            place(&mut t, name.clone(), x);
        } else if let Some(advance) = spaces.get(&c) {
            x += advance;
        } else if matches!(c as u32, 0xE000..=0xF8FF | 0xF0000..=0x10FFFF) {
            t.unknown.push(format!("U+{:04X}", c as u32));
        } else {
            t.plain.push(c);
            if c == ' ' {
                x += SPACE;
            }
        }
    }
    if colour_only(&t.plain) {
        t.plain.clear();
    }
    t
}

/// Nothing but colour: legacy codes, `{#RRGGBB}` and MiniMessage tags such as `<white>` or `<#fff>`.
fn colour_only(text: &str) -> bool {
    let mut rest = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        let close = match c {
            '{' if chars.peek() == Some(&'#') => '}',
            '<' => '>',
            _ => {
                rest.push(c);
                continue;
            }
        };
        for d in chars.by_ref() {
            if d == close {
                break;
            }
        }
    }
    only_colour_codes(&rest)
}

/// Nearest-neighbour scaling, as the game scales a glyph to its height.
fn scale(w: u32, h: u32, rgba: &[u8], to_w: u32, to_h: u32) -> Vec<u8> {
    let mut out = Vec::with_capacity((to_w * to_h * 4) as usize);
    for y in 0..to_h {
        let sy = (u64::from(y) * u64::from(h) / u64::from(to_h)) as u32;
        for x in 0..to_w {
            let sx = (u64::from(x) * u64::from(w) / u64::from(to_w)) as u32;
            let p = ((sy * w + sx) * 4) as usize;
            out.extend_from_slice(&rgba[p..p + 4]);
        }
    }
    out
}

fn slug(name: &str) -> String {
    let s: String = name.to_ascii_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).take(48).collect();
    let s = s.trim_matches('_').to_string();
    if s.is_empty() { "background".into() } else { s }
}

/// A plugin's own menu format: `name`, `size` (or `rows`), `items` keyed by name or slot.
fn plugin_menu(file: &str, doc: &Yaml, taken: &[String]) -> Option<(Menu, Vec<Warning>, String)> {
    let title = text_of(&doc["name"]).or_else(|| text_of(&doc["title"]))?;
    let items = doc["items"].as_hash()?;
    let size = number(&doc["size"]).or_else(|| number(&doc["rows"]).map(|r| r * 9))?;
    let mut menu = Menu { id: unique_id(file, taken), ..Menu::default() };
    menu.command = String::new();
    let mut out = Out { menu: menu.id.clone(), warnings: Vec::new() };
    out.warn("importPluginMenu", None, file.rsplit('/').next().unwrap_or(file).to_string());
    let (mut skipped, mut actions) = (Vec::new(), false);
    // Formats that nest the look under `item:` use `type` for what the button does, not for a material.
    let nested = items.values().any(|n| n["item"].as_hash().is_some());
    for (key, node) in items {
        let key = scalar(key).unwrap_or_default();
        let src = if node["item"].as_hash().is_some() { &node["item"] } else { node };
        let Some(raw) = text_of(&src["material"]).or_else(|| text_of(&node["type"]).filter(|t| !nested && t.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_'))) else {
            skipped.push(key);
            continue;
        };
        let mut item = Item { id: format!("item_{}", menu.items.len() + 1), ..Item::default() };
        material(&raw, &mut item, &mut out);
        let mut all = slots(&node["slots"]);
        all.extend(slots(&node["slot"]).into_iter().filter(|s| !all.contains(s)).collect::<Vec<_>>());
        if all.is_empty() {
            all.extend(key.trim().parse::<u16>().ok());
        }
        if all.is_empty() {
            skipped.push(key);
            continue;
        }
        item.slots = all;
        item.name = ["name", "display_name", "displayname", "display-name"].iter().find_map(|k| text_of(&src[*k])).unwrap_or_default();
        item.lore = strings(&src["lore"]).iter().flat_map(|l| l.split('\n').map(str::to_string).collect::<Vec<_>>()).collect();
        item.amount = number(&src["amount"]).unwrap_or(1).clamp(1, 64) as u8;
        item.model_data = ["custom-model-data", "custom_model_data", "customModelData", "modelID", "model_data", "model-data"]
            .iter()
            .find_map(|k| number(&src[*k]))
            .and_then(|n| u32::try_from(n).ok());
        actions |= ["action", "actions", "commands", "type"].iter().any(|k| !node[*k].is_badvalue());
        menu.items.push(item);
    }
    if actions {
        out.warn("importActionsSkipped", None, String::new());
    }
    if !skipped.is_empty() {
        out.warn("importItemsSkipped", None, skipped.join(", "));
    }
    menu.rows = ((size + 8) / i64::from(COLUMNS)).clamp(1, 6) as u8;
    Some((menu, out.warnings, title))
}

/// Turns glyphs into project textures, once per glyph.
struct Pictures<'a> {
    archive: &'a Archive<'a>,
    names: &'a [String],
    glyphs: &'a [Glyph],
    by_name: &'a HashMap<String, usize>,
    /// Texture names in use, the project's and those made here.
    taken: Vec<String>,
    /// Glyph id → (texture name, ascent).
    made: HashMap<String, (String, i32)>,
}

impl Pictures<'_> {
    fn find(&self, g: &Glyph) -> Option<usize> {
        let names = self.names;
        let pick = |hits: Vec<usize>| hits.iter().copied().find(|&i| flavour(&names[i]) == g.flavour).or_else(|| hits.first().copied());
        let found = g.wants.iter().find_map(|w| pick((0..names.len()).filter(|&i| names[i].ends_with(w.as_str()) || names[i] == w.trim_start_matches('/')).collect()));
        let file = g.wants.last()?.rsplit('/').next()?;
        found.or_else(|| pick((0..names.len()).filter(|&i| names[i].rsplit('/').next() == Some(file)).collect()))
    }

    fn texture(&mut self, id: &str, result: &mut Imported) -> Option<(String, i32)> {
        if let Some(done) = self.made.get(id) {
            return Some(done.clone());
        }
        let g = &self.glyphs[*self.by_name.get(id)?];
        let (w, h, rgba) = nx_pixel::decode_png(&self.archive.read(self.find(g)?)?).ok()?;
        let (w, h, rgba) = match g.height {
            Some(to) if to > 0 && to as u32 != h => {
                let to_w = ((u64::from(w) * to as u64 + u64::from(h) / 2) / u64::from(h)).max(1) as u32;
                (to_w, to as u32, scale(w, h, &rgba, to_w, to as u32))
            }
            _ => (w, h, rgba),
        };
        let png = nx_pixel::encode_png(w, h, &rgba).ok()?;
        let nxs = nx_pixel::Document::from_png(&png).and_then(|d| d.save_nxs()).ok()?;
        let base = slug(id);
        let name = if self.taken.contains(&base) { (2..).map(|n| format!("{base}_{n}")).find(|c| !self.taken.contains(c)).unwrap() } else { base };
        self.taken.push(name.clone());
        result.textures.push(Texture { name: name.clone(), width: w, height: h, nxs });
        self.made.insert(id.to_string(), (name.clone(), g.ascent));
        Some((name, g.ascent))
    }
}

/// Reads a GUI pack. `taken` are menu ids and texture names already in the
/// project; `prefer` is the pack plugin the project delivers through.
pub fn import(zip: &[u8], taken_menus: &[String], taken_textures: &[String], prefer: Option<&str>) -> Result<Imported, String> {
    let archive = Archive::open(zip).ok_or("not a zip archive")?;
    let names: Vec<String> = archive.entries.iter().map(|e| lower(&e.name)).collect();

    let mut glyphs = Vec::new();
    let mut spaces = HashMap::new();
    // Menu files by flavour: (path, parsed document, its text).
    let mut menus: BTreeMap<&'static str, Vec<(String, Yaml, String)>> = BTreeMap::new();
    for (i, name) in names.iter().enumerate() {
        let skip = ["/langs/", "/logs/", "/patterns/", "/lang/"].iter().any(|d| name.contains(d));
        if name.ends_with(".json") && name.contains("/font/") {
            if let Some(json) = archive.read(i).and_then(|b| serde_json::from_slice(&b).ok()) {
                font_of(name, &json, &mut glyphs, &mut spaces);
            }
            continue;
        }
        if skip || !(name.ends_with(".yml") || name.ends_with(".yaml")) {
            continue;
        }
        let Some(text) = archive.read(i).and_then(|b| String::from_utf8(b).ok()) else { continue };
        let Some(doc) = YamlLoader::load_from_str(&text).ok().and_then(|d| d.into_iter().next()) else { continue };
        glyphs_of(name, &doc, &mut glyphs);
        let file = archive.entries[i].name.clone();
        let is_menu = (!doc["menu_title"].is_badvalue() && !doc["items"].is_badvalue())
            || (doc["font_images"].is_badvalue() && !doc["name"].is_badvalue() && doc["items"].as_hash().is_some() && !(doc["size"].is_badvalue() && doc["rows"].is_badvalue()));
        if is_menu {
            menus.entry(flavour(name)).or_default().push((file, doc, text));
        }
    }

    // One copy of the menus: the preferred plugin's, else the first in FLAVOURS that has any.
    let has = |f: &str| menus.contains_key(f) || glyphs.iter().any(|g| g.flavour == f);
    let chosen = prefer.filter(|p| menus.contains_key(*p)).or_else(|| FLAVOURS.iter().copied().find(|f| menus.contains_key(f))).or_else(|| prefer.filter(|p| has(p))).or_else(|| FLAVOURS.iter().copied().find(|f| has(f))).unwrap_or("plain");
    let chosen: &'static str = FLAVOURS.iter().copied().find(|f| *f == chosen).unwrap_or("plain");

    // A glyph of the chosen plugin wins over another plugin's of the same name.
    let rank = |g: &Glyph| if g.flavour == chosen { 0 } else if g.flavour == "plain" { 1 } else { 2 };
    let mut by_name: HashMap<String, usize> = HashMap::new();
    let mut by_char: HashMap<char, String> = HashMap::new();
    for (i, g) in glyphs.iter().enumerate() {
        let better = by_name.get(&g.id).map_or(true, |&j| rank(g) < rank(&glyphs[j]));
        if better {
            by_name.insert(g.id.clone(), i);
        }
    }
    for (id, &i) in &by_name {
        for c in &glyphs[i].chars {
            by_char.entry(*c).or_insert_with(|| id.clone());
        }
    }

    let mut result = Imported { menus: Vec::new(), warnings: Vec::new(), failed: Vec::new(), textures: Vec::new(), flavour: chosen.to_string() };
    let mut pics = Pictures { archive: &archive, names: &names, glyphs: &glyphs, by_name: &by_name, taken: taken_textures.to_vec(), made: HashMap::new() };

    let known = |name: &str| by_name.contains_key(name);
    let mut taken: Vec<String> = taken_menus.to_vec();
    for (file, doc, text) in menus.remove(chosen).unwrap_or_default() {
        let (mut menu, mut warnings, title) = if !doc["menu_title"].is_badvalue() {
            match deluxemenus::import(&file, &text, &taken) {
                Ok(got) => {
                    let title = text_of(&doc["menu_title"]).unwrap_or_default();
                    (got.menu, got.warnings, title)
                }
                Err(reason) => {
                    result.failed.push((file, reason));
                    continue;
                }
            }
        } else {
            match plugin_menu(&file, &doc, &taken) {
                Some(got) => got,
                None => continue,
            }
        };
        taken.push(menu.id.clone());
        let read = read_title(&title, &known, &by_char, &spaces);
        menu.title = read.plain;
        let mut placed = false;
        if let Some((glyph, x)) = &read.picture {
            if let Some((texture, ascent)) = pics.texture(glyph, &mut result) {
                menu.background = Some(texture);
                menu.background_x = (*x).clamp(-256, 256) as i16;
                menu.background_y = (GLYPH_ASCENT - ascent).clamp(-256, 256) as i16;
                placed = true;
            } else {
                warnings.push(Warning { code: "importGlyphMissing", menu: menu.id.clone(), item: None, detail: glyph.clone() });
            }
        }
        // The background is in place: what the importer said about the title no longer holds.
        if placed && read.unknown.is_empty() {
            warnings.retain(|w| w.code != "importTitleArt");
        } else if !placed && read.picture.is_none() && !read.unknown.is_empty() && !warnings.iter().any(|w| w.code == "importTitleArt") {
            warnings.push(Warning { code: "importTitleArt", menu: menu.id.clone(), item: None, detail: title.clone() });
        }
        if !read.more.is_empty() {
            warnings.push(Warning { code: "importExtraGlyphs", menu: menu.id.clone(), item: None, detail: read.more.join(", ") });
        }
        result.warnings.extend(warnings);
        result.menus.push(menu);
    }

    // Backgrounds no menu here uses (a pack of templates, other plugins' screens) still come in.
    let mut spare: Vec<&String> = by_name.keys().filter(|id| !pics.made.contains_key(*id)).collect();
    spare.sort();
    for id in spare {
        let g = &glyphs[by_name[id]];
        // Another plugin's copy of the same pictures, when the chosen plugin has its own.
        if g.flavour != chosen && glyphs.iter().any(|o| o.flavour == chosen) {
            continue;
        }
        if g.height.is_some_and(|h| h < BACKGROUND_MIN as i32) {
            continue;
        }
        let before = result.textures.len();
        if pics.texture(id, &mut result).is_some() && result.textures.len() > before {
            // Small pictures are icons; a picture the pack ships twice (once per plugin) comes in once.
            let t = &result.textures[before];
            if t.width < BACKGROUND_MIN || t.height < BACKGROUND_MIN || result.textures[..before].iter().any(|o| o.nxs == t.nxs) {
                result.textures.pop();
            }
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::unzip::tests::zip;

    fn png(w: u32, h: u32) -> Vec<u8> {
        nx_pixel::encode_png(w, h, &vec![200; (w * h * 4) as usize]).unwrap()
    }

    #[test]
    fn titles() {
        let known = |n: &str| n == "diamond_menu" || n == "cc_actec_menu";
        let (none, no_spaces): (HashMap<char, String>, HashMap<char, i32>) = (HashMap::new(), HashMap::new());
        let t = read_title("<shift:-48><glyph:diamond_menu>", &known, &none, &no_spaces);
        assert_eq!((t.plain.as_str(), t.picture), ("", Some(("diamond_menu".into(), -40))));
        // ItemsAdder: an offset, a space of 4, then the image.
        let t = read_title(":offset_-52: :cc_actec_menu:", &known, &none, &no_spaces);
        assert_eq!(t.picture, Some(("cc_actec_menu".into(), -40)));
        let t = read_title("&f%oraxen_neg_shift_32%%oraxen_neg_shift_16%%oraxen_diamond_menu%&8Shop", &known, &none, &no_spaces);
        assert_eq!((t.plain.as_str(), t.picture), ("&f&8Shop", Some(("diamond_menu".into(), -40))));
        let chars = HashMap::from([('넦', "classes".to_string())]);
        let spaces = HashMap::from([('\u{F801}', -10)]);
        let t = read_title("&f\u{F801}넦", &|_| false, &chars, &spaces);
        assert_eq!((t.plain.as_str(), t.picture), ("", Some(("classes".into(), -2))));
        let t = read_title("{#f54ea8}:offset_-50::diamond_menu:", &known, &none, &no_spaces);
        assert_eq!((t.plain.as_str(), t.picture), ("", Some(("diamond_menu".into(), -42))));
        let t = read_title("<glyph:nope>&8Hi", &known, &none, &no_spaces);
        assert_eq!((t.plain.as_str(), t.picture, t.unknown), ("&8Hi", None, vec!["nope".to_string()]));
    }

    #[test]
    fn a_pack_with_two_copies() {
        let nexo_menu = b"menu_title: '<shift:-48><glyph:diamond_menu>'\nopen_command: menu\nsize: 54\nitems:\n  keys:\n    material: nexo-invisible_item\n    slots: [0, 1]\n    display_name: '&6Keys'\n    left_click_commands: ['[player] keys']\n";
        let ia_menu = b"menu_title: ':offset_-52: :diamond_menu:'\nsize: 54\nitems: {}\n";
        let bytes = zip(&[
            ("Nexo/DeluxeMenus/gui_menus/diamond.yml", nexo_menu),
            ("Nexo/Nexo/glyphs/exile/gui.yml", b"diamond_menu:\n  texture: exile:glyphs/diamond_menu.png\n  ascent: 31\n  height: 128\n"),
            ("Nexo/Nexo/pack/assets/exile/textures/glyphs/diamond_menu.png", &png(256, 256)),
            ("ItemsAdder/DeluxeMenus/gui_menus/diamond.yml", ia_menu),
            ("ItemsAdder/contents/glyphs/configs/ui.yml", b"info:\n  namespace: glyphs\nfont_images:\n  diamond_menu:\n    path: diamond_menu.png\n    scale_ratio: 256\n    y_position: 31\n"),
            ("ItemsAdder/contents/glyphs/resourcepack/assets/glyphs/textures/diamond_menu.png", &png(256, 256)),
            ("ItemsAdder/contents/glyphs/resourcepack/assets/glyphs/textures/icon.png", &png(16, 16)),
        ]);
        let got = import(&bytes, &[], &["diamond_menu".into()], None).unwrap();
        assert_eq!(got.flavour, "nexo");
        assert_eq!(got.menus.len(), 1);
        let m = &got.menus[0];
        assert_eq!((m.id.as_str(), m.title.as_str(), m.background.as_deref(), m.background_x, m.background_y), ("diamond", "", Some("diamond_menu_2"), -40, -18));
        assert_eq!(m.items[0].material, "nexo-invisible_item");
        assert!(got.warnings.is_empty(), "{:?}", got.warnings.iter().map(|w| w.code).collect::<Vec<_>>());
        // Drawn at the glyph's height, not the picture's.
        assert_eq!((got.textures[0].width, got.textures[0].height), (128, 128));

        let ia = import(&bytes, &[], &[], Some("itemsadder")).unwrap();
        assert_eq!((ia.flavour.as_str(), ia.menus[0].background_x, ia.textures.len()), ("itemsadder", -40, 1));
        assert_eq!(ia.textures[0].width, 256);
    }

    #[test]
    fn templates_without_menus_and_plugin_menus() {
        let bytes = zip(&[
            ("ItemsAdder/contents/gui/configs/ui.yml", b"info:\n  namespace: gui\nfont_images:\n  menu_template:\n    path: gui/menu_template\n    y_position: 78\n"),
            ("ItemsAdder/contents/gui/resourcepack/gui/textures/gui/menu_template.png", &png(256, 256)),
            ("zAuctionHouse/inventories/auction.yml", b"name: '&8Auction'\nsize: 27\nitems:\n  next:\n    type: NEXT\n    slot: 26\n    item:\n      material: ARROW\n      name: '&aNext'\n  list:\n    type: AUCTION\n    slots: [0-8]\n"),
            ("zAuctionHouse/patterns/back.yml", b"name: back\nsize: 54\nitems:\n  a:\n    slot: 1\n    item:\n      material: STONE\n"),
        ]);
        let got = import(&bytes, &[], &[], None).unwrap();
        assert_eq!(got.textures.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(), ["menu_template"]);
        assert_eq!(got.menus.len(), 1);
        let m = &got.menus[0];
        assert_eq!((m.title.as_str(), m.rows, m.items.len(), m.items[0].material.as_str(), m.items[0].slots.as_slice()), ("&8Auction", 3, 1, "minecraft:arrow", &[26][..]));
        let codes: Vec<_> = got.warnings.iter().map(|w| w.code).collect();
        assert_eq!(codes, ["importPluginMenu", "importActionsSkipped", "importItemsSkipped"]);
    }
}

/// Reads every zip in the folder named by `NX_GUIPACKS` and prints what came out;
/// `cargo test -p nx-import real_packs -- --ignored --nocapture`.
#[cfg(test)]
#[test]
#[ignore]
fn real_packs() {
    let Ok(dir) = std::env::var("NX_GUIPACKS") else { return };
    let mut files: Vec<_> = std::fs::read_dir(dir).unwrap().filter_map(Result::ok).map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "zip")).collect();
    files.sort();
    for path in files {
        let bytes = std::fs::read(&path).unwrap();
        for prefer in [None, Some("itemsadder"), Some("oraxen")] {
            let got = import(&bytes, &[], &[], prefer).unwrap();
            println!("\n{} [{:?} → {}]", path.file_name().unwrap().to_string_lossy(), prefer, got.flavour);
            for m in &got.menus {
                println!("  menu {} rows {} items {} title {:?} bg {:?} at ({}, {})", m.id, m.rows, m.items.len(), m.title, m.background, m.background_x, m.background_y);
            }
            for t in &got.textures {
                println!("  texture {} {}x{}", t.name, t.width, t.height);
            }
            for w in &got.warnings {
                println!("  warn {} {} {:?}", w.code, w.menu, w.detail.chars().take(80).collect::<String>());
            }
            for f in &got.failed {
                println!("  failed {f:?}");
            }
        }
    }
}
