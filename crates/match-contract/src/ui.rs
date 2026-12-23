//! Common Match wire vocabulary and host commands.

use alloc::string::String;
use alloc::vec::Vec;

use crate::json::write_str;

/// The wire version every screen carries (`v`).
pub const VERSION: u32 = 1;

/// The tones' wire names.
pub const TONES: &[&str] = &["ink", "dim", "green", "amber", "red", "blue", "violet", "slate", "orange"];

pub const ALIGNS: &[&str] = &["leading", "center", "trailing"];

pub const SURFACES: &[&str] = &["default", "glass", "glass-tint", "elevated", "inset", "solid", "soft", "line"];

pub const VALIGNS: &[&str] = &["top", "center", "bottom", "baseline"];

/// How a text or a number is set (`s` of `text`, `num`).
pub const TEXT_STYLES: &[&str] = &[
    "display", "title", "sub", "body", "label", "caption", "hero", "value", "lead", "detail", "mono", "button", "eyebrow",
    "badge",
];

/// How a button is drawn (`s` of `button`).
/// `cancel`: a dialog's cancel action (the platform's cancel role).
pub const BUTTON_STYLES: &[&str] = &["primary", "outline", "tool", "chip", "plain", "round", "icon", "cancel", "glass", "glass-prominent"];

/// An input's keyboard / layout kind (`kind` of `input`).
pub const INPUT_KINDS: &[&str] = &["text", "multiline", "search", "email", "password", "number", "slider", "slide", "progress"];

/// Commands any screen may queue that the generic hosts (MatchHostView,
/// MatchView) perform themselves, before the screen's own `onCommand` sees
/// the rest: no screen host writes code for them.
pub const HOST_COMMANDS: &[crate::schema::Name] = &[
    crate::schema::Name::new("toast", &["k", "v"], "show a short message: catalog key k and/or literal v").optional(&["k", "v"]),
    crate::schema::Name::new("clear_error", &[], "the host's message (fact errorText) was dismissed: the host clears it"),
];

/// Taps any screen takes (a core that shows a host message handles them).
pub const HOST_TAPS: &[crate::schema::Name] = &[
    crate::schema::Name::new("clear_error", &[], "OK / dismiss on the host's message dialog: queues clear_error"),
];

/// A command a core queued for its host: `{"c": name, field: "value", …}`,
/// every field a string (the generated typed commands parse them).
#[derive(Clone, Debug, PartialEq)]
pub struct Cmd {
    pub name: &'static str,
    pub fields: Vec<(&'static str, String)>,
}

impl Cmd {
    pub fn new(name: &'static str) -> Self {
        Self { name, fields: Vec::new() }
    }

    pub fn with(mut self, key: &'static str, value: impl Into<String>) -> Self {
        self.fields.push((key, value.into()));
        self
    }
}

/// The queued commands as the host drains them: `[{"c":…},…]`.
pub fn commands_json(cmds: &[Cmd]) -> String {
    let mut out = String::from("[");
    for (i, c) in cmds.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"c\":");
        write_str(&mut out, c.name);
        for (k, v) in &c.fields {
            out.push(',');
            write_str(&mut out, k);
            out.push(':');
            write_str(&mut out, v);
        }
        out.push('}');
    }
    out.push(']');
    out
}

/// Up to two letters for an avatar: the first letter of the first two words,
/// or the first two letters of a single word, upper-cased.
pub fn initials(name: &str) -> String {
    let mut words = name.split_whitespace();
    let mut out = String::new();
    match (words.next(), words.next()) {
        (None, _) => {}
        (Some(w), None) => w.chars().take(2).flat_map(char::to_uppercase).for_each(|c| out.push(c)),
        (Some(a), Some(b)) => {
            a.chars().take(1).chain(b.chars().take(1)).flat_map(char::to_uppercase).for_each(|c| out.push(c))
        }
    }
    out
}

/// A stable colour index 0…6 for an id (FNV-1a), the same on every platform.
pub fn hue(id: &str) -> u8 {
    let mut h: u32 = 0x811c_9dc5;
    for b in id.bytes() {
        h ^= b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    (h % 7) as u8
}
