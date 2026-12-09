//! Plugin configs (Bukkit YAML) read as an outline of keys and edited in place.
//!
//! Server owners keep their own comments and layout in these files, so nothing
//! here re-serializes a document: [`outline`] walks the block-style subset that
//! plugin configs use, and [`set`] rewrites only the text of one value, or adds
//! the lines of a missing key. Anything outside that subset (block scalars,
//! lists of maps, values over several lines) shows up as [`Kind::Raw`] and is
//! left to the YAML view.

use serde::Serialize;
use serde_json::Value;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Bool,
    Int,
    Float,
    String,
    /// A list of scalars.
    List,
    Map,
    /// `key:` with nothing after it and nothing under it.
    Null,
    /// Valid YAML this editor does not edit: shown, but changed only as text.
    Raw,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub path: Vec<String>,
    pub kind: Kind,
    /// Bool, number, string, list of strings, or null for maps and empty values.
    pub value: Value,
    /// The comment lines right above the key, without `#`.
    pub comment: String,
    /// 0-based line of the key.
    pub line: usize,
}

#[derive(Debug, PartialEq, Eq)]
pub enum SetError {
    /// The path leads into or through something that is not a map.
    NotAMap,
    /// The value at the path is a map or raw YAML.
    NotEditable,
    /// The new value is not a bool, number, string, list of strings or null.
    BadValue,
}

// ---- lines ---------------------------------------------------------------------

struct Line<'a> {
    indent: usize,
    /// Without indent, trailing comment and trailing spaces.
    body: &'a str,
    /// Byte offset of `body` in the raw line.
    at: usize,
    comment: Option<&'a str>,
}

/// Where a ` #` comment starts outside quotes, if any.
fn comment_start(s: &str) -> Option<usize> {
    let mut quote: Option<char> = None;
    let mut prev = ' ';
    let chars: Vec<(usize, char)> = s.char_indices().collect();
    let mut i = 0;
    while i < chars.len() {
        let (at, c) = chars[i];
        match quote {
            Some('\'') if c == '\'' => {
                if chars.get(i + 1).map(|x| x.1) == Some('\'') {
                    i += 1;
                } else {
                    quote = None;
                }
            }
            Some('"') if c == '\\' => i += 1,
            Some('"') if c == '"' => quote = None,
            Some(_) => {}
            None if c == '#' && (prev == ' ' || prev == '\t' || at == 0) => return Some(at),
            None if (c == '\'' || c == '"') && (prev == ' ' || at == 0 || prev == ':' || prev == '-' || prev == '[' || prev == ',') => quote = Some(c),
            None => {}
        }
        prev = c;
        i += 1;
    }
    None
}

fn split_line(raw: &str) -> Line<'_> {
    let indent = raw.len() - raw.trim_start_matches(' ').len();
    let rest = &raw[indent..];
    let (body, comment) = match comment_start(rest) {
        Some(at) => (&rest[..at], Some(rest[at + 1..].trim())),
        None => (rest, None),
    };
    Line { indent, body: body.trim_end(), at: indent, comment }
}

// ---- scalars -------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Style {
    Plain,
    Single,
    Double,
}

/// A whole scalar: its value and style, or None when it does not close on this line.
fn scalar(text: &str) -> Option<(String, Style)> {
    let t = text.trim();
    if let Some(inner) = t.strip_prefix('\'') {
        let inner = inner.strip_suffix('\'')?;
        // An odd run of quotes inside means the string ended early.
        if inner.replace("''", "").contains('\'') {
            return None;
        }
        return Some((inner.replace("''", "'"), Style::Single));
    }
    if let Some(inner) = t.strip_prefix('"') {
        let inner = inner.strip_suffix('"')?;
        let mut out = String::new();
        let mut chars = inner.chars();
        while let Some(c) = chars.next() {
            if c != '\\' {
                if c == '"' {
                    return None;
                }
                out.push(c);
                continue;
            }
            match chars.next()? {
                'n' => out.push('\n'),
                't' => out.push('\t'),
                'u' => {
                    let hex: String = chars.by_ref().take(4).collect();
                    out.push(u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32)?);
                }
                c => out.push(c),
            }
        }
        return Some((out, Style::Double));
    }
    Some((t.to_string(), Style::Plain))
}

