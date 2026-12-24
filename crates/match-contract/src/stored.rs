//! What an app stores and reads back: one declaration, checked on both sides.
//!
//! A stored record is written by one piece of code and read by another, often after the app was
//! killed and updated. Nothing forces the two to agree: a field written under one name and read
//! under another, or read nowhere, is lost without a sound. Declare the record once and check both:
//!
//! ```
//! use match_contract::{json::parse, schema::{opt, req, EnumDef}, stored::{Reader, Stored}};
//!
//! const DRAFT: Stored = Stored {
//!     name: "draft",
//!     fields: &[req("title", "title", "string"), opt("mode", "mode", "Mode"), req("spans", "spans", "[[double;2]]"), req("v", "v", "int")],
//!     enums: &[EnumDef { name: "Mode", values: &["fast", "slow"], doc: "" }],
//!     records: &[],
//!     write_only: &[("v", "for a later format")],
//!     old_names: &[("name", "version 1 wrote the title here")],
//! };
//!
//! let stored = parse(r#"{"title":"a","mode":"fast","spans":[[1,2]],"v":1}"#).unwrap();
//! DRAFT.check(&stored).unwrap(); // the writer, in debug builds
//!
//! let r = Reader::new(&stored); // the reader
//! let title = r.text("title").or_else(|| r.text("name"));
//! let (mode, spans) = (r.text("mode"), r.list("spans"));
//! DRAFT.check_reader(&r).unwrap(); // also in debug builds, when everything was read
//! # assert_eq!((title.as_deref(), mode.as_deref(), spans.len()), (Some("a"), Some("fast"), 1));
//! ```
//!
//! [`damaged`] and [`cuts`] break a stored value in every small way, for a test that the reader
//! survives them. [`to_text`] writes a value back.

use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;
use core::cell::RefCell;

use crate::json::{write_num, write_str, Json};
use crate::schema::{EnumDef, Field, Record};

/// The declaration of a stored record. A field's type is `double`, `int`, `bool`, `string`, the name
/// of an enum or of a record, or built from those: `[T]` a list, `[T;2]` a list of exactly two,
/// `{T}` an object with any keys.
pub struct Stored {
    pub name: &'static str,
    pub fields: &'static [Field],
    pub enums: &'static [EnumDef],
    pub records: &'static [Record],
    /// Declared fields the reader does not read, each with the reason.
    pub write_only: &'static [(&'static str, &'static str)],
    /// Names the reader still reads but the writer no longer writes, each with who wrote it.
    pub old_names: &'static [(&'static str, &'static str)],
}

impl Stored {
    /// Whether `v` is what the declaration says: every required field, each with its type, only
    /// declared words, and nothing undeclared.
    pub fn check(&self, v: &Json) -> Result<(), String> {
        self.check_fields(self.fields, v, self.name)
    }

    fn check_fields(&self, fields: &[Field], v: &Json, at: &str) -> Result<(), String> {
        let Json::Obj(all) = v else { return Err(format!("{at}: not an object")) };
        for (i, (k, _)) in all.iter().enumerate() {
            if !fields.iter().any(|f| f.wire == k) {
                return Err(format!("{at}.{k} is not declared"));
            }
            if all[..i].iter().any(|(other, _)| other == k) {
                return Err(format!("{at}.{k} is written twice"));
            }
        }
        for f in fields {
            match v.get(f.wire) {
                None | Some(Json::Null) if f.optional => {}
                None | Some(Json::Null) => return Err(format!("{at}.{} is missing", f.wire)),
                Some(x) => self.check_type(f.ty, x, &format!("{at}.{}", f.wire))?,
            }
        }
        Ok(())
    }

    fn check_type(&self, ty: &str, v: &Json, at: &str) -> Result<(), String> {
        let wrong = || Err(format!("{at}: {v:?} is not a {ty}"));
        if let Some(inner) = ty.strip_prefix('[').and_then(|t| t.strip_suffix(']')) {
            let Json::Arr(items) = v else { return wrong() };
            // The length belongs to this list, not to one inside it: `[[double;2]]`.
            let (item, len) = match inner.rsplit_once(';') {
                Some((t, n)) if !n.contains(']') => (t, n.parse::<usize>().ok()),
                _ => (inner, None),
            };
            if len.is_some_and(|n| n != items.len()) {
                return wrong();
            }
            return items.iter().enumerate().try_for_each(|(i, x)| self.check_type(item, x, &format!("{at}[{i}]")));
        }
        if let Some(inner) = ty.strip_prefix('{').and_then(|t| t.strip_suffix('}')) {
            let Json::Obj(kv) = v else { return wrong() };
            return kv.iter().try_for_each(|(k, x)| self.check_type(inner, x, &format!("{at}.{k}")));
        }
        if let Some(r) = self.records.iter().find(|r| r.name == ty) {
            return self.check_fields(r.fields, v, at);
        }
        let ok = match (ty, v) {
            ("double", Json::Num(n)) => n.is_finite(),
            ("int", Json::Num(n)) => n.is_finite() && *n == (*n as i64) as f64,
            ("bool", Json::Bool(_)) | ("string", Json::Str(_)) => true,
            (_, Json::Str(word)) => self.enums.iter().any(|e| e.name == ty && e.values.contains(&word.as_str())),
            _ => false,
        };
        if ok { Ok(()) } else { wrong() }
    }

