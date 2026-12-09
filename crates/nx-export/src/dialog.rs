//! Dialogs as a vanilla data pack (Java 1.21.6+): `data/<ns>/dialog/<id>.json`,
//! plus the dialog tags for the quick-actions key and the pause menu.
//!
//! Field names follow the Minecraft Wiki's Dialog page. The game treats a data
//! pack with dialogs as experimental: it loads on server start, not on /reload.

use crate::ExportFile;
use nx_ir::dialog::{validate, ActionKind, AfterAction, BodyKind, Button, Dialog, DialogKind, Input, InputKind};
use nx_ir::Warning;
use serde::Serialize;
use serde_json::{json, Map, Value};

#[derive(Serialize, Clone, Debug, Default)]
pub struct DialogExport {
    /// Paths inside the data pack.
    pub files: Vec<ExportFile>,
    pub warnings: Vec<Warning>,
    /// Ready-to-type command that opens each dialog, by id.
    pub commands: std::collections::BTreeMap<String, String>,
}

fn info(code: &'static str, detail: String) -> Warning {
    Warning { code, menu: String::new(), item: None, detail }
}

/// `(minor, patch)` of a `1.x.y` version.
fn version(v: &str) -> (u32, u32) {
    let mut parts = v.split('.').skip(1).map(|p| p.parse().unwrap_or(0));
    (parts.next().unwrap_or(0), parts.next().unwrap_or(0))
}

fn pack_mcmeta(mc_version: &str, description: &str) -> String {
    let pack = match version(mc_version) {
        (21, 6) => json!({ "pack_format": 80, "description": description }),
        (21, 9 | 10) => json!({ "min_format": [88, 0], "max_format": [88, 0], "description": description }),
        (21, 11..) | (22.., _) => json!({ "min_format": [94, 1], "max_format": [94, 1], "description": description }),
        _ => json!({ "pack_format": 81, "description": description }),
    };
    format!("{}\n", serde_json::to_string_pretty(&json!({ "pack": pack })).unwrap_or_default())
}

const COLORS: [&str; 16] = [
    "black", "dark_blue", "dark_green", "dark_aqua", "dark_red", "dark_purple", "gold", "gray", "dark_gray", "blue", "green", "aqua", "red",
    "light_purple", "yellow", "white",
];

#[derive(Clone, Default, PartialEq)]
struct Style {
    color: Option<String>,
    bold: bool,
    italic: bool,
    underlined: bool,
    strikethrough: bool,
    obfuscated: bool,
}

/// `&` colour codes (and `&#RRGGBB`) as a JSON text component.
pub fn text_component(s: &str) -> Value {
    let mut parts: Vec<(Style, String)> = Vec::new();
    let mut style = Style::default();
    let mut text = String::new();
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0;
    let flush = |style: &Style, text: &mut String, parts: &mut Vec<(Style, String)>| {
        if !text.is_empty() {
            parts.push((style.clone(), std::mem::take(text)));
        }
    };
    while i < chars.len() {
        let c = chars[i];
        if (c == '&' || c == '§') && i + 1 < chars.len() {
            let code = chars[i + 1].to_ascii_lowercase();
            if code == '#' && i + 8 <= chars.len() && chars[i + 2..i + 8].iter().all(|c| c.is_ascii_hexdigit()) {
                flush(&style, &mut text, &mut parts);
                style = Style { color: Some(format!("#{}", chars[i + 2..i + 8].iter().collect::<String>().to_uppercase())), ..Style::default() };
                i += 8;
                continue;
            }
            let next = if let Some(n) = code.to_digit(16) {
                Some(Style { color: Some(COLORS[n as usize].to_string()), ..Style::default() })
            } else {
                let mut s = style.clone();
                match code {
                    'l' => s.bold = true,
                    'o' => s.italic = true,
                    'n' => s.underlined = true,
                    'm' => s.strikethrough = true,
                    'k' => s.obfuscated = true,
                    'r' => s = Style::default(),
                    _ => {
                        text.push(c);
                        i += 1;
                        continue;
                    }
                }
                Some(s)
            };
            flush(&style, &mut text, &mut parts);
            style = next.unwrap_or_default();
            i += 2;
            continue;
        }
        text.push(c);
        i += 1;
    }
    flush(&style, &mut text, &mut parts);

    let component = |(s, t): &(Style, String)| -> Value {
        if *s == Style::default() {
            return Value::String(t.clone());
        }
        let mut m = Map::new();
        m.insert("text".into(), json!(t));
        if let Some(c) = &s.color {
            m.insert("color".into(), json!(c));
        }
        for (key, on) in [("bold", s.bold), ("italic", s.italic), ("underlined", s.underlined), ("strikethrough", s.strikethrough), ("obfuscated", s.obfuscated)] {
            if on {
                m.insert(key.into(), json!(true));
            }
        }
        Value::Object(m)
    };
    match parts.as_slice() {
        [] => json!(""),
        [one] => component(one),
        // A plain first element keeps the parts' styles from running into each other.
        many => Value::Array(std::iter::once(json!("")).chain(many.iter().map(component)).collect()),
    }
}