fn classify(text: &str, style: Style) -> (Kind, Value) {
    if style != Style::Plain {
        return (Kind::String, Value::String(text.to_string()));
    }
    let lower = text.to_ascii_lowercase();
    match lower.as_str() {
        "" | "~" | "null" => return (Kind::Null, Value::Null),
        "true" | "yes" | "on" => return (Kind::Bool, Value::Bool(true)),
        "false" | "no" | "off" => return (Kind::Bool, Value::Bool(false)),
        _ => {}
    }
    if let Ok(n) = text.parse::<i64>() {
        return (Kind::Int, Value::from(n));
    }
    if text.contains('.') && text.chars().all(|c| c.is_ascii_digit() || c == '.' || c == '-' || c == 'e' || c == 'E' || c == '+') {
        if let Ok(f) = text.parse::<f64>() {
            return (Kind::Float, serde_json::Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null));
        }
    }
    (Kind::String, Value::String(text.to_string()))
}

/// Items of a one-line flow list such as `[a, 'b c']`, or None if it is anything more.
fn flow_list(text: &str) -> Option<Vec<String>> {
    let inner = text.trim().strip_prefix('[')?.strip_suffix(']')?;
    if inner.trim().is_empty() {
        return Some(Vec::new());
    }
    let mut items = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    for c in inner.chars() {
        match quote {
            Some(q) if c == q => {
                quote = None;
                cur.push(c);
            }
            Some(_) => cur.push(c),
            None if c == '\'' || c == '"' => {
                quote = Some(c);
                cur.push(c);
            }
            None if c == '[' || c == ']' || c == '{' || c == '}' => return None,
            None if c == ',' => items.push(std::mem::take(&mut cur)),
            None => cur.push(c),
        }
    }
    items.push(cur);
    items.into_iter().map(|s| scalar(&s).map(|v| v.0)).collect()
}

/// How a value would be read back, to decide whether a string can stay plain.
fn plain_safe(s: &str) -> bool {
    !s.is_empty()
        && s.trim() == s
        && !s.starts_with(['-', '?', ':', ',', '[', ']', '{', '}', '#', '&', '*', '!', '|', '>', '\'', '"', '%', '@', '`'])
        && !s.contains(": ")
        && !s.contains(" #")
        && !s.ends_with(':')
        && !s.contains('\n')
        && !s.contains('\t')
        && classify(s, Style::Plain).0 == Kind::String
}

