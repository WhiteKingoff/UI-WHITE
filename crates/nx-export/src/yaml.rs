//! A tiny YAML writer: just the block-style subset plugin configs use.
//! Strings are always single-quoted, which makes escaping trivial and safe.

pub struct Yaml {
    out: String,
    indent: usize,
    /// The next line starts a list item: `- ` in place of its indent's last step.
    dash: bool,
}

/// `'text'` with quotes doubled. Line breaks cannot appear in one config line.
pub fn quote(text: &str) -> String {
    let clean: String = text.chars().map(|c| if c == '\n' || c == '\r' { ' ' } else { c }).collect();
    format!("'{}'", clean.replace('\'', "''"))
}

impl Yaml {
    pub fn new() -> Self {
        Self { out: String::new(), indent: 0, dash: false }
    }

    fn line(&mut self, text: &str) {
        let dash = std::mem::take(&mut self.dash);
        for _ in 0..self.indent - usize::from(dash) {
            self.out.push_str("  ");
        }
        if dash {
            self.out.push_str("- ");
        }
        self.out.push_str(text);
        self.out.push('\n');
    }

    pub fn comment(&mut self, text: &str) {
        self.line(&format!("# {text}"));
    }

    /// `key: value` with the value written verbatim (numbers, booleans, constants).
    pub fn raw(&mut self, key: &str, value: impl std::fmt::Display) {
        self.line(&format!("{key}: {value}"));
    }

    pub fn string(&mut self, key: &str, value: &str) {
        self.line(&format!("{key}: {}", quote(value)));
    }

    /// `key:` followed by an indented block.
    pub fn map(&mut self, key: &str, body: impl FnOnce(&mut Self)) {
        self.line(&format!("{key}:"));
        self.indent += 1;
        body(self);
        self.indent -= 1;
    }

    /// `key:` followed by `- item` lines. Items are written verbatim.
    pub fn list<I: std::fmt::Display>(&mut self, key: &str, items: impl IntoIterator<Item = I>) {
        self.map(key, |y| {
            for item in items {
                y.line(&format!("- {item}"));
            }
        });
    }

    /// One `- key: value` item of a list of maps; call inside `map`.
    pub fn item(&mut self, body: impl FnOnce(&mut Self)) {
        self.indent += 1;
        self.dash = true;
        body(self);
        self.dash = false;
        self.indent -= 1;
    }

    pub fn finish(self) -> String {
        self.out
    }
}