fn button(b: &Button, ns: &str) -> Value {
    let mut m = Map::new();
    m.insert("label".into(), text_component(&b.label));
    if !b.tooltip.trim().is_empty() {
        m.insert("tooltip".into(), text_component(&b.tooltip));
    }
    if b.width != 150 {
        m.insert("width".into(), json!(b.width.clamp(1, 1024)));
    }
    let command = b.value.trim().trim_start_matches('/');
    let action = match b.action {
        ActionKind::None => None,
        ActionKind::Command if command.contains("$(") => Some(json!({ "type": "dynamic/run_command", "template": command })),
        ActionKind::Command => Some(json!({ "type": "run_command", "command": command })),
        ActionKind::Suggest => Some(json!({ "type": "suggest_command", "command": b.value })),
        ActionKind::Url => Some(json!({ "type": "open_url", "url": b.value.trim() })),
        ActionKind::Copy => Some(json!({ "type": "copy_to_clipboard", "value": b.value })),
        ActionKind::Dialog => Some(json!({ "type": "show_dialog", "dialog": format!("{ns}:{}", b.value) })),
    };
    if let Some(a) = action {
        m.insert("action".into(), a);
    }
    Value::Object(m)
}

/// Floats the way a person typed them: `5`, not `5.0`.
fn number(f: f32) -> Value {
    if f.fract() == 0.0 && f.abs() < 1e9 {
        json!(f as i64)
    } else {
        json!(f)
    }
}

fn input(i: &Input) -> Value {
    let mut m = Map::new();
    let mut put = |k: &str, v: Value| {
        m.insert(k.into(), v);
    };
    put("key", json!(i.key));
    put("label", text_component(&i.label));
    let width = json!(i.width.clamp(1, 1024));
    match i.kind {
        InputKind::Text => {
            put("type", json!("minecraft:text"));
            put("width", width);
            if !i.label_visible {
                put("label_visible", json!(false));
            }
            if !i.initial.is_empty() {
                put("initial", json!(i.initial));
            }
            put("max_length", json!(i.max_length.max(1)));
            if i.lines > 1 {
                // Vanilla lines are 9 GUI pixels plus the box's padding.
                put("multiline", json!({ "max_lines": i.lines, "height": (i.lines * 9 + 8).min(512) }));
            }
        }
        InputKind::Toggle => {
            put("type", json!("minecraft:boolean"));
            put("initial", json!(i.initial == "true"));
            put("on_true", json!(i.on_true));
            put("on_false", json!(i.on_false));
        }
        InputKind::Choice => {
            put("type", json!("minecraft:single_option"));
            put("width", width);
            if !i.label_visible {
                put("label_visible", json!(false));
            }
            let first = i.options.iter().position(|o| o.initial);
            let options: Vec<Value> = i
                .options
                .iter()
                .enumerate()
                .map(|(n, o)| {
                    let mut v = json!({ "id": o.id, "display": text_component(if o.display.is_empty() { &o.id } else { &o.display }) });
                    if Some(n) == first {
                        v["initial"] = json!(true);
                    }
                    v
                })
                .collect();
            put("options", Value::Array(options));
        }
        InputKind::Range => {
            put("type", json!("minecraft:number_range"));
            put("width", width);
            put("start", number(i.start));
            put("end", number(i.end));
            if i.step > 0.0 {
                put("step", number(i.step));
            }
            if let Ok(v) = i.initial.trim().parse::<f32>() {
                put("initial", number(v.clamp(i.start.min(i.end), i.end.max(i.start))));
            }
        }
    }
    Value::Object(m)
}

