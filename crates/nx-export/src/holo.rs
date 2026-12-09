//! Holograms for DecentHolograms: `plugins/DecentHolograms/holograms/<id>.yml`,
//! loaded with `/dh reload`. The layout matches what the plugin itself saves:
//! top-level settings, then `pages`, each with `lines` (`content` + `height`)
//! and `actions` keyed by click type (syntax from wiki.decentholograms.eu).
//! Line permissions are set by command after loading, see [`export`].

use crate::yaml::quote;
use crate::ExportFile;
use nx_ir::holo::{ajlb_board, placeholders, validate, ActionKind, Click, Hologram, Line, LineKind};
use nx_ir::Warning;
use serde::Serialize;
use std::collections::BTreeSet;
use std::fmt::Write;

pub const DIR: &str = "plugins/DecentHolograms/holograms";

#[derive(Serialize, Clone, Debug, Default)]
pub struct HoloExport {
    pub files: Vec<ExportFile>,
    pub warnings: Vec<Warning>,
    /// Commands to run on the server after copying the files, in order.
    pub commands: Vec<String>,
}

/// A number with at most three decimals and no trailing zeros (`16.632`, `120.5`, `48`).
fn num(n: f64) -> String {
    let s = format!("{:.3}", if n.is_finite() { n } else { 0.0 });
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "-0" { "0".into() } else { s.into() }
}

/// `minecraft:diamond_sword` → `DIAMOND_SWORD`.
fn material(id: &str) -> String {
    id.trim().trim_start_matches("minecraft:").to_ascii_uppercase()
}

pub fn content(line: &Line) -> String {
    match line.kind {
        LineKind::Text => line.text.clone(),
        LineKind::Icon => match line.model_data {
            Some(n) => format!("#ICON: {} {{CustomModelData:{n}}}", material(&line.material)),
            None => format!("#ICON: {}", material(&line.material)),
        },
        LineKind::Head => format!("#HEAD: PLAYER_HEAD ({})", line.skin.trim()),
        LineKind::SmallHead => format!("#SMALLHEAD: PLAYER_HEAD ({})", line.skin.trim()),
        LineKind::Entity => format!("#ENTITY: {}", material(&line.material)),
    }
}

fn click_key(c: Click) -> &'static str {
    match c {
        Click::Left => "LEFT",
        Click::Right => "RIGHT",
        Click::ShiftLeft => "SHIFT_LEFT",
        Click::ShiftRight => "SHIFT_RIGHT",
    }
}

fn action(h: &Hologram, kind: ActionKind, value: &str) -> String {
    let value = value.trim();
    match kind {
        ActionKind::Command => format!("COMMAND:/{}", value.trim_start_matches('/')),
        ActionKind::Console => format!("CONSOLE:{}", value.trim_start_matches('/')),
        ActionKind::Message => format!("MESSAGE:{value}"),
        ActionKind::NextPage => format!("NEXT_PAGE:{}", h.id),
        ActionKind::PrevPage => format!("PREV_PAGE:{}", h.id),
        ActionKind::Page => format!("PAGE:{}:{value}", h.id),
        ActionKind::Connect => format!("CONNECT:{value}"),
        ActionKind::Sound => format!("SOUND:{}", value.trim_start_matches("minecraft:").replace('.', "_").to_ascii_uppercase()),
    }
}

pub fn hologram_yaml(h: &Hologram) -> String {
    let mut y = String::new();
    let l = &h.location;
    let _ = writeln!(y, "location: {}", quote(&format!("{}:{}:{}:{}", l.world.trim(), num(l.x), num(l.y), num(l.z))));
    let _ = writeln!(y, "enabled: true");
    let _ = writeln!(y, "display-range: {}", h.display_range);
    let _ = writeln!(y, "update-range: {}", h.update_range);
    let _ = writeln!(y, "update-interval: {}", h.update_interval);
    let _ = writeln!(y, "facing: {}", num(h.facing));
    let _ = writeln!(y, "down-origin: {}", h.down_origin);
    let _ = writeln!(y, "pages:");
    for page in &h.pages {
        if page.lines.is_empty() {
            let _ = writeln!(y, "- lines: []");
        } else {
            let _ = writeln!(y, "- lines:");
            for line in &page.lines {
                let _ = writeln!(y, "  - content: {}", quote(&content(line)));
                let _ = writeln!(y, "    height: {}", num(line.height));
            }
        }
        if page.actions.is_empty() {
            let _ = writeln!(y, "  actions: {{}}");
            continue;
        }
        let _ = writeln!(y, "  actions:");
        for click in [Click::Left, Click::Right, Click::ShiftLeft, Click::ShiftRight] {
            let list: Vec<_> = page.actions.iter().filter(|a| a.click == click).collect();
            if list.is_empty() {
                continue;
            }
            let _ = writeln!(y, "    {}:", click_key(click));
            for a in list {
                let _ = writeln!(y, "    - {}", quote(&action(h, a.kind, &a.value)));
            }
        }
    }
    y
}

