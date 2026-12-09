//! Dialogs for the DialogMaster plugin (Paper/Folia, 1.21.6+):
//! `plugins/DialogMaster/menus/<id>.yml`, one menu per file, keyed by its id.
//!
//! Keys follow the plugin's GitBook docs (menu types, inputs, cookbook). Text
//! is MiniMessage there, so `&` colour codes are converted. What the plugin
//! cannot show (copy, suggest, links on a button) becomes a warning.

use crate::dialog::DialogExport;
use crate::yaml::Yaml;
use nx_ir::dialog::{validate, ActionKind, AfterAction, BodyKind, Button, Dialog, DialogKind, Input, InputKind};
use nx_ir::Warning;

const COLORS: [&str; 16] = [
    "black", "dark_blue", "dark_green", "dark_aqua", "dark_red", "dark_purple", "gold", "gray", "dark_gray", "blue", "green", "aqua", "red",
    "light_purple", "yellow", "white",
];

/// `&` colour codes (and `&#RRGGBB`) as MiniMessage tags. A colour resets the
/// formats before it, the way the codes behave in the game.
pub fn mini(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::new();
    let mut formatted = false;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if (c == '&' || c == '§') && i + 1 < chars.len() {
            let code = chars[i + 1].to_ascii_lowercase();
            let color = if code == '#' && i + 8 <= chars.len() && chars[i + 2..i + 8].iter().all(|c| c.is_ascii_hexdigit()) {
                Some((format!("#{}", chars[i + 2..i + 8].iter().collect::<String>().to_uppercase()), 8))
            } else {
                code.to_digit(16).map(|n| (COLORS[n as usize].to_string(), 2))
            };
            if let Some((color, len)) = color {
                if formatted {
                    out.push_str("<reset>");
                    formatted = false;
                }
                out.push_str(&format!("<{color}>"));
                i += len;
                continue;
            }
            let tag = match code {
                'l' => Some("bold"),
                'o' => Some("italic"),
                'n' => Some("underlined"),
                'm' => Some("strikethrough"),
                'k' => Some("obfuscated"),
                'r' => Some("reset"),
                _ => None,
            };
            if let Some(tag) = tag {
                out.push_str(&format!("<{tag}>"));
                formatted = tag != "reset";
                i += 2;
                continue;
            }
        }
        // A literal `<` would start a tag.
        if c == '<' {
            out.push('\\');
        }
        out.push(c);
        i += 1;
    }
    out
}

fn warn(out: &mut Vec<Warning>, code: &'static str, menu: &str, item: Option<String>, detail: String) {
    out.push(Warning { code, menu: menu.to_string(), item, detail });
}

/// `minecraft:diamond_sword` → `DIAMOND_SWORD`, as Bukkit names materials.
fn material(id: &str) -> String {
    id.trim().trim_start_matches("minecraft:").to_uppercase()
}

fn number(f: f32) -> String {
    if f.fract() == 0.0 && f.abs() < 1e9 {
        format!("{}", f as i64)
    } else {
        format!("{f}")
    }
}

/// The keys of one button, inside its map.
fn button(y: &mut Yaml, b: &Button, d: &Dialog, warnings: &mut Vec<Warning>) {
    y.string("label", &mini(&b.label));
    if !b.tooltip.trim().is_empty() {
        y.string("tooltip", &mini(&b.tooltip));
    }
    if b.width != 150 {
        y.raw("width", b.width.clamp(1, 1024));
    }
    let command = format!("/{}", b.value.trim().trim_start_matches('/'));
    match b.action {
        ActionKind::Command if b.value.contains("$(") => {
            y.raw("action", "command-template");
            y.string("command-template", &command);
        }
        ActionKind::Command => {
            y.raw("action", "static-run-command");
            y.string("command", &command);
        }
        ActionKind::Dialog => {
            y.raw("action", "open-menu");
            y.string("target", b.value.trim());
        }
        ActionKind::None => y.raw("action", "close"),
        ActionKind::Suggest | ActionKind::Url | ActionKind::Copy => {
            warn(warnings, "dmAction", &d.id, Some(b.label.clone()), b.value.clone());
            y.raw("action", "close");
        }
    }
}

