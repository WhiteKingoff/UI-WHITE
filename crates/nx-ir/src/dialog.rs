//! Plugin-neutral model of a dialog: the screens Minecraft Java 1.21.6+ shows
//! with text, input fields and buttons. Stored as `dialogs/<id>.json`; the
//! data-pack exporter turns each into `data/<namespace>/dialog/<id>.json`.
//!
//! Texts use `&` colour codes, as everywhere else in the project.

use crate::is_valid_id;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Dialog {
    pub schema_version: u32,
    pub id: String,
    pub kind: DialogKind,
    pub title: String,
    /// On buttons that lead here (pause menu, dialog lists); the title when empty.
    pub external_title: String,
    pub body: Vec<BodyPart>,
    pub inputs: Vec<Input>,
    /// Notice: the one button. Confirmation: yes, then no. Multi-action: all of them.
    pub buttons: Vec<Button>,
    /// Multi-action and list: the button at the bottom, also used by Esc.
    pub exit: Option<Button>,
    pub columns: u32,
    /// List: the dialogs it offers, by id.
    pub dialogs: Vec<String>,
    pub can_close_with_escape: bool,
    pub pause: bool,
    pub after_action: AfterAction,
    /// Opened by the quick-actions key (G by default).
    pub quick_action: bool,
    /// A button on the pause menu.
    pub pause_menu: bool,
}

