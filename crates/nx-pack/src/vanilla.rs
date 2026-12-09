//! A standalone resource pack: the glyphs live in the default font, so the
//! characters work in any plugin's plain-text title.

use crate::{Glyph, Pack, PackSettings, Sign, GLYPH_ASCENT, TITLE_X};
use nx_ir::Warning;

/// Languages whose "Inventory" label the pack blanks out when a background covers it.
pub(crate) const LABEL_LANGUAGES: [&str; 12] = ["en_us", "en_gb", "ru_ru", "uk_ua", "be_by", "kk_kz", "de_de", "fr_fr", "es_es", "pl_pl", "pt_br", "zh_cn"];

/// End of the Unicode private use area we allocate characters from.
const LAST_CODEPOINT: u32 = 0xF8FF;

/// `"1.21.4"` → `(21, 4)`; missing or unreadable parts count as 0.
pub fn mc_version(version: &str) -> (u32, u32) {
    let mut parts = version.split('.').skip(1).map(|p| p.parse::<u32>().unwrap_or(0));
    (parts.next().unwrap_or(0), parts.next().unwrap_or(0))
}

/// `pack_format` for a Java Edition version; unknown newer versions get the newest known value.
pub fn pack_format(version: &str) -> u32 {
    match mc_version(version) {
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

/// Writes the pack files and returns the title prefix for each glyph.
///
/// Characters: `codepoint_start` is the shared −8 shift, then each glyph takes two
/// (the image and its own shift back).
pub(crate) fn render(settings: &PackSettings, glyphs: &[Glyph], signs: &[Sign], pack: &mut Pack) -> Vec<String> {
    let shift = settings.codepoint_start;
    let image = |g: &Glyph| shift + g.index as u32 * 2 - 1;
    let back = |g: &Glyph| shift + g.index as u32 * 2;
    if shift + glyphs.len() as u32 * 2 > LAST_CODEPOINT {
        pack.warnings.push(Warning { code: "outOfCodepoints", menu: String::new(), item: None, detail: String::new() });
        return Vec::new();
    }

    // A symbol keeps its character for good, so one that would collide is left out.
    let taken = shift..=shift + glyphs.len() as u32 * 2;
    let mut used = std::collections::BTreeSet::new();
    let signs: Vec<&Sign> = signs
        .iter()
        .filter(|s| {
            let ok = !taken.contains(&s.codepoint) && (0xE000..=LAST_CODEPOINT).contains(&s.codepoint) && used.insert(s.codepoint);
            if !ok {
                pack.warnings.push(Warning { code: "symbolCodepoint", menu: String::new(), item: None, detail: s.name.clone() });
            }
            ok
        })
        .collect();

    let mut advances = vec![format!("\"{}\": {}", escape(shift), -TITLE_X)];
    advances.extend(glyphs.iter().map(|g| format!("\"{}\": {}", escape(back(g)), g.back)));
    let mut providers = vec![format!("    {{ \"type\": \"space\", \"advances\": {{ {} }} }}", advances.join(", "))];
    providers.extend(glyphs.iter().map(|g| {
        format!(
            "    {{ \"type\": \"bitmap\", \"file\": \"{}:font/gui_{}.png\", \"ascent\": {GLYPH_ASCENT}, \"height\": {}, \"chars\": [\"{}\"] }}",
            settings.namespace,
            g.index,
            g.height,
            escape(image(g))
        )
    }));
    providers.extend(signs.iter().map(|s| {
        format!(
            "    {{ \"type\": \"bitmap\", \"file\": \"{}:font/{}.png\", \"ascent\": {}, \"height\": {}, \"chars\": [\"{}\"] }}",
            settings.namespace,
            s.file,
            s.ascent,
            s.height,
            escape(s.codepoint)
        )
    }));
    let font = format!("{{\n  \"providers\": [\n{}\n  ]\n}}\n", providers.join(",\n"));
    let description = if settings.name.is_empty() { "UI White".to_string() } else { format!("{} · UI White", settings.name) };
    let mcmeta = format!(
        "{{\n  \"pack\": {{\n    \"pack_format\": {},\n    \"description\": {}\n  }}\n}}\n",
        pack_format(&settings.mc_version),
        json_string(&description)
    );

    pack.zip_name = "resourcepack.zip";
    pack.files.push(("pack.mcmeta".into(), mcmeta.into_bytes()));
    // "Force Unicode Font" swaps the default font for this one: it needs the same characters.
    pack.files.push(("assets/minecraft/font/default.json".into(), font.clone().into_bytes()));
    pack.files.push(("assets/minecraft/font/uniform.json".into(), font.into_bytes()));
    if glyphs.iter().any(|g| g.covers_label) {
        // The game writes "Inventory" over the lower part of a chest; with a picture there
        // it only gets in the way. Language files merge key by key, so this one line is all
        // that changes, but it changes for every chest on the server.
        for lang in LABEL_LANGUAGES {
            pack.files.push((format!("assets/minecraft/lang/{lang}.json"), b"{\n  \"container.inventory\": \"\"\n}\n".to_vec()));
        }
        pack.warnings.push(Warning { code: "inventoryLabelHidden", menu: String::new(), item: None, detail: String::new() });
    }
    for g in glyphs {
        pack.files.push((format!("assets/{}/textures/font/gui_{}.png", settings.namespace, g.index), g.png.clone()));
    }

    for s in &signs {
        pack.files.push((format!("assets/{}/textures/font/{}.png", settings.namespace, s.file), s.png.clone()));
        pack.symbols.insert(s.name.clone(), char::from_u32(s.codepoint).unwrap_or(' ').to_string());
    }

    let ch = |cp: u32| char::from_u32(cp).unwrap_or(' ');
    glyphs.iter().map(|g| format!("{}{}{}", ch(shift), ch(image(g)), ch(back(g)))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{image, menu, settings};
    use crate::{build, Delivery, Texture};

    #[test]
    fn pack_formats() {
        for (version, format) in [("1.20.1", 15), ("1.20.4", 22), ("1.20.6", 32), ("1.21.1", 34), ("1.21.4", 46), ("1.21.8", 64), ("1.22", 64), ("1.21", 34)] {
            assert_eq!(pack_format(version), format, "{version}");
        }
    }

    #[test]
    fn builds_font_titles_and_files() {
        let (full, trimmed) = (image(176, 166, 176), image(200, 100, 150));
        let textures = [
            Texture { name: "Chest", width: 176, height: 166, rgba: &full },
            Texture { name: "Wide", width: 200, height: 100, rgba: &trimmed },
        ];
        let menus = [menu("a", Some("Chest")), menu("b", Some("Wide")), menu("c", Some("Chest")), menu("d", None)];
        let pack = build(Delivery::Vanilla, &settings(), &menus, &textures, &[]);

        // "Wide" leaves 26 columns of the window see-through (less 6 pixels of the rounded
        // corner); "Chest" reaches the "Inventory" label, so the pack blanks it out.
        let warnings: Vec<(&str, &str)> = pack.warnings.iter().map(|w| (w.code, w.detail.as_str())).collect();
        assert_eq!(warnings, [("textureSeeThrough", "Wide: 2594"), ("inventoryLabelHidden", "")]);
        assert!(pack.configs.is_empty());
        assert_eq!(pack.zip_name, "resourcepack.zip");
        let paths: Vec<&str> = pack.files.iter().map(|f| f.0.as_str()).collect();
        assert_eq!(paths[..3], ["pack.mcmeta", "assets/minecraft/font/default.json", "assets/minecraft/font/uniform.json"]);
        assert_eq!(paths[3], "assets/minecraft/lang/en_us.json");
        assert!(paths.contains(&"assets/minecraft/lang/ru_ru.json"));
        assert_eq!(paths[paths.len() - 2..], ["assets/daily/textures/font/gui_1.png", "assets/daily/textures/font/gui_2.png"]);
        assert_eq!(pack.files[1].1, pack.files[2].1, "uniform mirrors default");
        assert_eq!(String::from_utf8_lossy(&pack.files[3].1), "{\n  \"container.inventory\": \"\"\n}\n");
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

        let gui_1 = &pack.files[pack.files.len() - 2].1;
        let (w, h, pixels) = nx_pixel::decode_png(gui_1).unwrap();
        assert_eq!((w, h, pixels), (176, 166, full));
        assert!(pack.zip().unwrap().starts_with(b"PK"));
    }

    #[test]
    fn running_out_of_characters_is_reported() {
        let full = image(20, 20, 20);
        let textures = [Texture { name: "bg", width: 20, height: 20, rgba: &full }];
        let mut s = settings();
        s.codepoint_start = LAST_CODEPOINT - 1;
        let pack = build(Delivery::Vanilla, &s, &[menu("a", Some("bg"))], &textures, &[]);
        assert_eq!(pack.warnings[0].code, "outOfCodepoints");
        assert!(pack.files.is_empty() && pack.titles.is_empty());
    }
}

#[cfg(test)]
mod symbol_tests {
    use crate::tests::{image, menu, settings};
    use crate::{build, Delivery, Symbol, Texture};

    fn symbol<'a>(name: &'a str, width: u32, height: u32, rgba: &'a [u8], codepoint: u32) -> Symbol<'a> {
        Symbol { texture: Texture { name, width, height, rgba }, codepoint }
    }

    #[test]
    fn symbols_join_the_font_without_any_menu() {
        let (tag, tall, blank) = (image(20, 9, 20), image(16, 16, 16), image(8, 8, 0));
        let symbols = [
            symbol("tag vip", 20, 9, &tag, 0xE800),
            symbol("coin", 16, 16, &tall, 0xE801),
            symbol("blank", 8, 8, &blank, 0xE802),
            symbol("clash", 20, 9, &tag, 0xE800),
            symbol("low", 20, 9, &tag, 0xE000),
        ];
        let pack = build(Delivery::Vanilla, &settings(), &[menu("a", None)], &[], &symbols);

        assert_eq!(pack.warnings.iter().map(|w| (w.code, w.detail.as_str())).collect::<Vec<_>>(), [("symbolEmpty", "blank"), ("symbolCodepoint", "clash"), ("symbolCodepoint", "low")]);
        assert_eq!(pack.symbols["tag vip"], "\u{E800}");
        assert_eq!(pack.symbols["coin"], "\u{E801}");
        assert_eq!(pack.symbols.len(), 2);
        let font = String::from_utf8_lossy(&pack.files[1].1).into_owned();
        // 9 px sits one pixel above the capitals and one below; 16 px is centred on them.
        assert!(font.contains("{ \"type\": \"bitmap\", \"file\": \"daily:font/sym_e800.png\", \"ascent\": 8, \"height\": 9, \"chars\": [\"\\uE800\"] }"), "{font}");
        assert!(font.contains("\"file\": \"daily:font/sym_e801.png\", \"ascent\": 11, \"height\": 16"), "{font}");
        assert!(pack.files.iter().any(|f| f.0 == "assets/daily/textures/font/sym_e801.png"));
        assert!(pack.titles.is_empty() && pack.zip().is_some());
    }

    #[test]
    fn pack_plugins_get_symbol_definitions() {
        let tag = image(20, 9, 20);
        let symbols = [symbol("tag vip", 20, 9, &tag, 0xE800)];
        for (delivery, placeholder, needle) in [
            (Delivery::Nexo, "%nexo_daily_sym_e800%", "daily_sym_e800:\n  texture: daily:ui/sym_e800\n  ascent: 8\n  height: 9\n"),
            (Delivery::Oraxen, "%oraxen_daily_sym_e800%", "daily_sym_e800:\n  texture: daily/sym_e800\n  ascent: 8\n  height: 9\n"),
            (Delivery::ItemsAdder, "%img_daily_sym_e800%", "  daily_sym_e800:\n    path: font/sym_e800.png\n    scale_ratio: 9\n    y_position: 8\n"),
        ] {
            let pack = build(delivery, &settings(), &[], &[], &symbols);
            assert_eq!(pack.symbols["tag vip"], placeholder);
            assert!(String::from_utf8_lossy(&pack.files[0].1).contains(needle), "{}", String::from_utf8_lossy(&pack.files[0].1));
            assert_eq!(pack.files.len(), 2);
        }
    }
}