fn input(y: &mut Yaml, i: &Input, d: &Dialog, warnings: &mut Vec<Warning>) {
    let kind = match i.kind {
        InputKind::Text => "text",
        InputKind::Toggle => "bool",
        InputKind::Choice => "single-option",
        InputKind::Range => "number-range",
    };
    y.raw("type", kind);
    y.string("key", &i.key);
    y.string("label", &mini(&i.label));
    match i.kind {
        InputKind::Text => {
            if !i.initial.is_empty() {
                y.string("initial", &i.initial);
            }
            y.raw("max-length", i.max_length.max(1));
            y.raw("width", i.width.clamp(1, 1024));
            if i.lines > 1 {
                y.raw("multiline", true);
            }
        }
        InputKind::Toggle => {
            y.raw("initial", i.initial == "true");
            if i.on_true != "true" || i.on_false != "false" {
                warn(warnings, "dmToggleText", &d.id, Some(i.key.clone()), String::new());
            }
        }
        InputKind::Choice => {
            y.raw("width", i.width.clamp(1, 1024));
            y.map("options", |y| {
                for o in &i.options {
                    y.item(|y| {
                        y.string("value", &o.id);
                        y.string("label", &mini(if o.display.is_empty() { &o.id } else { &o.display }));
                    });
                }
            });
            if let Some(first) = i.options.iter().find(|o| o.initial) {
                y.string("initial", &first.id);
            }
        }
        InputKind::Range => {
            y.raw("min", number(i.start));
            y.raw("max", number(i.end));
            if i.step > 0.0 {
                y.raw("step", number(i.step));
            }
            if let Ok(v) = i.initial.trim().parse::<f32>() {
                y.raw("initial", number(v.clamp(i.start.min(i.end), i.end.max(i.start))));
            }
            y.raw("width", i.width.clamp(1, 1024));
        }
    }
}

fn menu(d: &Dialog, all: &[Dialog], command: &str, warnings: &mut Vec<Warning>) -> String {
    let mut y = Yaml::new();
    y.comment(&format!("Made with UI White. Opens with /{command}"));
    y.map(&d.id, |y| {
        y.string("title", &mini(&d.title));
        let kind = match d.kind {
            DialogKind::Notice => "notice",
            DialogKind::Confirmation => "confirmation",
            DialogKind::MultiAction | DialogKind::List => "multiAction",
        };
        y.raw("type", kind);
        y.string("command", &format!("/{command}"));
        if matches!(d.kind, DialogKind::MultiAction | DialogKind::List) {
            y.raw("columns", d.columns.max(1));
        }
        if !d.can_close_with_escape {
            y.raw("can-close-escape", false);
        }
        if !d.body.is_empty() {
            y.map("body", |y| {
                for b in &d.body {
                    match b.kind {
                        BodyKind::Text => y.item(|y| {
                            y.raw("type", "plain-message");
                            y.string("content", &mini(&b.text));
                            y.raw("width", b.width.clamp(1, 1024));
                        }),
                        BodyKind::Item => {
                            if b.count > 1 {
                                warn(warnings, "dmItemCount", &d.id, None, b.count.to_string());
                            }
                            y.item(|y| {
                                y.raw("type", "item");
                                y.raw("material", material(&b.material));
                            });
                            // The game shows this text beside the item; the plugin has no such key.
                            if !b.text.trim().is_empty() {
                                y.item(|y| {
                                    y.raw("type", "plain-message");
                                    y.string("content", &mini(&b.text));
                                    y.raw("width", b.width.clamp(1, 1024));
                                });
                            }
                        }
                    }
                }
            });
        }
        if !d.inputs.is_empty() {
            y.map("inputs", |y| {
                for i in &d.inputs {
                    y.item(|y| input(y, i, d, warnings));
                }
            });
        }
        let fallback = |label: &str| Button { label: label.into(), ..Button::default() };
        match d.kind {
            DialogKind::Notice => {
                let ok = d.buttons.first().cloned().unwrap_or_else(|| fallback("OK"));
                y.map("ok-button", |y| button(y, &ok, d, warnings));
            }
            DialogKind::Confirmation => {
                let yes = d.buttons.first().cloned().unwrap_or_else(|| fallback("Yes"));
                let no = d.buttons.get(1).cloned().unwrap_or_else(|| fallback("No"));
                y.map("confirm-button", |y| button(y, &yes, d, warnings));
                y.map("deny-button", |y| button(y, &no, d, warnings));
            }
            DialogKind::MultiAction | DialogKind::List => {
                // A list is buttons that open the other dialogs.
                let buttons: Vec<Button> = if d.kind == DialogKind::List {
                    let width = d.buttons.first().map(|b| b.width).unwrap_or(150);
                    d.dialogs
                        .iter()
                        .map(|id| {
                            let target = all.iter().find(|o| &o.id == id);
                            let label = target.map(|o| if o.external_title.trim().is_empty() { o.title.clone() } else { o.external_title.clone() }).unwrap_or_else(|| id.clone());
                            Button { label, width, action: ActionKind::Dialog, value: id.clone(), ..Button::default() }
                        })
                        .collect()
                } else if d.buttons.is_empty() {
                    vec![fallback("OK")]
                } else {
                    d.buttons.clone()
                };
                y.map("buttons", |y| {
                    for b in &buttons {
                        y.item(|y| button(y, b, d, warnings));
                    }
                });
                if let Some(exit) = &d.exit {
                    y.map("footer-buttons", |y| y.item(|y| button(y, exit, d, warnings)));
                }
            }
        }
    });
    if !d.pause {
        warn(warnings, "dmPause", &d.id, None, String::new());
    }
    if d.after_action != AfterAction::Close {
        warn(warnings, "dmAfterAction", &d.id, None, String::new());
    }
    if d.quick_action || d.pause_menu {
        warn(warnings, "dmQuickActions", &d.id, None, String::new());
    }
    y.finish()
}