fn quote_single(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

fn quote_double(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// A string as YAML, keeping the quoting style it had where it can.
fn format_string(s: &str, style: Style) -> String {
    match style {
        Style::Double => quote_double(s),
        Style::Single => quote_single(s),
        Style::Plain if plain_safe(s) => s.to_string(),
        Style::Plain if s.contains('\n') => quote_double(s),
        Style::Plain => quote_single(s),
    }
}

fn format_scalar(v: &Value, style: Style) -> Option<String> {
    Some(match v {
        Value::Null => String::new(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        Value::String(s) => format_string(s, style),
        _ => return None,
    })
}

fn parse_key(body: &str) -> Option<(String, &str)> {
    let (key, rest) = if let Some(q @ ('\'' | '"')) = body.chars().next() {
        let end = body[1..].find(q)? + 1;
        let rest = body[end + 1..].strip_prefix(':')?;
        (body[1..end].to_string(), rest)
    } else {
        let mut at = None;
        for (i, c) in body.char_indices() {
            if c == ':' && body[i + 1..].chars().next().is_none_or(|n| n == ' ') {
                at = Some(i);
                break;
            }
        }
        let i = at?;
        (body[..i].trim_end().to_string(), &body[i + 1..])
    };
    if key.is_empty() {
        return None;
    }
    Some((key, rest))
}

// ---- outline -------------------------------------------------------------------

/// One key as found, with what [`set`] needs to change it.
#[derive(Clone, Debug)]
struct Node {
    entry: Entry,
    indent: usize,
    /// Byte range of the value text in its line (empty at the end of `key:`).
    value: (usize, usize),
    style: Style,
    /// Lines of block list items (or of everything under a map), end exclusive.
    block: (usize, usize),
    /// Indent of block list items or child keys, when there are any.
    child_indent: Option<usize>,
}

fn parse(text: &str) -> Vec<Node> {
    let raw: Vec<&str> = text.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect();
    let lines: Vec<Line> = raw.iter().map(|l| split_line(l)).collect();
    let mut nodes: Vec<Node> = Vec::new();
    // Open maps: (indent of their key, index in nodes, or none for the root).
    let mut stack: Vec<(usize, usize)> = Vec::new();
    let mut comment: Vec<String> = Vec::new();
    let mut i = 0;
    let next_content = |from: usize| (from..lines.len()).find(|&j| !lines[j].body.is_empty());
    while i < lines.len() {
        let line = &lines[i];
        if line.body.is_empty() {
            match line.comment {
                Some(c) => comment.push(c.to_string()),
                None if raw[i].trim().is_empty() => comment.clear(),
                None => {}
            }
            i += 1;
            continue;
        }
        if line.body == "---" || line.body == "..." {
            comment.clear();
            i += 1;
            continue;
        }
        while let Some(&(indent, _)) = stack.last() {
            if line.indent <= indent {
                stack.pop();
            } else {
                break;
            }
        }
        let Some((key, rest)) = parse_key(line.body) else {
            // A stray list item or a continuation line: not ours to edit.
            i += 1;
            continue;
        };
        let mut path: Vec<String> = stack.last().map(|&(_, n)| nodes[n].entry.path.clone()).unwrap_or_default();
        path.push(key);
        let value_start = line.at + (line.body.len() - rest.len()) + (rest.len() - rest.trim_start().len());
        let value_text = rest.trim();
        let value = (value_start, value_start + value_text.len());
        let mut node = Node {
            entry: Entry { path, kind: Kind::Null, value: Value::Null, comment: comment.join("\n"), line: i },
            indent: line.indent,
            value,
            style: Style::Plain,
            block: (i + 1, i + 1),
            child_indent: None,
        };
        comment.clear();
        // Lines that belong under this key: deeper ones, and `- ` items at the same indent.
        let under = |j: usize| -> bool {
            let l = &lines[j];
            l.body.is_empty() || l.indent > line.indent || (l.indent == line.indent && (l.body == "-" || l.body.starts_with("- ")))
        };
        let mut end = i + 1;
        while end < lines.len() && under(end) {
            end += 1;
        }
        // Trailing blank and comment lines belong to whatever comes next.
        while end > i + 1 && lines[end - 1].body.is_empty() {
            end -= 1;
        }
        if value_text.is_empty() {
            match next_content(i + 1).filter(|&j| j < end) {
                None => {}
                Some(j) if lines[j].body == "-" || lines[j].body.starts_with("- ") => {
                    let item_indent = lines[j].indent;
                    let mut items = Vec::new();
                    let mut ok = true;
                    for l in &lines[i + 1..end] {
                        if l.body.is_empty() {
                            continue;
                        }
                        let item = if l.indent == item_indent { l.body.strip_prefix('-').map(str::trim_start) } else { None };
                        match item.filter(|s| parse_key(s).is_none()).and_then(scalar) {
                            Some((v, _)) if !item.is_some_and(|s| s.starts_with(['[', '{', '|', '>'])) => items.push(Value::String(v)),
                            _ => ok = false,
                        }
                    }
                    node.child_indent = Some(item_indent);
                    node.block = (i + 1, end);
                    if ok {
                        node.entry.kind = Kind::List;
                        node.entry.value = Value::Array(items);
                    } else {
                        node.entry.kind = Kind::Raw;
                    }
                    nodes.push(node);
                    i = end;
                    continue;
                }
                Some(j) => {
                    node.entry.kind = Kind::Map;
                    node.child_indent = Some(lines[j].indent);
                    node.block = (i + 1, end);
                    stack.push((line.indent, nodes.len()));
                    nodes.push(node);
                    i += 1;
                    continue;
                }
            }
        } else if value_text.starts_with('|') || value_text.starts_with('>') || value_text.starts_with('{') || value_text.starts_with('&') || value_text.starts_with('*') || value_text.starts_with('!') {
            node.entry.kind = Kind::Raw;
            node.block = (i + 1, end);
            nodes.push(node);
            i = end;
            continue;
        } else if value_text.starts_with('[') {
            match flow_list(value_text) {
                Some(items) => {
                    node.entry.kind = Kind::List;
                    node.entry.value = Value::Array(items.into_iter().map(Value::String).collect());
                }
                None => node.entry.kind = Kind::Raw,
            }
            node.block = (i + 1, end);
            nodes.push(node);
            i = end;
            continue;
        } else {
            match scalar(value_text) {
                Some((v, style)) if end == i + 1 => {
                    let (kind, value) = classify(&v, style);
                    node.entry.kind = kind;
                    node.entry.value = value;
                    node.style = style;
                }
                // Opened quotes that close on a later line, or a plain scalar folded over lines.
                _ => {
                    node.entry.kind = Kind::Raw;
                    node.block = (i + 1, end);
                    nodes.push(node);
                    i = end;
                    continue;
                }
            }
        }
        nodes.push(node);
        i += 1;
    }
    nodes
}

/// Every key of the config, in file order. Maps come before their children.
pub fn outline(text: &str) -> Vec<Entry> {
    parse(text).into_iter().map(|n| n.entry).collect()
}

// ---- editing -------------------------------------------------------------------

fn split_lines(text: &str) -> (Vec<String>, &'static str) {
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    (text.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l).to_string()).collect(), eol)
}

fn key_text(key: &str) -> String {
    if !key.is_empty() && key.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '-' || c == '.') && classify(key, Style::Plain).0 == Kind::String {
        key.to_string()
    } else {
        quote_single(key)
    }
}

