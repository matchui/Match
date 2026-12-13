//! Flat scalar facts and ordered JSON documents for Match configs and events.

use alloc::collections::BTreeMap;
use alloc::string::String;
use core::fmt::Write;

#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
}

/// A flat object: `{"key": scalar, …}`. Nested arrays and objects are
/// rejected — facts are scalars by design.
pub fn parse_object(s: &str) -> Result<BTreeMap<String, Value>, &'static str> {
    let mut p = Parser { b: s.as_bytes(), i: 0 };
    p.ws();
    p.eat(b'{')?;
    let mut out = BTreeMap::new();
    p.ws();
    if p.peek() == Some(b'}') {
        p.i += 1;
        return p.end(out);
    }
    loop {
        p.ws();
        let k = p.string()?;
        p.ws();
        p.eat(b':')?;
        p.ws();
        let v = p.value()?;
        out.insert(k, v);
        p.ws();
        match p.next() {
            Some(b',') => continue,
            Some(b'}') => return p.end(out),
            _ => return Err("expected , or }"),
        }
    }
}

struct Parser<'a> {
    b: &'a [u8],
    i: usize,
}

impl Parser<'_> {
    fn peek(&self) -> Option<u8> {
        self.b.get(self.i).copied()
    }
    fn next(&mut self) -> Option<u8> {
        let c = self.peek();
        self.i += 1;
        c
    }
    fn ws(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\n' | b'\r' | b'\t')) {
            self.i += 1;
        }
    }
    fn eat(&mut self, c: u8) -> Result<(), &'static str> {
        if self.next() == Some(c) {
            Ok(())
        } else {
            Err("unexpected character")
        }
    }
    fn end<T>(&mut self, v: T) -> Result<T, &'static str> {
        self.ws();
        if self.i == self.b.len() {
            Ok(v)
        } else {
            Err("trailing characters")
        }
    }
    fn lit(&mut self, word: &[u8], v: Value) -> Result<Value, &'static str> {
        if self.b[self.i..].starts_with(word) {
            self.i += word.len();
            Ok(v)
        } else {
            Err("bad literal")
        }
    }
    fn value(&mut self) -> Result<Value, &'static str> {
        match self.peek() {
            Some(b'"') => Ok(Value::Str(self.string()?)),
            Some(b't') => self.lit(b"true", Value::Bool(true)),
            Some(b'f') => self.lit(b"false", Value::Bool(false)),
            Some(b'n') => self.lit(b"null", Value::Null),
            Some(b'-' | b'0'..=b'9') => {
                let start = self.i;
                while matches!(self.peek(), Some(b'-' | b'+' | b'.' | b'e' | b'E' | b'0'..=b'9')) {
                    self.i += 1;
                }
                let s = core::str::from_utf8(&self.b[start..self.i]).map_err(|_| "bad number")?;
                s.parse::<f64>().map(Value::Num).map_err(|_| "bad number")
            }
            _ => Err("expected a scalar"),
        }
    }
    fn hex4(&mut self) -> Result<u32, &'static str> {
        let mut v = 0u32;
        for _ in 0..4 {
            let c = self.next().ok_or("short \\u")?;
            v = v * 16 + (c as char).to_digit(16).ok_or("bad \\u")?;
        }
        Ok(v)
    }
    fn string(&mut self) -> Result<String, &'static str> {
        self.eat(b'"')?;
        let mut out = String::new();
        loop {
            let start = self.i;
            while !matches!(self.peek(), Some(b'"' | b'\\') | None) {
                self.i += 1;
            }
            out.push_str(core::str::from_utf8(&self.b[start..self.i]).map_err(|_| "bad utf-8")?);
            match self.next() {
                Some(b'"') => return Ok(out),
                Some(b'\\') => {
                    let c = match self.next() {
                        Some(b'"') => '"',
                        Some(b'\\') => '\\',
                        Some(b'/') => '/',
                        Some(b'n') => '\n',
                        Some(b't') => '\t',
                        Some(b'r') => '\r',
                        Some(b'b') => '\u{8}',
                        Some(b'f') => '\u{c}',
                        Some(b'u') => {
                            let hi = self.hex4()?;
                            let code = if (0xD800..0xDC00).contains(&hi) {
                                self.eat(b'\\')?;
                                self.eat(b'u')?;
                                let lo = self.hex4()?;
                                0x10000 + ((hi - 0xD800) << 10) + (lo.wrapping_sub(0xDC00) & 0x3FF)
                            } else {
                                hi
                            };
                            char::from_u32(code).unwrap_or('\u{FFFD}')
                        }
                        _ => return Err("bad escape"),
                    };
                    out.push(c);
                }
                _ => return Err("unterminated string"),
            }
        }
    }
}

/// Appends `s` as a JSON string literal.
pub fn write_str(out: &mut String, s: &str) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