/// One menu file per dialog, under `menus/`. Commands: the one each menu
/// registers, by id, plus the reload.
pub fn export(dialogs: &[Dialog]) -> DialogExport {
    let mut out = DialogExport::default();
    let known: Vec<String> = dialogs.iter().map(|d| d.id.clone()).collect();
    // Commands the buttons run: a menu registering one of them would open itself instead.
    let used: std::collections::BTreeSet<String> = dialogs
        .iter()
        .flat_map(|d| d.buttons.iter().chain(d.exit.iter()))
        .filter(|b| b.action == ActionKind::Command)
        .filter_map(|b| b.value.trim().trim_start_matches('/').split_whitespace().next().map(str::to_lowercase))
        .collect();
    for d in dialogs {
        // Vanilla-only limits: the plugin fills placeholders and runs commands as the player.
        out.warnings.extend(validate(d, &known).into_iter().filter(|w| !matches!(w.code, "dialogPlaceholder" | "chatCommand" | "stayOpenPauses")));
        let command = if used.contains(&d.id.to_lowercase()) {
            let renamed = format!("{}_menu", d.id);
            warn(&mut out.warnings, "dmCommandClash", &d.id, None, format!("/{renamed}"));
            renamed
        } else {
            d.id.clone()
        };
        let content = menu(d, dialogs, &command, &mut out.warnings);
        out.files.push(crate::ExportFile { path: format!("menus/{}.yml", d.id), content });
        out.commands.insert(d.id.clone(), format!("/{command}"));
    }
    out.commands.insert("~reload".into(), "/ydm reload".into());
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use nx_ir::dialog::{BodyPart, Choice};

    #[test]
    fn colour_codes_become_minimessage() {
        assert_eq!(mini("Hello"), "Hello");
        assert_eq!(mini("&aHi &lthere"), "<green>Hi <bold>there");
        assert_eq!(mini("&l&cX"), "<bold><reset><red>X");
        assert_eq!(mini("&#ff8800Orange"), "<#FF8800>Orange");
        assert_eq!(mini("a < b & c"), "a \\< b & c");
        assert_eq!(mini("%player_name%"), "%player_name%");
    }

    #[test]
    fn menus_for_each_kind() {
        let pay = Dialog {
            id: "pay".into(),
            kind: DialogKind::Confirmation,
            title: "&6Pay".into(),
            body: vec![BodyPart { text: "Balance: %vault_eco_balance%".into(), ..BodyPart::default() }],
            inputs: vec![
                Input { key: "target".into(), label: "Player".into(), max_length: 16, ..Input::default() },
                Input { kind: InputKind::Range, key: "amount".into(), label: "Amount".into(), start: 1.0, end: 100.0, initial: "10".into(), ..Input::default() },
                Input {
                    kind: InputKind::Choice,
                    key: "why".into(),
                    label: "Why".into(),
                    options: vec![Choice { id: "gift".into(), display: "Gift".into(), initial: true }, Choice { id: "debt".into(), ..Choice::default() }],
                    ..Input::default()
                },
            ],
            buttons: vec![
                Button { label: "&aSend".into(), action: ActionKind::Command, value: "/pay $(target) $(amount)".into(), ..Button::default() },
                Button { label: "Cancel".into(), ..Button::default() },
            ],
            ..Dialog::default()
        };
        let hub = Dialog {
            id: "hub".into(),
            kind: DialogKind::MultiAction,
            title: "Hub".into(),
            columns: 2,
            buttons: vec![
                Button { label: "Spawn".into(), action: ActionKind::Command, value: "spawn".into(), ..Button::default() },
                Button { label: "Pay".into(), action: ActionKind::Dialog, value: "pay".into(), width: 100, ..Button::default() },
                Button { label: "Site".into(), action: ActionKind::Url, value: "https://example.com".into(), ..Button::default() },
            ],
            exit: Some(Button { label: "Back".into(), ..Button::default() }),
            body: vec![BodyPart { kind: BodyKind::Item, material: "minecraft:diamond".into(), count: 3, text: "Shiny".into(), ..BodyPart::default() }],
            ..Dialog::default()
        };
        let list = Dialog { id: "all".into(), kind: DialogKind::List, title: "All".into(), dialogs: vec!["hub".into(), "pay".into()], ..Dialog::default() };
        let rules = Dialog { id: "rules".into(), title: "Rules".into(), ..Dialog::default() };
        let spawn = Dialog { id: "spawn".into(), title: "Spawn".into(), ..Dialog::default() };
        let out = export(&[pay, hub, list, rules, spawn]);
        let file = |p: &str| out.files.iter().find(|f| f.path == p).map(|f| f.content.as_str()).unwrap_or_default();

        // The hub's button runs /spawn, so the spawn dialog cannot take that command.
        assert!(file("menus/spawn.yml").contains("  command: '/spawn_menu'\n"));
        assert_eq!(out.commands.get("spawn").map(String::as_str), Some("/spawn_menu"));
        // And pay's own button runs /pay.
        assert_eq!(
            file("menus/pay.yml"),
            "# Made with UI White. Opens with /pay_menu
pay:
  title: '<gold>Pay'
  type: confirmation
  command: '/pay_menu'
  body:
    - type: plain-message
      content: 'Balance: %vault_eco_balance%'
      width: 200
  inputs:
    - type: text
      key: 'target'
      label: 'Player'
      max-length: 16
      width: 200
    - type: number-range
      key: 'amount'
      label: 'Amount'
      min: 1
      max: 100
      step: 1
      initial: 10
      width: 200
    - type: single-option
      key: 'why'
      label: 'Why'
      width: 200
      options:
        - value: 'gift'
          label: 'Gift'
        - value: 'debt'
          label: 'debt'
      initial: 'gift'
  confirm-button:
    label: '<green>Send'
    action: command-template
    command-template: '/pay $(target) $(amount)'
  deny-button:
    label: 'Cancel'
    action: close
"
        );
        let hub = file("menus/hub.yml");
        assert!(hub.contains("  type: multiAction\n  command: '/hub'\n  columns: 2\n"), "{hub}");
        assert!(hub.contains("    - type: item\n      material: DIAMOND\n    - type: plain-message\n      content: 'Shiny'\n"), "{hub}");
        assert!(hub.contains("    - label: 'Spawn'\n      action: static-run-command\n      command: '/spawn'\n"), "{hub}");
        assert!(hub.contains("    - label: 'Pay'\n      width: 100\n      action: open-menu\n      target: 'pay'\n"), "{hub}");
        assert!(hub.contains("  footer-buttons:\n    - label: 'Back'\n      action: close\n"), "{hub}");
        let all = file("menus/all.yml");
        assert!(all.contains("    - label: 'Hub'\n      action: open-menu\n      target: 'hub'\n    - label: '<gold>Pay'\n"), "{all}");
        assert!(file("menus/rules.yml").contains("  ok-button:\n    label: 'OK'\n    action: close\n"));

        let codes: Vec<&str> = out.warnings.iter().map(|w| w.code).collect();
        assert!(codes.contains(&"dmAction") && codes.contains(&"dmItemCount") && codes.contains(&"dmCommandClash"), "{codes:?}");
        assert!(!codes.contains(&"dialogPlaceholder"), "{codes:?}");
        assert_eq!(out.commands.get("~reload").map(String::as_str), Some("/ydm reload"));
        assert_eq!(out.commands.get("hub").map(String::as_str), Some("/hub"));
    }
}