impl Default for Dialog {
    fn default() -> Self {
        Self {
            schema_version: crate::SCHEMA_VERSION,
            id: String::new(),
            kind: DialogKind::default(),
            title: String::new(),
            external_title: String::new(),
            body: Vec::new(),
            inputs: Vec::new(),
            buttons: Vec::new(),
            exit: None,
            columns: 2,
            dialogs: Vec::new(),
            can_close_with_escape: true,
            pause: true,
            after_action: AfterAction::default(),
            quick_action: false,
            pause_menu: false,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum DialogKind {
    #[default]
    Notice,
    Confirmation,
    MultiAction,
    List,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum AfterAction {
    #[default]
    Close,
    /// Stays open; only allowed when the dialog does not pause the game.
    None,
    WaitForResponse,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum BodyKind {
    #[default]
    Text,
    Item,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct BodyPart {
    pub kind: BodyKind,
    pub text: String,
    pub width: u32,
    pub material: String,
    pub count: u32,
}

impl Default for BodyPart {
    fn default() -> Self {
        Self { kind: BodyKind::Text, text: String::new(), width: 200, material: "minecraft:diamond".into(), count: 1 }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum InputKind {
    #[default]
    Text,
    Toggle,
    Choice,
    Range,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Choice {
    pub id: String,
    pub display: String,
    pub initial: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Input {
    pub kind: InputKind,
    /// The name commands use: `$(key)`.
    pub key: String,
    pub label: String,
    pub label_visible: bool,
    pub width: u32,
    /// Text: the starting text. Toggle: "true" when on at first. Range: the starting number.
    pub initial: String,
    pub max_length: u32,
    /// Text: more than 1 makes it a multi-line box.
    pub lines: u32,
    pub on_true: String,
    pub on_false: String,
    pub options: Vec<Choice>,
    pub start: f32,
    pub end: f32,
    pub step: f32,
}

impl Default for Input {
    fn default() -> Self {
        Self {
            kind: InputKind::Text,
            key: String::new(),
            label: String::new(),
            label_visible: true,
            width: 200,
            initial: String::new(),
            max_length: 32,
            lines: 1,
            on_true: "true".into(),
            on_false: "false".into(),
            options: Vec::new(),
            start: 0.0,
            end: 10.0,
            step: 1.0,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum ActionKind {
    /// Just closes (or keeps, per `after_action`) the dialog.
    #[default]
    None,
    /// Runs a command as the player; `$(key)` takes what was typed into an input.
    Command,
    /// Puts text into the chat line.
    Suggest,
    Url,
    Copy,
    /// Opens another dialog of the project, by id.
    Dialog,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Button {
    pub label: String,
    pub tooltip: String,
    pub width: u32,
    pub action: ActionKind,
    pub value: String,
}

impl Default for Button {
    fn default() -> Self {
        Self { label: String::new(), tooltip: String::new(), width: 150, action: ActionKind::None, value: String::new() }
    }
}

/// `$(key)` names a command uses.
pub fn macros(command: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut rest = command;
    while let Some(at) = rest.find("$(") {
        rest = &rest[at + 2..];
        let Some(end) = rest.find(')') else { break };
        out.push(&rest[..end]);
        rest = &rest[end + 1..];
    }
    out
}

pub fn is_valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 32 && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// Commands a dialog may not run: they would send a chat message as the player.
const CHAT_COMMANDS: [&str; 7] = ["say", "tell", "msg", "w", "teammsg", "tm", "me"];

fn has_placeholder(text: &str) -> bool {
    let mut parts = text.split('%');
    parts.next();
    let mut inside = parts.collect::<Vec<_>>();
    inside.pop(); // the part after the last % is not enclosed
    inside.iter().step_by(2).any(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
}

/// `known`: ids of every dialog of the project, so buttons can be checked.
pub fn validate(d: &Dialog, known: &[String]) -> Vec<crate::Warning> {
    let mut out = Vec::new();
    let mut warn = |code, item: Option<String>, detail: String| out.push(crate::Warning { code, menu: d.id.clone(), item, detail });
    if !is_valid_id(&d.id) {
        warn("badDialogId", None, d.id.clone());
    }
    if d.title.trim().is_empty() {
        warn("emptyTitle", None, String::new());
    }
    match d.kind {
        DialogKind::MultiAction if d.buttons.is_empty() => warn("noButtons", None, String::new()),
        DialogKind::Confirmation if d.buttons.len() < 2 => warn("needTwoButtons", None, String::new()),
        DialogKind::List if d.dialogs.is_empty() => warn("emptyList", None, String::new()),
        _ => {}
    }
    for id in &d.dialogs {
        if !known.contains(id) {
            warn("missingDialog", None, id.clone());
        }
    }
    if d.after_action == AfterAction::None && d.pause {
        warn("stayOpenPauses", None, String::new());
    }
    let texts = std::iter::once(&d.title).chain(d.body.iter().map(|b| &b.text)).chain(d.buttons.iter().map(|b| &b.label));
    if texts.into_iter().any(|t| has_placeholder(t)) {
        warn("dialogPlaceholder", None, String::new());
    }

    let mut keys = std::collections::BTreeSet::new();
    for input in &d.inputs {
        let item = Some(input.key.clone());
        if !is_valid_key(&input.key) {
            warn("badInputKey", item.clone(), input.key.clone());
        } else if !keys.insert(input.key.as_str()) {
            warn("duplicateKey", item.clone(), input.key.clone());
        }
        match input.kind {
            InputKind::Choice if input.options.is_empty() => warn("noOptions", item, String::new()),
            InputKind::Range if input.start >= input.end => warn("badRange", item, String::new()),
            _ => {}
        }
    }
    for b in d.buttons.iter().chain(d.exit.iter()) {
        let item = Some(b.label.clone());
        match b.action {
            ActionKind::Command => {
                let first = b.value.trim_start_matches('/').split_whitespace().next().unwrap_or("");
                if CHAT_COMMANDS.contains(&first) {
                    warn("chatCommand", item.clone(), first.to_string());
                }
                for m in macros(&b.value) {
                    if !keys.contains(m) {
                        warn("unknownMacro", item.clone(), m.to_string());
                    }
                }
                if b.value.trim().is_empty() {
                    warn("emptyButtonAction", item, String::new());
                }
            }
            ActionKind::Url if !(b.value.starts_with("https://") || b.value.starts_with("http://")) => warn("badUrl", item, b.value.clone()),
            ActionKind::Dialog if !known.contains(&b.value) => warn("missingDialog", item, b.value.clone()),
            ActionKind::Suggest | ActionKind::Copy if b.value.is_empty() => warn("emptyButtonAction", item, String::new()),
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_and_warnings() {
        let d: Dialog = serde_json::from_str(
            r#"{"id":"rules","kind":"multiAction","title":"Rules %player_name%",
                "inputs":[{"key":"name"},{"key":"name"},{"key":"bad key","kind":"range","start":5,"end":1}],
                "buttons":[{"label":"Go","action":"command","value":"/say $(name) $(age)"},{"label":"Web","action":"url","value":"example.com"},{"label":"Next","action":"dialog","value":"nope"}]}"#,
        )
        .unwrap();
        assert_eq!(d.columns, 2);
        assert!(d.can_close_with_escape && d.pause);
        assert_eq!(d.inputs[0].width, 200);
        let codes: Vec<_> = validate(&d, &["rules".into()]).iter().map(|w| (w.code, w.detail.clone())).collect();
        assert_eq!(
            codes,
            [
                ("dialogPlaceholder", String::new()),
                ("duplicateKey", "name".into()),
                ("badInputKey", "bad key".into()),
                ("badRange", String::new()),
                ("chatCommand", "say".into()),
                ("unknownMacro", "age".into()),
                ("badUrl", "example.com".into()),
                ("missingDialog", "nope".into()),
            ]
        );
    }

    #[test]
    fn finds_macros() {
        assert_eq!(macros("give @s $(item) $(count)"), ["item", "count"]);
        assert!(macros("plain").is_empty());
        assert!(has_placeholder("Hi %player_name%!"));
        assert!(!has_placeholder("50% off, 20% more"));
    }
}