pub fn export(holograms: &[Hologram]) -> HoloExport {
    let mut out = HoloExport::default();
    let mut boards = BTreeSet::new();
    let mut other = false;
    for h in holograms {
        out.warnings.extend(validate(h));
        out.files.push(ExportFile { path: format!("{DIR}/{}.yml", h.id), content: hologram_yaml(h) });
        let texts = h.pages.iter().flat_map(|p| p.lines.iter().flat_map(|l| [l.text.as_str(), l.skin.as_str()]));
        for text in texts {
            for p in placeholders(text) {
                match ajlb_board(p) {
                    Some(board) => {
                        boards.insert(board.to_string());
                    }
                    None if p != "player_name" => other = true,
                    None => {}
                }
            }
        }
    }
    if other || !boards.is_empty() {
        out.warnings.push(Warning { code: "holoPlaceholders", menu: String::new(), item: None, detail: String::new() });
    }
    if !boards.is_empty() {
        let list = boards.iter().cloned().collect::<Vec<_>>().join(", ");
        out.warnings.push(Warning { code: "holoAjlb", menu: String::new(), item: None, detail: list });
    }
    out.commands.extend(boards.iter().map(|b| format!("/ajlb add {b}")));
    out.commands.push("/dh reload".into());
    // The file format of line permissions is not documented; the command is.
    for h in holograms {
        for (p, page) in h.pages.iter().enumerate() {
            for (l, line) in page.lines.iter().enumerate() {
                let perm = line.permission.trim();
                if !perm.is_empty() {
                    out.commands.push(format!("/dh lines setpermission {} {} {} {perm}", h.id, p + 1, l + 1));
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_decent_holograms_yaml() {
        let h: Hologram = serde_json::from_str(
            r#"{"id":"top_kills","location":{"world":"world_spawn","x":16.632,"y":120.5,"z":-63.85},
                "pages":[{"lines":[
                    {"text":"&6Top it's %ajlb_lb_statistic_player_kills_1_alltime_name%"},
                    {"kind":"icon","material":"minecraft:copper_ingot","modelData":17,"height":0.6},
                    {"kind":"head","skin":"%player_name%","height":0.75,"permission":"vip.see"}],
                  "actions":[{"click":"right","kind":"command","value":"/is create"},{"kind":"nextPage"}]},
                  {"lines":[{"text":"two"}]}]}"#,
        )
        .unwrap();
        let out = export(&[h]);
        assert_eq!(out.files[0].path, "plugins/DecentHolograms/holograms/top_kills.yml");
        let expected = "location: 'world_spawn:16.632:120.5:-63.85'
enabled: true
display-range: 48
update-range: 48
update-interval: 20
facing: 0
down-origin: false
pages:
- lines:
  - content: '&6Top it''s %ajlb_lb_statistic_player_kills_1_alltime_name%'
    height: 0.3
  - content: '#ICON: COPPER_INGOT {CustomModelData:17}'
    height: 0.6
  - content: '#HEAD: PLAYER_HEAD (%player_name%)'
    height: 0.75
  actions:
    LEFT:
    - 'NEXT_PAGE:top_kills'
    RIGHT:
    - 'COMMAND:/is create'
- lines:
  - content: 'two'
    height: 0.3
  actions: {}
";
        assert_eq!(out.files[0].content, expected);
        assert_eq!(out.commands, ["/ajlb add statistic_player_kills", "/dh reload", "/dh lines setpermission top_kills 1 3 vip.see"]);
        let codes: Vec<_> = out.warnings.iter().map(|w| w.code).collect();
        assert_eq!(codes, ["holoPlaceholders", "holoAjlb"]);
    }
}