fn dialog_json(d: &Dialog, ns: &str) -> Value {
    let mut m = Map::new();
    let kind = match d.kind {
        DialogKind::Notice => "minecraft:notice",
        DialogKind::Confirmation => "minecraft:confirmation",
        DialogKind::MultiAction => "minecraft:multi_action",
        DialogKind::List => "minecraft:dialog_list",
    };
    m.insert("type".into(), json!(kind));
    m.insert("title".into(), text_component(&d.title));
    if !d.external_title.trim().is_empty() {
        m.insert("external_title".into(), text_component(&d.external_title));
    }
    let body: Vec<Value> = d
        .body
        .iter()
        .map(|b| match b.kind {
            BodyKind::Text => json!({ "type": "minecraft:plain_message", "contents": text_component(&b.text), "width": b.width.clamp(1, 1024) }),
            BodyKind::Item => {
                let mut v = json!({ "type": "minecraft:item", "item": { "id": b.material, "count": b.count.clamp(1, 99) } });
                if !b.text.trim().is_empty() {
                    v["description"] = json!({ "contents": text_component(&b.text), "width": b.width.clamp(1, 1024) });
                }
                v
            }
        })
        .collect();
    if !body.is_empty() {
        m.insert("body".into(), Value::Array(body));
    }
    if !d.inputs.is_empty() {
        m.insert("inputs".into(), Value::Array(d.inputs.iter().map(input).collect()));
    }
    if !d.can_close_with_escape {
        m.insert("can_close_with_escape".into(), json!(false));
    }
    if !d.pause {
        m.insert("pause".into(), json!(false));
    }
    match d.after_action {
        AfterAction::Close => {}
        // Only valid without pausing; the warning says so, the game would refuse it.
        AfterAction::None if d.pause => {}
        AfterAction::None => {
            m.insert("after_action".into(), json!("none"));
        }
        AfterAction::WaitForResponse => {
            m.insert("after_action".into(), json!("wait_for_response"));
        }
    }
    let fallback = |label: &str| Button { label: label.into(), ..Button::default() };
    match d.kind {
        DialogKind::Notice => {
            if let Some(b) = d.buttons.first() {
                m.insert("action".into(), button(b, ns));
            }
        }
        DialogKind::Confirmation => {
            let yes = d.buttons.first().cloned().unwrap_or_else(|| fallback("Yes"));
            let no = d.buttons.get(1).cloned().unwrap_or_else(|| fallback("No"));
            m.insert("yes".into(), button(&yes, ns));
            m.insert("no".into(), button(&no, ns));
        }
        DialogKind::MultiAction | DialogKind::List => {
            if d.kind == DialogKind::MultiAction {
                let actions: Vec<Value> = d.buttons.iter().map(|b| button(b, ns)).collect();
                m.insert("actions".into(), if actions.is_empty() { json!([button(&fallback("OK"), ns)]) } else { Value::Array(actions) });
            } else {
                m.insert("dialogs".into(), json!(d.dialogs.iter().map(|id| format!("{ns}:{id}")).collect::<Vec<_>>()));
                if let Some(w) = d.buttons.first().map(|b| b.width).filter(|w| *w != 150) {
                    m.insert("button_width".into(), json!(w.clamp(1, 1024)));
                }
            }
            if d.columns != 2 {
                m.insert("columns".into(), json!(d.columns.max(1)));
            }
            if let Some(exit) = &d.exit {
                m.insert("exit_action".into(), button(exit, ns));
            }
        }
    }
    Value::Object(m)
}

fn pretty(v: &Value) -> String {
    format!("{}\n", serde_json::to_string_pretty(v).unwrap_or_default())
}