/// Appends a number; NaN and infinities are `null` (unknown, never a zero).
pub fn write_num(out: &mut String, v: f64) {
    if v.is_finite() {
        let _ = write!(out, "{v}");
    } else {
        out.push_str("null");
    }
}

// --- Nested values ---------------------------------------------------------

/// Any JSON value. Facts stay flat ([`parse_object`]).
#[derive(Clone, Debug, PartialEq)]
pub enum Json {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(alloc::vec::Vec<Json>),
    /// Keys in document order (a repeated key: the first wins on lookup).
    Obj(alloc::vec::Vec<(String, Json)>),
}

impl Json {
    pub fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Obj(kv) => kv.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }
    /// A string; `None` for null, absent or another type.
    pub fn str(&self, key: &str) -> Option<&str> {
        match self.get(key) {
            Some(Json::Str(s)) => Some(s),
            _ => None,
        }
    }
    /// A number; NaN for null, absent or another type (unknown, never zero).
    pub fn num(&self, key: &str) -> f64 {
        match self.get(key) {
            Some(Json::Num(x)) => *x,
            _ => f64::NAN,
        }
    }
    pub fn flag(&self, key: &str) -> Option<bool> {
        match self.get(key) {
            Some(Json::Bool(b)) => Some(*b),
            _ => None,
        }
    }
    pub fn arr(&self, key: &str) -> &[Json] {
        match self.get(key) {
            Some(Json::Arr(a)) => a,
            _ => &[],
        }
    }
}

/// One JSON document of any shape (depth limited to 32).
pub fn parse(s: &str) -> Result<Json, &'static str> {
    let mut p = Parser { b: s.as_bytes(), i: 0 };
    p.ws();
    let v = p.any(0)?;
    p.end(v)
}

impl Parser<'_> {
    fn any(&mut self, depth: u8) -> Result<Json, &'static str> {
        if depth > 32 {
            return Err("too deep");
        }
        match self.peek() {
            Some(b'[') => {
                self.i += 1;
                let mut out = alloc::vec::Vec::new();
                self.ws();
                if self.peek() == Some(b']') {
                    self.i += 1;
                    return Ok(Json::Arr(out));
                }
                loop {
                    self.ws();
                    out.push(self.any(depth + 1)?);
                    self.ws();
                    match self.next() {
                        Some(b',') => continue,
                        Some(b']') => return Ok(Json::Arr(out)),
                        _ => return Err("expected , or ]"),
                    }
                }
            }
            Some(b'{') => {
                self.i += 1;
                let mut out = alloc::vec::Vec::new();
                self.ws();
                if self.peek() == Some(b'}') {
                    self.i += 1;
                    return Ok(Json::Obj(out));
                }
                loop {
                    self.ws();
                    let k = self.string()?;
                    self.ws();
                    self.eat(b':')?;
                    self.ws();
                    let v = self.any(depth + 1)?;
                    out.push((k, v));
                    self.ws();
                    match self.next() {
                        Some(b',') => continue,
                        Some(b'}') => return Ok(Json::Obj(out)),
                        _ => return Err("expected , or }"),
                    }
                }
            }
            _ => Ok(match self.value()? {
                Value::Null => Json::Null,
                Value::Bool(b) => Json::Bool(b),
                Value::Num(x) => Json::Num(x),
                Value::Str(s) => Json::Str(s),
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_nested_values() {
        let v = parse(r#" {"a":[1,{"b":"x"},[]],"c":{},"d":null} "#).unwrap();
        assert_eq!(v.arr("a").len(), 3);
        assert_eq!(v.arr("a")[1].str("b"), Some("x"));
        assert!(v.num("d").is_nan());
        assert!(parse("[1,]").is_err());
        assert!(parse("{\"a\":1} x").is_err());
    }

    #[test]
    fn reads_scalars_and_escapes() {
        let o = parse_object(r#" {"a":1.5,"b":true,"c":null,"d":"x\"yé😀","e":-2e3} "#).unwrap();
        assert_eq!(o["a"], Value::Num(1.5));
        assert_eq!(o["b"], Value::Bool(true));
        assert_eq!(o["c"], Value::Null);
        assert_eq!(o["d"], Value::Str("x\"yé😀".into()));
        assert_eq!(o["e"], Value::Num(-2000.0));
        assert!(parse_object("{}").unwrap().is_empty());
        assert!(parse_object(r#"{"a":[1]}"#).is_err());
        assert!(parse_object(r#"{"a":1} x"#).is_err());
        assert!(parse_object(r#"{"a":"#).is_err());
    }

    #[test]
    fn writes_round_trip() {
        let mut s = String::new();
        write_str(&mut s, "a\"b\\\n\u{1}é");
        assert_eq!(s, r#""a\"b\\\n\u0001é""#);
        let mut n = String::new();
        write_num(&mut n, f64::NAN);
        write_num(&mut n, 3.2);
        assert_eq!(n, "null3.2");
    }
}