/// The lines that write `value` under a key at `indent` (`key: v`, or `key:` + items).
fn value_lines(key: &str, value: &Value, indent: usize, step: usize) -> Option<Vec<String>> {
    let pad = " ".repeat(indent);
    match value {
        Value::Array(items) if items.is_empty() => Some(vec![format!("{pad}{}: []", key_text(key))]),
        Value::Array(items) => {
            let mut out = vec![format!("{pad}{}:", key_text(key))];
            for item in items {
                let s = item.as_str()?;
                out.push(format!("{pad}{}- {}", " ".repeat(step.saturating_sub(2)), format_string(s, Style::Plain)));
            }
            Some(out)
        }
        v => {
            let s = format_scalar(v, Style::Plain)?;
            Some(vec![if s.is_empty() { format!("{pad}{}:", key_text(key)) } else { format!("{pad}{}: {s}", key_text(key)) }])
        }
    }
}

/// `text` with the value at `path` replaced by `value` (a bool, number, string,
/// list of strings, or null). Missing keys, and maps on the way to them, are added
/// at the end of their parent map.
pub fn set(text: &str, path: &[String], value: &Value) -> Result<String, SetError> {
    match value {
        Value::Array(items) if items.iter().all(Value::is_string) => {}
        Value::Array(_) | Value::Object(_) => return Err(SetError::BadValue),
        _ => {}
    }
    if path.is_empty() {
        return Err(SetError::NotAMap);
    }
    let nodes = parse(text);
    let (mut lines, eol) = split_lines(text);
    let find = |p: &[String]| nodes.iter().find(|n| n.entry.path == p);

    if let Some(node) = find(path) {
        let line = node.entry.line;
        match (node.entry.kind, value) {
            (Kind::Map | Kind::Raw, _) => return Err(SetError::NotEditable),
            // A scalar (or flow list) on the key's own line.
            (Kind::List, _) | (_, Value::Array(_)) => {
                let step = node.child_indent.map_or(2, |c| (c + 2).saturating_sub(node.indent).max(2));
                let key = path.last().unwrap();
                let mut new = value_lines(key, value, node.indent, step).ok_or(SetError::BadValue)?;
                // Keep a trailing comment of the key line.
                if let Some(c) = split_line(&lines[line]).comment {
                    new[0] = format!("{} # {c}", new[0]);
                }
                let end = node.block.1.max(line + 1);
                lines.splice(line..end, new);
            }
            (_, v) => {
                let style = if matches!(v, Value::String(_)) && node.entry.kind == Kind::String { node.style } else { Style::Plain };
                let s = format_scalar(v, style).ok_or(SetError::BadValue)?;
                let l = &lines[line];
                let (a, b) = node.value;
                let mut out = format!("{}{}{}", &l[..a], s, &l[b..]);
                if a == b && !s.is_empty() && !l[..a].ends_with(' ') {
                    out = format!("{} {}{}", &l[..a], s, &l[b..]);
                }
                lines[line] = if s.is_empty() { out.trim_end().to_string() } else { out };
            }
        }
        return Ok(lines.join(eol));
    }

    // Missing: find the deepest existing parent, which must be a map (or the root).
    let mut depth = path.len() - 1;
    while depth > 0 && find(&path[..depth]).is_none() {
        depth -= 1;
    }
    let (insert_at, indent, step) = if depth == 0 {
        let top = nodes.iter().filter(|n| n.entry.path.len() == 1).map(|n| n.indent).next().unwrap_or(0);
        // After the last non-blank line of the file.
        let last = (0..lines.len()).rev().find(|&j| !lines[j].trim().is_empty()).map_or(0, |j| j + 1);
        (last, top, 2)
    } else {
        let parent = find(&path[..depth]).unwrap();
        if parent.entry.kind != Kind::Map && parent.entry.kind != Kind::Null {
            return Err(SetError::NotAMap);
        }
        let child = parent.child_indent.unwrap_or(parent.indent + 2);
        let step = child.saturating_sub(parent.indent).max(2);
        if parent.entry.kind == Kind::Null {
            // `key:` with an empty value becomes a map; drop a stray `~`/`null`.
            let (a, b) = parent.value;
            let l = lines[parent.entry.line].clone();
            lines[parent.entry.line] = format!("{}{}", &l[..a], &l[b..]).trim_end().to_string();
        }
        (parent.block.1.max(parent.entry.line + 1), child, step)
    };
    let mut new = Vec::new();
    let mut pad = indent;
    for key in &path[depth..path.len() - 1] {
        new.push(format!("{}{}:", " ".repeat(pad), key_text(key)));
        pad += step;
    }
    new.extend(value_lines(path.last().unwrap(), value, pad, step).ok_or(SetError::BadValue)?);
    let at = insert_at.min(lines.len());
    // A file ending in a newline keeps it after the new lines.
    lines.splice(at..at, new);
    Ok(lines.join(eol))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const CONFIG: &str = "# Main config\n\n# Show debug output\ndebug: false # noisy\ncheck_updates: yes\ndefaults:\n  text: Blank Line\n  height:\n    text: 0.3\n    icon: 0.6\n  appearance: '&c{damage}'\nworlds:\n- world\n- 'world_nether'\nempty: []\nmessage: |\n  multi\n  line\nitems:\n  - id: 1\nlong: 'starts here\n  and ends here'\nnothing:\n";

    fn p(s: &str) -> Vec<String> {
        s.split('.').map(String::from).collect()
    }

    #[test]
    fn outlines_keys_with_comments() {
        let o = outline(CONFIG);
        let get = |path: &str| o.iter().find(|e| e.path == p(path)).unwrap_or_else(|| panic!("{path}"));
        assert_eq!(get("debug").kind, Kind::Bool);
        assert_eq!(get("debug").comment, "Show debug output");
        assert_eq!(get("check_updates").value, json!(true));
        assert_eq!(get("defaults").kind, Kind::Map);
        assert_eq!(get("defaults.text").value, json!("Blank Line"));
        assert_eq!(get("defaults.height.icon").value, json!(0.6));
        assert_eq!(get("defaults.appearance").value, json!("&c{damage}"));
        assert_eq!(get("worlds").value, json!(["world", "world_nether"]));
        assert_eq!(get("empty").value, json!([]));
        assert_eq!(get("message").kind, Kind::Raw);
        assert_eq!(get("items").kind, Kind::Raw);
        assert_eq!(get("long").kind, Kind::Raw);
        assert_eq!(get("nothing").kind, Kind::Null);
        assert!(!o.iter().any(|e| e.path == p("items.id")));
    }

    #[test]
    fn edits_in_place() {
        let t = set(CONFIG, &p("debug"), &json!(true)).unwrap();
        assert!(t.contains("debug: true # noisy\n"));
        let t = set(&t, &p("defaults.height.text"), &json!(0.25)).unwrap();
        assert!(t.contains("    text: 0.25\n"));
        let t = set(&t, &p("defaults.appearance"), &json!("&4It's {damage}")).unwrap();
        assert!(t.contains("  appearance: '&4It''s {damage}'\n"));
        let t = set(&t, &p("defaults.text"), &json!("&7Plain")).unwrap();
        assert!(t.contains("  text: '&7Plain'\n"));
        let t = set(&t, &p("worlds"), &json!(["a", "b: c"])).unwrap();
        assert!(t.contains("worlds:\n- a\n- 'b: c'\nempty"), "{t}");
        let t = set(&t, &p("empty"), &json!(["x"])).unwrap();
        assert!(t.contains("empty:\n- x\nmessage"), "{t}");
        let t = set(&t, &p("worlds"), &json!([])).unwrap();
        assert!(t.contains("worlds: []\nempty"), "{t}");
        // Everything else is untouched.
        assert!(t.starts_with("# Main config\n\n# Show debug output\n"));
        assert!(t.contains("message: |\n  multi\n  line\n"));
        assert_eq!(set(&t, &p("message"), &json!("x")), Err(SetError::NotEditable));
        assert_eq!(set(&t, &p("defaults"), &json!("x")), Err(SetError::NotEditable));
        assert_eq!(set(&t, &p("debug.x"), &json!(1)), Err(SetError::NotAMap));
    }

    #[test]
    fn adds_missing_keys() {
        let t = set(CONFIG, &p("defaults.height.head"), &json!(0.75)).unwrap();
        assert!(t.contains("    icon: 0.6\n    head: 0.75\n  appearance"), "{t}");
        let t = set(&t, &p("gui_menus.daily.file"), &json!("daily.yml")).unwrap();
        assert!(t.ends_with("nothing:\ngui_menus:\n  daily:\n    file: daily.yml\n"), "{t}");
        let t = set(&t, &p("gui_menus.shop.file"), &json!("shop.yml")).unwrap();
        assert!(t.ends_with("gui_menus:\n  daily:\n    file: daily.yml\n  shop:\n    file: shop.yml\n"), "{t}");
        let t = set(&t, &p("nothing.inner"), &json!(true)).unwrap();
        assert!(t.contains("nothing:\n  inner: true\ngui_menus"), "{t}");
        let o = outline(&t);
        assert_eq!(o.iter().find(|e| e.path == p("gui_menus.shop.file")).unwrap().value, json!("shop.yml"));
    }

    #[test]
    fn keeps_crlf_and_double_quotes() {
        let t = "a: \"x\"\r\nb:\r\n  - 1\r\n";
        let out = set(t, &p("a"), &json!("say \"hi\"")).unwrap();
        assert_eq!(out, "a: \"say \\\"hi\\\"\"\r\nb:\r\n  - 1\r\n");
        let out = set(&out, &p("b"), &json!(["2", "3"])).unwrap();
        assert_eq!(out, "a: \"say \\\"hi\\\"\"\r\nb:\r\n  - '2'\r\n  - '3'\r\n");
        assert_eq!(outline(&out)[1].value, json!(["2", "3"]));
    }
}
