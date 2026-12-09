//! Turns a Minecraft client jar into what the editor needs to show items:
//! the list of items with their names and one image holding every icon.
//!
//! The game's assets cannot be shipped with the program, so they are read from
//! the user's own copy of the game. Icons are drawn from the same model and
//! texture files the game uses.
//!
//! Models the game renders in code are rebuilt by hand for chests, heads,
//! shulker boxes and beds. The rest (banners, shields, the dragon head, …) get a
//! block with the model's particle texture and are marked [`Item::approx`].

mod font;
mod jar;
mod model;
mod render;
mod special;

pub use font::{Fonts, GlyphInfo, Title};
pub use jar::Jar;

use model::{Assets, Look};
use render::Canvas;
use serde::Serialize;
use std::collections::HashMap;

/// Icons per atlas row.
pub const COLUMNS: u32 = 32;

#[derive(thiserror::Error, Debug, PartialEq, Eq)]
pub enum Error {
    #[error("not a jar (zip) file")]
    NotAJar,
    #[error("no Minecraft item models in this jar")]
    NoItems,
    #[error("icon size must be between 16 and 64")]
    BadSize,
    #[error("the pack defines no characters in the default font")]
    NoFont,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    /// Without the `minecraft:` prefix.
    pub id: String,
    /// English name from the game's language file.
    pub name: String,
    pub block: bool,
    /// The icon is a stand-in, not what the game shows.
    pub approx: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Atlas {
    /// Game version the jar reports, empty when it does not.
    pub version: String,
    /// Side of one icon in pixels.
    pub icon: u32,
    pub columns: u32,
    /// In atlas order: item `i` is at column `i % columns`, row `i / columns`.
    pub items: Vec<Item>,
    #[serde(skip)]
    pub width: u32,
    #[serde(skip)]
    pub height: u32,
    #[serde(skip)]
    pub rgba: Vec<u8>,
}

impl Atlas {
    pub fn png(&self) -> Vec<u8> {
        nx_pixel::encode_png(self.width, self.height, &self.rgba).unwrap_or_default()
    }
}

/// Draws one item; `None` when nothing visible comes out (air, broken models).
fn draw(assets: &mut Assets, look: &Look, size: u32) -> Option<(Canvas, bool)> {
    let mut canvas = Canvas::new(size);
    let mut approx = false;
    for layer in &look.layers {
        let Some(mut model) = assets.model(&layer.model) else { continue };
        if model.generated {
            for index in 0.. {
                let Some(id) = model.texture(&format!("#layer{index}")).map(str::to_string) else { break };
                if let Some(image) = assets.texture(&id) {
                    canvas.flat(&image, layer.tints.get(index).copied().flatten());
                }
            }
            continue;
        }
        if model.elements.is_empty() {
            approx = model.stand_in();
        }
        let tint = |index: i32| usize::try_from(index).ok().and_then(|i| layer.tints.get(i).copied().flatten());
        canvas.solid(&model.elements, &model.gui, !model.front_lit, |key| assets.texture(model.texture(key)?), tint);
    }
    if let Some(special) = &look.special {
        if let Some(mut model) = assets.model(&special.base) {
            match special::build(assets, special) {
                Some(elements) => model.elements = elements,
                None => approx = model.stand_in(),
            }
            canvas.solid(&model.elements, &model.gui, true, |key| assets.texture(model.texture(key)?), |_| None);
        }
    }
    (!canvas.is_blank()).then_some((canvas, approx))
}

/// Reads the jar and renders every item at `icon`×`icon` pixels.
pub fn build(jar: &[u8], icon: u32) -> Result<Atlas, Error> {
    if !(16..=64).contains(&icon) {
        return Err(Error::BadSize);
    }
    let jar = Jar::open(jar)?;
    let mut assets = Assets::new(&jar);

    let names: HashMap<String, String> = assets.json("assets/minecraft/lang/en_us.json").and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
    let version = assets.json("version.json").and_then(|v| Some(v.get("id")?.as_str()?.to_string())).unwrap_or_default();

    // 1.21.4+ lists items in `items/`; older versions only have `models/item/`,
    // which also holds helper models, so those are filtered by having a name.
    let ids_in = |dir: &str| -> Vec<&str> {
        jar.names().filter_map(|n| n.strip_prefix(dir)?.strip_suffix(".json")).filter(|id| !id.contains('/')).collect()
    };
    let modern = ids_in("assets/minecraft/items/");
    let legacy = if modern.is_empty() { ids_in("assets/minecraft/models/item/") } else { Vec::new() };

    let mut items = Vec::new();
    let mut icons = Vec::new();
    for id in modern.iter().chain(&legacy) {
        let (item_name, block_name) = (names.get(&format!("item.minecraft.{id}")), names.get(&format!("block.minecraft.{id}")));
        if modern.is_empty() && item_name.is_none() && block_name.is_none() {
            continue;
        }
        let look = if modern.is_empty() { assets.legacy_item(id) } else { assets.item(id) };
        let Some((canvas, approx)) = draw(&mut assets, &look, icon) else { continue };
        items.push(Item {
            id: id.to_string(),
            name: item_name.or(block_name).cloned().unwrap_or_else(|| id.to_string()),
            block: item_name.is_none() && block_name.is_some(),
            approx,
        });
        icons.push(canvas.rgba);
    }
    if items.is_empty() {
        return Err(Error::NoItems);
    }

    let rows = (items.len() as u32).div_ceil(COLUMNS);
    let (width, height) = (COLUMNS * icon, rows * icon);
    let mut rgba = vec![0u8; (width * height * 4) as usize];
    let row_bytes = (icon * 4) as usize;
    for (i, pixels) in icons.iter().enumerate() {
        let (left, top) = ((i as u32 % COLUMNS * icon) as usize, (i as u32 / COLUMNS * icon) as usize);
        for y in 0..icon as usize {
            let at = ((top + y) * width as usize + left) * 4;
            rgba[at..at + row_bytes].copy_from_slice(&pixels[y * row_bytes..(y + 1) * row_bytes]);
        }
    }
    Ok(Atlas { version, icon, columns: COLUMNS, items, width, height, rgba })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jar::tests::zip;

    fn png(pixels: &[[u8; 4]], w: u32) -> Vec<u8> {
        nx_pixel::encode_png(w, pixels.len() as u32 / w, &pixels.concat()).unwrap()
    }

    fn icon(atlas: &Atlas, index: usize) -> Vec<&[u8]> {
        let (left, top) = (index as u32 % atlas.columns * atlas.icon, index as u32 / atlas.columns * atlas.icon);
        (0..atlas.icon).flat_map(|y| (0..atlas.icon).map(move |x| (x, y))).map(|(x, y)| &atlas.rgba[(((top + y) * atlas.width + left + x) * 4) as usize..][..4]).collect()
    }

    const BLOCK: &str = r#"{"gui_light":"side","display":{"gui":{"rotation":[30,225,0],"translation":[0,0,0],"scale":[0.625,0.625,0.625]}}}"#;
    const CUBE: &str = r##"{"parent":"block/block","elements":[{"from":[0,0,0],"to":[16,16,16],"faces":{
        "down":{"texture":"#all"},"up":{"texture":"#all","tintindex":0},"north":{"texture":"#all"},
        "south":{"texture":"#all"},"west":{"texture":"#all"},"east":{"texture":"#all"}}}]}"##;

    fn modern_jar() -> Vec<u8> {
        let grey = png(&[[200, 200, 200, 255]], 1);
        let gem = png(&[[10, 20, 30, 255], [0, 0, 0, 0], [0, 0, 0, 0], [10, 20, 30, 255]], 2);
        zip(&[
            ("version.json", br#"{"id":"1.21.8","name":"1.21.8"}"#),
            ("assets/minecraft/lang/en_us.json", br#"{"item.minecraft.gem":"Gem","block.minecraft.lawn":"Lawn","block.minecraft.crate":"Crate"}"#),
            ("assets/minecraft/items/gem.json", br#"{"model":{"type":"minecraft:model","model":"minecraft:item/gem"}}"#),
            (
                "assets/minecraft/items/lawn.json",
                br#"{"model":{"type":"minecraft:model","model":"minecraft:block/lawn","tints":[{"type":"minecraft:constant","value":-16711936}]}}"#,
            ),
            ("assets/minecraft/items/crate.json", br#"{"model":{"type":"minecraft:special","base":"minecraft:item/crate","model":{"type":"minecraft:chest"}}}"#),
            ("assets/minecraft/items/air.json", br#"{"model":{"type":"minecraft:model","model":"minecraft:item/air"}}"#),
            (
                "assets/minecraft/items/rod.json",
                br#"{"model":{"type":"minecraft:condition","property":"minecraft:fishing_rod/cast","on_true":{"type":"minecraft:model","model":"minecraft:item/missing"},"on_false":{"type":"minecraft:model","model":"minecraft:item/gem"}}}"#,
            ),
            ("assets/minecraft/models/item/generated.json", br#"{"parent":"builtin/generated","gui_light":"front"}"#),
            ("assets/minecraft/models/item/gem.json", br#"{"parent":"minecraft:item/generated","textures":{"layer0":"minecraft:item/gem"}}"#),
            ("assets/minecraft/models/item/air.json", br#"{"parent":"minecraft:item/generated"}"#),
            ("assets/minecraft/models/item/crate.json", br#"{"parent":"builtin/entity","textures":{"particle":"minecraft:block/grey"}}"#),
            ("assets/minecraft/models/block/block.json", BLOCK.as_bytes()),
            ("assets/minecraft/models/block/cube.json", CUBE.as_bytes()),
            ("assets/minecraft/models/block/lawn.json", br#"{"parent":"minecraft:block/cube","textures":{"all":"minecraft:block/grey"}}"#),
            ("assets/minecraft/textures/item/gem.png", &gem),
            ("assets/minecraft/textures/block/grey.png", &grey),
        ])
    }

    #[test]
    fn lists_names_and_draws_items() {
        let atlas = build(&modern_jar(), 16).unwrap();
        assert_eq!(atlas.version, "1.21.8");
        assert_eq!((atlas.width, atlas.height, atlas.columns), (16 * COLUMNS, 16, COLUMNS));
        // `air` draws nothing and is left out; `rod` has no name and falls back to its id.
        let listed: Vec<(&str, &str, bool, bool)> = atlas.items.iter().map(|i| (i.id.as_str(), i.name.as_str(), i.block, i.approx)).collect();
        assert_eq!(listed, [("crate", "Crate", true, true), ("gem", "Gem", false, false), ("lawn", "Lawn", true, false), ("rod", "rod", false, false)]);

        // Flat item: the 2×2 texture scaled up, untouched colours.
        let gem = icon(&atlas, 1);
        assert_eq!((gem[0], gem[15], gem[255]), (&[10, 20, 30, 255][..], &[0, 0, 0, 0][..], &[10, 20, 30, 255][..]));
        // The condition picks the resting state, which is the same sprite.
        assert_eq!(icon(&atlas, 3), gem);

        // Block: tinted top (green), shaded untinted sides, empty corners.
        let lawn = icon(&atlas, 2);
        assert_eq!(lawn[4 * 16 + 8], [0, 200, 0, 255]);
        assert_eq!(lawn[10 * 16 + 4], [160, 160, 160, 255]);
        assert_eq!(lawn[10 * 16 + 11], [120, 120, 120, 255]);
        assert_eq!(lawn[0][3], 0);
        // Stand-in for a model drawn in code: same shape, particle texture, no tint.
        assert_eq!(icon(&atlas, 0)[4 * 16 + 8], [200, 200, 200, 255]);
        assert!(atlas.png().starts_with(b"\x89PNG"));
    }

    #[test]
    fn older_jars_list_named_item_models() {
        let grey = png(&[[200, 200, 200, 255]], 1);
        let jar = zip(&[
            ("assets/minecraft/lang/en_us.json", br#"{"item.minecraft.gem":"Gem"}"#),
            ("assets/minecraft/models/item/generated.json", br#"{"parent":"builtin/generated"}"#),
            ("assets/minecraft/models/item/gem.json", br#"{"parent":"item/generated","textures":{"layer0":"item/gem"}}"#),
            ("assets/minecraft/models/item/gem_helper.json", br#"{"parent":"item/generated","textures":{"layer0":"item/gem"}}"#),
            ("assets/minecraft/textures/item/gem.png", &grey),
        ]);
        let atlas = build(&jar, 32).unwrap();
        assert_eq!(atlas.items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), ["gem"]);
        assert_eq!((atlas.version.as_str(), atlas.icon, atlas.height), ("", 32, 32));
    }

    #[test]
    fn bad_input_is_an_error() {
        assert_eq!(build(b"nope", 48).unwrap_err(), Error::NotAJar);
        assert_eq!(build(&zip(&[("readme.txt", b"hi")]), 48).unwrap_err(), Error::NoItems);
        assert_eq!(build(&modern_jar(), 8).unwrap_err(), Error::BadSize);
    }

    /// `NX_TEST_JAR=<client.jar> NX_TEST_OUT=<atlas.png> cargo test -p nx-mcassets -- --ignored --nocapture`
    #[test]
    #[ignore = "needs a real client jar"]
    fn real_jar() {
        let jar = std::fs::read(std::env::var("NX_TEST_JAR").unwrap()).unwrap();
        let started = std::time::Instant::now();
        let atlas = build(&jar, 48).unwrap();
        let approx: Vec<&str> = atlas.items.iter().filter(|i| i.approx).map(|i| i.id.as_str()).collect();
        println!("{} · {} items in {:?} · {}×{}", atlas.version, atlas.items.len(), started.elapsed(), atlas.width, atlas.height);
        println!("{} stand-ins: {}", approx.len(), approx.join(" "));
        for id in ["chest", "ender_chest", "player_head", "zombie_head", "creeper_head", "piglin_head", "red_shulker_box", "red_bed", "furnace"] {
            println!("{id}: #{:?}", atlas.items.iter().position(|i| i.id == id));
        }
        if let Ok(out) = std::env::var("NX_TEST_OUT") {
            std::fs::write(out, atlas.png()).unwrap();
        }
    }
}