    /// Whether the reader asked for every declared field but the write-only ones, and for nothing
    /// that is neither declared nor an old name. Call it when the reader is done.
    pub fn check_reader(&self, r: &Reader) -> Result<(), String> {
        let asked = r.asked.borrow();
        let declared = |k: &str| self.fields.iter().any(|f| f.wire == k);
        for (k, _) in self.write_only {
            if !declared(k) {
                return Err(format!("{}: write-only `{k}` is not declared", self.name));
            }
            if asked.contains(k) {
                return Err(format!("{}.{k} is read, but listed as write-only", self.name));
            }
        }
        for f in self.fields {
            if !asked.contains(&f.wire) && !self.write_only.iter().any(|(k, _)| *k == f.wire) {
                return Err(format!("{}.{} is written and never read", self.name, f.wire));
            }
        }
        match asked.iter().find(|k| !declared(k) && !self.old_names.iter().any(|(o, _)| o == *k)) {
            Some(k) => Err(format!("{}: `{k}` is read, but nothing writes it", self.name)),
            None => Ok(()),
        }
    }
}

/// Reads a stored record and remembers which fields it was asked for.
pub struct Reader<'a> {
    v: &'a Json,
    asked: RefCell<Vec<&'static str>>,
}

impl<'a> Reader<'a> {
    pub fn new(v: &'a Json) -> Reader<'a> {
        Reader { v, asked: RefCell::new(Vec::new()) }
    }
    /// The value as stored; `None` when absent or null.
    pub fn get(&self, key: &'static str) -> Option<&'a Json> {
        let mut asked = self.asked.borrow_mut();
        if !asked.contains(&key) {
            asked.push(key);
        }
        self.v.get(key).filter(|v| **v != Json::Null)
    }
    /// A finite number.
    pub fn num(&self, key: &'static str) -> Option<f64> {
        match self.get(key) {
            Some(Json::Num(n)) if n.is_finite() => Some(*n),
            _ => None,
        }
    }
    /// A string that is not empty.
    pub fn text(&self, key: &'static str) -> Option<String> {
        match self.get(key) {
            Some(Json::Str(s)) if !s.is_empty() => Some(s.clone()),
            _ => None,
        }
    }
    pub fn flag(&self, key: &'static str) -> Option<bool> {
        match self.get(key) {
            Some(Json::Bool(b)) => Some(*b),
            _ => None,
        }
    }
    /// A list's items; none when absent or something else.
    pub fn list(&self, key: &'static str) -> &'a [Json] {
        match self.get(key) {
            Some(Json::Arr(items)) => items,
            _ => &[],
        }
    }
    /// An object's entries; none when absent or something else.
    pub fn entries(&self, key: &'static str) -> &'a [(String, Json)] {
        match self.get(key) {
            Some(Json::Obj(kv)) => kv,
            _ => &[],
        }
    }
}

/// `v` as JSON text. An infinity becomes `1e999`, which parses back to it: a test can store one.
/// (No JSON text gives a NaN; it becomes `null`.)
pub fn to_text(v: &Json) -> String {
    let mut out = String::new();
    write_into(&mut out, v);
    out
}

fn write_into(out: &mut String, v: &Json) {
    match v {
        Json::Null => out.push_str("null"),
        Json::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Json::Num(n) if n.is_infinite() => out.push_str(if *n > 0.0 { "1e999" } else { "-1e999" }),
        Json::Num(n) => write_num(out, *n),
        Json::Str(s) => write_str(out, s),
        Json::Arr(items) => {
            out.push('[');
            for (i, x) in items.iter().enumerate() {
                if i > 0 { out.push(','); }
                write_into(out, x);
            }
            out.push(']');
        }
        Json::Obj(kv) => {
            out.push('{');
            for (i, (k, x)) in kv.iter().enumerate() {
                if i > 0 { out.push(','); }
                write_str(out, k);
                out.push(':');
                write_into(out, x);
            }
            out.push('}');
        }
    }
}

/// Copies of `v`, each with one thing wrong, and what that is: every value (at any depth) missing or
/// replaced by one of another type, an empty one, or a number no one measured.
pub fn damaged(v: &Json) -> Vec<(String, Json)> {
    let junk = [
        Json::Null, Json::Bool(true), Json::Num(0.0), Json::Num(-1.0), Json::Num(0.5), Json::Num(1e12), Json::Num(1e308), Json::Num(-1e308),
        Json::Num(f64::INFINITY), Json::Num(f64::NEG_INFINITY), Json::Str(String::new()), Json::Str(String::from("x")),
        Json::Arr(Vec::new()), Json::Arr(alloc::vec![Json::Null]), Json::Arr(alloc::vec![Json::Arr(Vec::new())]), Json::Obj(Vec::new()),
    ];
    let mut out: Vec<(String, Json)> = junk.iter().filter(|j| *j != v).map(|j| (format!(" is {}", to_text(j)), j.clone())).collect();
    match v {
        Json::Obj(kv) => {
            for i in 0..kv.len() {
                let mut less = kv.clone();
                let (k, _) = less.remove(i);
                out.push((format!(".{k} is missing"), Json::Obj(less)));
                for (what, x) in damaged(&kv[i].1) {
                    let mut other = kv.clone();
                    other[i].1 = x;
                    out.push((format!(".{k}{what}"), Json::Obj(other)));
                }
            }
        }
        Json::Arr(items) => {
            // The first and the last stand for the others.
            let ends = if items.len() > 1 { &[0, items.len() - 1][..] } else { &[0][..items.len()] };
            for &i in ends {
                let mut less = items.clone();
                less.remove(i);
                out.push((format!("[{i}] is missing"), Json::Arr(less)));
                for (what, x) in damaged(&items[i]) {
                    let mut other = items.clone();
                    other[i] = x;
                    out.push((format!("[{i}]{what}"), Json::Arr(other)));
                }
            }
        }
        _ => {}
    }
    out
}

/// `text` cut off after every character: what a write that did not finish leaves.
pub fn cuts(text: &str) -> impl Iterator<Item = &str> {
    text.char_indices().map(|(i, _)| &text[..i])
}