pub fn export(namespace: &str, mc_version: &str, dialogs: &[Dialog]) -> DialogExport {
    let mut out = DialogExport::default();
    let known: Vec<String> = dialogs.iter().map(|d| d.id.clone()).collect();
    if version(mc_version) < (21, 6) {
        out.warnings.push(info("dialogVersion", mc_version.to_string()));
    }
    out.files.push(ExportFile { path: "pack.mcmeta".into(), content: pack_mcmeta(mc_version, &format!("Dialogs of {namespace}, made with UI White")) });
    let mut quick = Vec::new();
    let mut pause = Vec::new();
    for d in dialogs {
        out.warnings.extend(validate(d, &known));
        let id = format!("{namespace}:{}", d.id);
        out.files.push(ExportFile { path: format!("data/{namespace}/dialog/{}.json", d.id), content: pretty(&dialog_json(d, namespace)) });
        out.commands.insert(d.id.clone(), format!("/dialog show @s {id}"));
        if d.quick_action {
            quick.push(id.clone());
        }
        if d.pause_menu {
            pause.push(id);
        }
    }
    for (name, values) in [("quick_actions", quick), ("pause_screen_additions", pause)] {
        if !values.is_empty() {
            out.files.push(ExportFile { path: format!("data/minecraft/tags/dialog/{name}.json"), content: pretty(&json!({ "values": values })) });
        }
    }
    out.warnings.push(info("dialogExperimental", String::new()));
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use nx_ir::dialog::{BodyPart, Choice};

    #[test]
    fn colour_codes_become_components() {
        assert_eq!(text_component("Hello"), json!("Hello"));
        assert_eq!(text_component("&aHi"), json!({ "text": "Hi", "color": "green" }));
        assert_eq!(
            text_component("Hi &c&lred &r&#ff8800x"),
            json!(["", "Hi ", { "text": "red ", "color": "red", "bold": true }, { "text": "x", "color": "#FF8800" }])
        );
        assert_eq!(text_component("50 & 60"), json!("50 & 60"));
    }

    #[test]
    fn exports_a_form_with_tags() {
        let form = Dialog {
            id: "report".into(),
            kind: DialogKind::MultiAction,
            title: "&cReport".into(),
            body: vec![BodyPart { text: "Tell us".into(), ..BodyPart::default() }],
            inputs: vec![
                Input { key: "who".into(), label: "Player".into(), max_length: 16, ..Input::default() },
                Input {
                    kind: InputKind::Choice,
                    key: "why".into(),
                    label: "Reason".into(),
                    options: vec![Choice { id: "cheats".into(), display: "Cheats".into(), initial: false }, Choice { id: "spam".into(), ..Choice::default() }],
                    ..Input::default()
                },
                Input { kind: InputKind::Range, key: "n".into(), label: "How bad".into(), start: 1.0, end: 5.0, initial: "3".into(), ..Input::default() },
            ],
            buttons: vec![
                Button { label: "Send".into(), action: ActionKind::Command, value: "/report $(who) $(why)".into(), ..Button::default() },
                Button { label: "Rules".into(), action: ActionKind::Dialog, value: "rules".into(), width: 100, ..Button::default() },
            ],
            exit: Some(Button { label: "Back".into(), ..Button::default() }),
            quick_action: true,
            ..Dialog::default()
        };
        let rules = Dialog { id: "rules".into(), title: "Rules".into(), buttons: vec![Button { label: "OK".into(), ..Button::default() }], ..Dialog::default() };
        let out = export("srv", "1.21.8", &[form, rules]);
        let paths: Vec<_> = out.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["pack.mcmeta", "data/srv/dialog/report.json", "data/srv/dialog/rules.json", "data/minecraft/tags/dialog/quick_actions.json"]);
        assert!(out.files[0].content.contains("\"pack_format\": 81"));
        let v: Value = serde_json::from_str(&out.files[1].content).unwrap();
        assert_eq!(v["type"], "minecraft:multi_action");
        assert_eq!(v["title"], json!({ "text": "Report", "color": "red" }));
        assert_eq!(v["body"][0], json!({ "type": "minecraft:plain_message", "contents": "Tell us", "width": 200 }));
        assert_eq!(v["inputs"][0], json!({ "type": "minecraft:text", "key": "who", "label": "Player", "width": 200, "max_length": 16 }));
        assert_eq!(v["inputs"][1]["options"], json!([{ "id": "cheats", "display": "Cheats", }, { "id": "spam", "display": "spam" }]));
        assert_eq!(v["inputs"][2]["initial"], json!(3));
        assert_eq!(v["actions"][0]["action"], json!({ "type": "dynamic/run_command", "template": "report $(who) $(why)" }));
        assert_eq!(v["actions"][1], json!({ "label": "Rules", "width": 100, "action": { "type": "show_dialog", "dialog": "srv:rules" } }));
        assert_eq!(v["exit_action"], json!({ "label": "Back" }));
        let rules: Value = serde_json::from_str(&out.files[2].content).unwrap();
        assert_eq!(rules["action"], json!({ "label": "OK" }));
        assert!(out.files[3].content.contains("\"srv:report\""));
        assert_eq!(out.commands["rules"], "/dialog show @s srv:rules");
        let codes: Vec<_> = out.warnings.iter().map(|w| w.code).collect();
        assert_eq!(codes, ["dialogExperimental"]);
        assert!(export("srv", "1.21.4", &[]).warnings.iter().any(|w| w.code == "dialogVersion"));
    }
}
