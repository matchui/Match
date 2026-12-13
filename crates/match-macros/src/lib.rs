//! Zero-dependency proc-macros for Match:
//! - `tr!("catalog.key", "style", arg1, ...)` — compile-time checked i18n key,
//!   platform coverage (ios + android), style name, placeholder count, and
//!   `%@` vs `Arg::Int` safety.
//! - `#[derive(MatchFacts)]` — generates `Self::FACTS: &[Fact<Self>]` from struct
//!   fields and doc comments.
//! - `#[derive(MatchCommands)]` — generates `Self::COMMANDS: &[Name]` and
//!   `Into<Cmd>` from a typed command enum.

use proc_macro::{Delimiter, Group, Ident, Literal, Punct, Spacing, Span, TokenStream, TokenTree};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::OnceLock;

// ── Helpers ───────────────────────────────────────────────────────────────

fn compile_error(msg: &str) -> TokenStream {
    let mut ts = TokenStream::new();
    ts.extend([
        TokenTree::Ident(Ident::new("compile_error", Span::call_site())),
        TokenTree::Punct(Punct::new('!', Spacing::Alone)),
        TokenTree::Group(Group::new(
            Delimiter::Parenthesis,
            TokenStream::from(TokenTree::Literal(Literal::string(msg))),
        )),
    ]);
    ts
}

fn to_camel_case(snake: &str) -> String {
    let mut out = String::with_capacity(snake.len());
    let mut upper = false;
    for ch in snake.chars() {
        if ch == '_' {
            upper = true;
        } else if upper {
            for u in ch.to_uppercase() {
                out.push(u);
            }
            upper = false;
        } else {
            out.push(ch);
        }
    }
    out
}

fn to_snake_case(pascal: &str) -> String {
    let mut out = String::with_capacity(pascal.len() + 4);
    for (i, ch) in pascal.chars().enumerate() {
        if ch.is_uppercase() {
            if i > 0 {
                out.push('_');
            }
            for l in ch.to_lowercase() {
                out.push(l);
            }
        } else {
            out.push(ch);
        }
    }
    out
}

fn unquote_string(lit: &str) -> Option<String> {
    let s = lit.trim();
    if !s.starts_with('"') || !s.ends_with('"') || s.len() < 2 {
        return None;
    }
    let inner = &s[1..s.len() - 1];
    let mut out = String::with_capacity(inner.len());
    let mut chars = inner.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next()? {
                'n' => out.push('\n'),
                'r' => out.push('\r'),
                't' => out.push('\t'),
                '"' => out.push('"'),
                '\'' => out.push('\''),
                '\\' => out.push('\\'),
                other => {
                    out.push('\\');
                    out.push(other);
                }
            }
        } else {
            out.push(c);
        }
    }
    Some(out)
}

fn escape_rust_str(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            other => out.push(other),
        }
    }
    out.push('"');
    out
}

// ── Catalog loader (parsed once per rustc invocation) ─────────────────────

#[derive(Debug)]
struct CatalogEntry {
    source: String,
    has_ios: bool,
    has_android: bool,
}

static CATALOG: OnceLock<Result<HashMap<String, CatalogEntry>, String>> = OnceLock::new();

fn catalog() -> &'static Result<HashMap<String, CatalogEntry>, String> {
    CATALOG.get_or_init(|| {
        let manifest_dir = std::env::var("CARGO_MANIFEST_DIR")
            .map_err(|_| "CARGO_MANIFEST_DIR not set".to_string())?;
        let mut dir = PathBuf::from(manifest_dir);
        // Walk up to find Shared/i18n/catalog.json
        let mut catalog_path = None;
        for _ in 0..5 {
            let candidate = dir.join("Shared/i18n/catalog.json");
            if candidate.exists() {
                catalog_path = Some(candidate);
                break;
            }
            if !dir.pop() {
                break;
            }
        }
        let path = catalog_path
            .ok_or_else(|| "Shared/i18n/catalog.json not found from CARGO_MANIFEST_DIR".to_string())?;
        let content = std::fs::read_to_string(&path)
            .map_err(|e| format!("failed to read {}: {e}", path.display()))?;
        Ok(parse_catalog_strings(&content))
    })
}

/// Fast, line-oriented parser for Shared/i18n/catalog.json's `"strings"` map.
/// Each top-level string entry sits at 4-space indentation: `    "key": {`.
fn parse_catalog_strings(content: &str) -> HashMap<String, CatalogEntry> {
    let mut map = HashMap::new();
    let mut in_strings = false;
    let mut cur_key: Option<String> = None;
    let mut cur_source = String::new();
    let mut cur_ios = false;
    let mut cur_android = false;
    let mut in_platforms = false;

    for line in content.lines() {
        if !in_strings {
            if line == "  \"strings\": {" {
                in_strings = true;
            }
            continue;
        }
        if line == "  }" || line == "  }," {
            if let Some(k) = cur_key.take() {
                map.insert(k, CatalogEntry { source: cur_source, has_ios: cur_ios, has_android: cur_android });
            }
            break;
        }
        if line.starts_with("    \"") && line.ends_with("\": {") {
            if let Some(k) = cur_key.take() {
                map.insert(k, CatalogEntry { source: cur_source, has_ios: cur_ios, has_android: cur_android });
            }
            let key_part = &line[4..line.len() - 3];
            cur_key = unquote_string(key_part);
            cur_source = String::new();
            cur_ios = false;
            cur_android = false;
            in_platforms = false;
            continue;
        }
        if cur_key.is_some() {
            if let Some(rest) = line.strip_prefix("      \"source\": ") {
                let trimmed = rest.trim_end_matches(',');
                if let Some(s) = unquote_string(trimmed) {
                    cur_source = s;
                }
            } else if line.starts_with("      \"platforms\": [") {
                if line.contains("\"ios\"") {
                    cur_ios = true;
                }
                if line.contains("\"android\"") {
                    cur_android = true;
                }
                in_platforms = !line.trim_end().ends_with(']') && !line.trim_end().ends_with("],");
            } else if in_platforms {
                if line.contains("\"ios\"") {
                    cur_ios = true;
                }
                if line.contains("\"android\"") {
                    cur_android = true;
                }
                if line.contains(']') {
                    in_platforms = false;
                }
            }
        }
    }
    map
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PlaceholderKind {
    StringObj, // %@ or %s
    Int,       // %d
    Float,     // %f
}

fn parse_placeholders(source: &str) -> Vec<PlaceholderKind> {
    let bytes = source.as_bytes();
    let mut i = 0;
    let mut out = Vec::new();
    while i < bytes.len() {
        if bytes[i] == b'%' {
            i += 1;
            if i >= bytes.len() {
                break;
            }
            if bytes[i] == b'%' {
                i += 1;
                continue;
            }
            // Optional positional index: e.g. 1$
            let start = i;
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            if i < bytes.len() && bytes[i] == b'$' {
                i += 1;
            } else {
                i = start;
            }
            // Optional flags / width / precision (e.g. .1, 02)
            while i < bytes.len() && (bytes[i].is_ascii_digit() || matches!(bytes[i], b'.' | b'+' | b'-' | b' ')) {
                i += 1;
            }
            if i < bytes.len() {
                match bytes[i] {
                    b'@' | b's' => out.push(PlaceholderKind::StringObj),
                    b'd' | b'i' | b'u' => out.push(PlaceholderKind::Int),
                    b'f' | b'g' => out.push(PlaceholderKind::Float),
                    _ => {}
                }
                i += 1;
            }
        } else {
            i += 1;
        }
    }
    out
}

const VALID_TEXT_STYLES: &[&str] = &[
    "display", "title", "sub", "body", "label", "caption", "hero", "value", "lead", "detail",
    "mono", "button", "eyebrow", "badge",
];

fn split_top_level_commas(input: TokenStream) -> Vec<Vec<TokenTree>> {
    let mut parts = Vec::new();
    let mut cur = Vec::new();
    for tt in input {
        if let TokenTree::Punct(ref p) = tt {
            if p.as_char() == ',' {
                parts.push(std::mem::take(&mut cur));
                continue;
            }
        }
        cur.push(tt);
    }
    if !cur.is_empty() {
        parts.push(cur);
    }
    parts
}

/// Compile-time checked Match text constructor:
/// `tr!("where_am_i.title", "title")`
/// `tr!("nav_cockpit.gps_accuracy", "caption", Arg::Lit(...))`
///
/// Verifies against `Shared/i18n/catalog.json` at compile time:
/// 1. The key exists in the catalog.
/// 2. Both `"ios"` and `"android"` are in `"platforms"`.
/// 3. The style is a valid Match `TEXT_STYLES` entry (when given as a string literal).
/// 4. Argument count matches the source template's placeholder count.
/// 5. No `Arg::Int(...)` is passed to a `%@` placeholder (which crashes iOS `String(format:)`).
#[proc_macro]
pub fn tr(input: TokenStream) -> TokenStream {
    let parts = split_top_level_commas(input);
    if parts.len() < 2 {
        return compile_error("tr! expects at least 2 arguments: tr!(\"catalog.key\", \"style\"[, arg1, ...])");
    }

    let mut require_ios = true;
    let mut require_android = true;
    let mut first_slice = parts[0].as_slice();
    if let [TokenTree::Ident(plat), TokenTree::Punct(colon), rest @ ..] = first_slice {
        if colon.as_char() == ':' {
            match plat.to_string().as_str() {
                "ios" => {
                    require_ios = true;
                    require_android = false;
                    first_slice = rest;
                }
                "android" => {
                    require_ios = false;
                    require_android = true;
                    first_slice = rest;
                }
                other => return compile_error(&format!("tr!: unknown platform qualifier `{other}:` (use `ios:` or `android:`)")),
            }
        }
    }

    let key_str = match first_slice {
        [TokenTree::Literal(l)] => match unquote_string(&l.to_string()) {
            Some(s) => s,
            None => return compile_error("tr! first argument must be a string literal catalog key"),
        },
        _ => return compile_error("tr! first argument must be a string literal catalog key"),
    };

    let style_tokens: TokenStream = parts[1].iter().cloned().collect();
    let style_expr = match parts[1].as_slice() {
        [TokenTree::Literal(l)] => {
            if let Some(s) = unquote_string(&l.to_string()) {
                if !VALID_TEXT_STYLES.contains(&s.as_str()) {
                    return compile_error(&format!(
                        "tr!: unknown Match text style \"{s}\"; valid styles: {}",
                        VALID_TEXT_STYLES.join(", ")
                    ));
                }
                style_tokens.to_string()
            } else {
                style_tokens.to_string()
            }
        }
        [TokenTree::Ident(id)] => {
            let name = id.to_string();
            const VALID_ENUM_STYLES: &[&str] = &[
                "Display", "Title", "Sub", "Body", "Label", "Caption", "Hero", "Value", "Lead",
                "Detail", "Mono", "Button", "Eyebrow", "Badge",
            ];
            if VALID_ENUM_STYLES.contains(&name.as_str()) {
                format!("crate::ui::TextStyle::{name}.name()")
            } else {
                style_tokens.to_string()
            }
        }
        _ => style_tokens.to_string(),
    };

    let cat = match catalog() {
        Ok(c) => c,
        Err(e) => return compile_error(&format!("tr!: {e}")),
    };

    let entry = match cat.get(&key_str) {
        Some(e) => e,
        None => {
            return compile_error(&format!(
                "tr!: catalog key \"{key_str}\" does not exist in Shared/i18n/catalog.json"
            ));
        }
    };

    let missing_ios = require_ios && !entry.has_ios;
    let missing_android = require_android && !entry.has_android;
    if missing_ios || missing_android {
        let missing = match (missing_ios, missing_android) {
            (true, true) => "ios and android",
            (true, false) => "ios",
            (false, true) => "android",
            (false, false) => unreachable!(),
        };
        return compile_error(&format!(
            "tr!: catalog key \"{key_str}\" is missing platform {missing} in Shared/i18n/catalog.json"
        ));
    }

    let placeholders = parse_placeholders(&entry.source);
    let args = &parts[2..];
    if args.len() != placeholders.len() {
        return compile_error(&format!(
            "tr!: catalog key \"{key_str}\" (\"{}\") expects {} format arg(s), got {}",
            entry.source,
            placeholders.len(),
            args.len()
        ));
    }

    for (idx, (ph, arg_tts)) in placeholders.iter().zip(args.iter()).enumerate() {
        let arg_src: String = arg_tts.iter().map(|t| t.to_string()).collect::<Vec<_>>().join("");
        let is_int_arg = arg_src.contains("Arg::Int") || arg_src.starts_with("Int(");
        if *ph == PlaceholderKind::StringObj && is_int_arg {
            return compile_error(&format!(
                "tr!: arg #{} for \"{key_str}\" (\"{}\") passes Arg::Int to a %@ placeholder, which crashes iOS String(format:); use Arg::Lit(format!(...)) instead",
                idx + 1,
                entry.source
            ));
        }
    }

    let mut code = format!(
        "crate::ui::Text::key({}, {})",
        escape_rust_str(&key_str),
        style_expr
    );
    for arg_tts in args {
        let arg_stream: TokenStream = arg_tts.iter().cloned().collect();
        code.push_str(&format!(".arg({arg_stream})"));
    }
    code.parse().unwrap()
}

/// Compile-time checked catalog key returning `&'static str` (for static lookup tables & `Stat` labels).
/// Supports optional `ios:` / `android:` prefix just like `tr!`.
#[proc_macro]
pub fn tr_key(input: TokenStream) -> TokenStream {
    let parts = split_top_level_commas(input);
    if parts.len() != 1 {
        return compile_error("tr_key! expects 1 argument: tr_key!(\"catalog.key\") or tr_key!(ios: \"catalog.key\")");
    }
    let mut require_ios = true;
    let mut require_android = true;
    let mut first_slice = parts[0].as_slice();
    if let [TokenTree::Ident(plat), TokenTree::Punct(colon), rest @ ..] = first_slice {
        if colon.as_char() == ':' {
            match plat.to_string().as_str() {
                "ios" => { require_android = false; first_slice = rest; }
                "android" => { require_ios = false; first_slice = rest; }
                other => return compile_error(&format!("tr_key!: unknown platform qualifier `{other}:`")),
            }
        }
    }
    let key_str = match first_slice {
        [TokenTree::Literal(l)] => match unquote_string(&l.to_string()) {
            Some(s) => s,
            None => return compile_error("tr_key! argument must be a string literal catalog key"),
        },
        _ => return compile_error("tr_key! argument must be a string literal catalog key"),
    };
    let cat = match catalog() {
        Ok(c) => c,
        Err(e) => return compile_error(&format!("tr_key!: {e}")),
    };
    let entry = match cat.get(&key_str) {
        Some(e) => e,
        None => return compile_error(&format!("tr_key!: catalog key \"{key_str}\" does not exist in Shared/i18n/catalog.json")),
    };
    let missing_ios = require_ios && !entry.has_ios;
    let missing_android = require_android && !entry.has_android;
    if missing_ios || missing_android {
        let missing = match (missing_ios, missing_android) {
            (true, true) => "ios and android",
            (true, false) => "ios",
            (false, true) => "android",
            (false, false) => unreachable!(),
        };
        return compile_error(&format!("tr_key!: catalog key \"{key_str}\" is missing platform {missing} in Shared/i18n/catalog.json"));
    }
    escape_rust_str(&key_str).parse().unwrap()
}

// ── Attribute parsing helpers ─────────────────────────────────────────────

struct FieldMeta {
    ident: String,
    ty: String,
    doc: String,
    key_override: Option<String>,
    parse_fn: Option<String>,
    is_code: bool,
    skip: bool,
    default_expr: Option<String>,
}

fn extract_doc_from_attr(attr_group: &Group) -> Option<String> {
    let tokens: Vec<TokenTree> = attr_group.stream().into_iter().collect();
    if tokens.len() >= 3 {
        if let (TokenTree::Ident(id), TokenTree::Punct(eq), TokenTree::Literal(lit)) =
            (&tokens[0], &tokens[1], &tokens[2])
        {
            if id.to_string() == "doc" && eq.as_char() == '=' {
                return unquote_string(&lit.to_string()).map(|s| s.trim().to_string());
            }
        }
    }
    None
}

#[derive(Default)]
struct FactAttr {
    key_override: Option<String>,
    parse_fn: Option<String>,
    is_code: bool,
    skip: bool,
    default_expr: Option<String>,
}

fn parse_fact_attr(attr_group: &Group) -> FactAttr {
    let tokens: Vec<TokenTree> = attr_group.stream().into_iter().collect();
    let mut out = FactAttr::default();
    if tokens.len() < 2 || tokens[0].to_string() != "fact" {
        return out;
    }
    if let TokenTree::Group(g) = &tokens[1] {
        let inner = split_top_level_commas(g.stream());
        for part in inner {
            match part.as_slice() {
                [TokenTree::Ident(id)] if id.to_string() == "code" => out.is_code = true,
                [TokenTree::Ident(id)] if id.to_string() == "skip" => out.skip = true,
                [TokenTree::Ident(id), TokenTree::Punct(eq), TokenTree::Literal(lit)]
                    if id.to_string() == "key" && eq.as_char() == '=' =>
                {
                    out.key_override = unquote_string(&lit.to_string());
                }
                [TokenTree::Ident(id), TokenTree::Punct(eq), TokenTree::Literal(lit)]
                    if id.to_string() == "parse" && eq.as_char() == '=' =>
                {
                    out.parse_fn = unquote_string(&lit.to_string());
                }
                [TokenTree::Ident(id), TokenTree::Punct(eq), rest @ ..]
                    if id.to_string() == "default" && eq.as_char() == '=' && !rest.is_empty() =>
                {
                    out.default_expr = Some(rest.iter().cloned().collect::<TokenStream>().to_string());
                }
                _ => {}
            }
        }
    }
    out
}

fn parse_struct_fields(tokens: &[TokenTree]) -> Result<(String, Vec<FieldMeta>), String> {
    let mut i = 0;
    while i < tokens.len() {
        if let TokenTree::Ident(id) = &tokens[i] {
            if id.to_string() == "struct" {
                i += 1;
                break;
            }
        }
        i += 1;
    }
    let struct_name = match tokens.get(i) {
        Some(TokenTree::Ident(id)) => id.to_string(),
        _ => return Err("MatchFacts: expected struct name".into()),
    };
    let brace_group = tokens[i + 1..]
        .iter()
        .find_map(|t| match t {
            TokenTree::Group(g) if g.delimiter() == Delimiter::Brace => Some(g),
            _ => None,
        })
        .ok_or_else(|| "MatchFacts: expected braced struct fields".to_string())?;

    let mut fields = Vec::new();
    let body: Vec<TokenTree> = brace_group.stream().into_iter().collect();
    let mut j = 0;
    let mut docs: Vec<String> = Vec::new();
    let mut key_override: Option<String> = None;
    let mut parse_fn: Option<String> = None;
    let mut default_expr: Option<String> = None;
    let mut is_code = false;
    let mut skip = false;

    while j < body.len() {
        // Attributes: #[...]
        if let TokenTree::Punct(p) = &body[j] {
            if p.as_char() == '#' {
                if let Some(TokenTree::Group(g)) = body.get(j + 1) {
                    if let Some(d) = extract_doc_from_attr(g) {
                        if !d.is_empty() {
                            docs.push(d);
                        }
                    } else {
                        let attr = parse_fact_attr(g);
                        if attr.key_override.is_some() {
                            key_override = attr.key_override;
                        }
                        if attr.parse_fn.is_some() {
                            parse_fn = attr.parse_fn;
                        }
                        if attr.default_expr.is_some() {
                            default_expr = attr.default_expr;
                        }
                        is_code |= attr.is_code;
                        skip |= attr.skip;
                    }
                    j += 2;
                    continue;
                }
            }
        }
        // Visibility: pub / pub(crate)
        if let TokenTree::Ident(id) = &body[j] {
            if id.to_string() == "pub" {
                j += 1;
                if let Some(TokenTree::Group(g)) = body.get(j) {
                    if g.delimiter() == Delimiter::Parenthesis {
                        j += 1;
                    }
                }
                continue;
            }
        }
        // Field name : Type ,
        let ident = match body.get(j) {
            Some(TokenTree::Ident(id)) => id.to_string(),
            _ => {
                j += 1;
                continue;
            }
        };
        j += 1;
        // expect ':'
        if !matches!(body.get(j), Some(TokenTree::Punct(p)) if p.as_char() == ':') {
            return Err(format!("MatchFacts: expected ':' after field `{ident}`"));
        }
        j += 1;
        // collect type until top-level ','
        let mut ty_str = String::new();
        let mut angle_depth = 0usize;
        while j < body.len() {
            match &body[j] {
                TokenTree::Punct(p) if p.as_char() == ',' && angle_depth == 0 => {
                    j += 1;
                    break;
                }
                TokenTree::Punct(p) if p.as_char() == '<' => {
                    angle_depth += 1;
                    ty_str.push('<');
                }
                TokenTree::Punct(p) if p.as_char() == '>' => {
                    angle_depth = angle_depth.saturating_sub(1);
                    ty_str.push('>');
                }
                other => ty_str.push_str(&other.to_string()),
            }
            j += 1;
        }
        fields.push(FieldMeta {
            ident,
            ty: ty_str,
            doc: docs.join(" "),
            key_override: key_override.take(),
            parse_fn: parse_fn.take(),
            is_code,
            skip,
            default_expr: default_expr.take(),
        });
        docs.clear();
        is_code = false;
        skip = false;
    }

    Ok((struct_name, fields))
}

/// Generates `impl <Struct> { pub const FACTS: &'static [crate::schema::Fact<Self>] = &[ ... ]; }`
/// directly from struct fields and doc comments.
#[proc_macro_derive(MatchFacts, attributes(fact))]
pub fn derive_match_facts(input: TokenStream) -> TokenStream {
    let tokens: Vec<TokenTree> = input.into_iter().collect();
    let (struct_name, fields) = match parse_struct_fields(&tokens) {
        Ok(v) => v,
        Err(e) => return compile_error(&e),
    };

    let count = fields.iter().filter(|f| !f.skip).count();
    let mut entries = String::new();
    for f in fields {
        if f.skip {
            continue;
        }
        let key = f.key_override.unwrap_or_else(|| to_camel_case(&f.ident));
        let setter = if let Some(pf) = f.parse_fn {
            format!("crate::schema::FactSet::Text(|f, v| {{ f.{} = {pf}(&v)?; Ok(()) }})", f.ident)
        } else {
            match (f.ty.as_str(), f.is_code) {
                ("bool", _) => format!("crate::schema::FactSet::Flag(|f, v| f.{} = v)", f.ident),
                ("f64", true) => format!("crate::schema::FactSet::Code(|f, v| f.{} = v)", f.ident),
                ("f64", false) => format!("crate::schema::FactSet::Num(|f, v| f.{} = v)", f.ident),
                ("u32", _) => format!("crate::schema::FactSet::Count(|f, v| f.{} = v)", f.ident),
                ("Option<bool>", _) => format!("crate::schema::FactSet::OptFlag(|f, v| f.{} = v)", f.ident),
                ("String", _) => format!("crate::schema::FactSet::Text(|f, v| {{ f.{} = v; Ok(()) }})", f.ident),
                ("Vec<String>", _) => format!("crate::schema::FactSet::Texts(|f, v| f.{} = v)", f.ident),
                ("Vec<f64>", _) => format!("crate::schema::FactSet::Nums(|f, v| f.{} = v)", f.ident),
                (other, _) => {
                    return compile_error(&format!(
                        "MatchFacts: unsupported field type `{other}` on `{}` (supported: bool, f64, u32, Option<bool>, String, Vec<String>, Vec<f64>, or #[fact(parse = \"fn_name\")])",
                        f.ident
                    ));
                }
            }
        };
        entries.push_str(&format!(
            "    crate::schema::Fact {{ key: {}, set: {}, doc: {} }},\n",
            escape_rust_str(&key),
            setter,
            escape_rust_str(&f.doc),
        ));
    }

    let code = format!(
        "impl {struct_name} {{\n    pub const FACTS: &'static [crate::schema::Fact<Self>] = &[\n{entries}    ];\n    pub const FIELD_DOCS: [crate::schema::FieldDoc; {count}] = crate::schema::field_docs(Self::FACTS);\n}}\n"
    );
    code.parse().unwrap()
}

/// Generates `impl Default for <Struct>`: `f64` starts unknown (`NaN`), every
/// other type takes its own `Default`, and `#[fact(default = …)]` overrides either.
#[proc_macro_derive(MatchFactsDefault, attributes(fact))]
pub fn derive_match_facts_default(input: TokenStream) -> TokenStream {
    let tokens: Vec<TokenTree> = input.into_iter().collect();
    let (struct_name, fields) = match parse_struct_fields(&tokens) {
        Ok(v) => v,
        Err(e) => return compile_error(&e.replace("MatchFacts:", "MatchFactsDefault:")),
    };

    let mut initializers = String::new();
    for f in fields {
        let value = f.default_expr.unwrap_or_else(|| {
            if f.ty == "f64" { "f64::NAN".to_string() } else { "Default::default()".to_string() }
        });
        initializers.push_str(&format!("            {}: {},\n", f.ident, value));
    }
    format!(
        "impl Default for {struct_name} {{\n    fn default() -> Self {{\n        Self {{\n{initializers}        }}\n    }}\n}}\n"
    )
    .parse()
    .unwrap()
}

/// Generates `impl <Enum> { pub const COMMANDS: &'static [crate::schema::Name] = &[...]; pub fn to_cmd(self) -> crate::ui::Cmd }`
/// and `impl From<<Enum>> for crate::ui::Cmd`.
/// Supports `#[cmd(key = "camelKey")]` on variant fields and formats any `Display` field (`String`, `bool`, `usize`, `i64`, ...).
#[proc_macro_derive(MatchCommands, attributes(cmd))]
pub fn derive_match_commands(input: TokenStream) -> TokenStream {
    let tokens: Vec<TokenTree> = input.into_iter().collect();
    let mut i = 0;
    while i < tokens.len() {
        if let TokenTree::Ident(id) = &tokens[i] {
            if id.to_string() == "enum" {
                i += 1;
                break;
            }
        }
        i += 1;
    }
    let enum_name = match tokens.get(i) {
        Some(TokenTree::Ident(id)) => id.to_string(),
        _ => return compile_error("MatchCommands: expected enum name"),
    };
    let brace_group = match tokens[i + 1..].iter().find_map(|t| match t {
        TokenTree::Group(g) if g.delimiter() == Delimiter::Brace => Some(g),
        _ => None,
    }) {
        Some(g) => g,
        None => return compile_error("MatchCommands: expected enum body"),
    };

    let body: Vec<TokenTree> = brace_group.stream().into_iter().collect();
    let mut j = 0;
    let mut docs: Vec<String> = Vec::new();
    let mut cmd_names = String::new();
    let mut match_arms = String::new();

    while j < body.len() {
        if let TokenTree::Punct(p) = &body[j] {
            if p.as_char() == '#' {
                if let Some(TokenTree::Group(g)) = body.get(j + 1) {
                    if let Some(d) = extract_doc_from_attr(g) {
                        if !d.is_empty() {
                            docs.push(d);
                        }
                    }
                    j += 2;
                    continue;
                }
            }
        }
        let variant = match body.get(j) {
            Some(TokenTree::Ident(id)) => id.to_string(),
            _ => {
                j += 1;
                continue;
            }
        };
        j += 1;
        let wire_name = to_snake_case(&variant);
        let doc_str = docs.join(" ");
        docs.clear();

        let mut fields: Vec<(String, String)> = Vec::new();
        if let Some(TokenTree::Group(g)) = body.get(j) {
            if g.delimiter() == Delimiter::Brace {
                let fbody: Vec<TokenTree> = g.stream().into_iter().collect();
                let mut k = 0;
                let mut key_override: Option<String> = None;
                while k < fbody.len() {
                    if let TokenTree::Punct(p) = &fbody[k] {
                        if p.as_char() == '#' {
                            if let Some(TokenTree::Group(ag)) = fbody.get(k + 1) {
                                let atts: Vec<TokenTree> = ag.stream().into_iter().collect();
                                if atts.len() >= 2 && atts[0].to_string() == "cmd" {
                                    if let TokenTree::Group(inner) = &atts[1] {
                                        for part in split_top_level_commas(inner.stream()) {
                                            if let [TokenTree::Ident(id), TokenTree::Punct(eq), TokenTree::Literal(lit)] =
                                                part.as_slice()
                                            {
                                                if id.to_string() == "key" && eq.as_char() == '=' {
                                                    key_override = unquote_string(&lit.to_string());
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            k += 2;
                            continue;
                        }
                    }
                    if let TokenTree::Ident(fid) = &fbody[k] {
                        let ident = fid.to_string();
                        let wire_key = key_override.take().unwrap_or_else(|| ident.clone());
                        fields.push((ident, wire_key));
                        while k < fbody.len() {
                            if matches!(&fbody[k], TokenTree::Punct(p) if p.as_char() == ',') {
                                k += 1;
                                break;
                            }
                            k += 1;
                        }
                        continue;
                    }
                    k += 1;
                }
                j += 1;
            }
        }
        if matches!(body.get(j), Some(TokenTree::Punct(p)) if p.as_char() == ',') {
            j += 1;
        }

        let field_lits: Vec<String> = fields.iter().map(|(_, wk)| escape_rust_str(wk)).collect();
        cmd_names.push_str(&format!(
            "    crate::schema::Name::new({}, &[{}], {}),\n",
            escape_rust_str(&wire_name),
            field_lits.join(", "),
            escape_rust_str(&doc_str),
        ));

        if fields.is_empty() {
            match_arms.push_str(&format!(
                "            Self::{variant} => crate::ui::Cmd::new({}),\n",
                escape_rust_str(&wire_name)
            ));
        } else {
            let pat = fields.iter().map(|(id, _)| id.as_str()).collect::<Vec<_>>().join(", ");
            let mut builder = format!("crate::ui::Cmd::new({})", escape_rust_str(&wire_name));
            for (id, wk) in &fields {
                builder.push_str(&format!(".with({}, alloc::format!(\"{{{id}}}\"))", escape_rust_str(wk)));
            }
            match_arms.push_str(&format!("            Self::{variant} {{ {pat} }} => {builder},\n"));
        }
    }

    let code = format!(
        "impl {enum_name} {{\n    pub const COMMANDS: &'static [crate::schema::Name] = &[\n{cmd_names}    ];\n    pub fn to_cmd(self) -> crate::ui::Cmd {{\n        match self {{\n{match_arms}        }}\n    }}\n}}\nimpl From<{enum_name}> for crate::ui::Cmd {{\n    fn from(c: {enum_name}) -> Self {{ c.to_cmd() }}\n}}\n"
    );
    code.parse().unwrap()
}

/// Generates `impl <Enum> { pub const SLOTS: &'static [&'static str] = &[...]; }`: the native
/// views a screen's Match JSX bundle may ask its host for (wire names in snake_case).
#[proc_macro_derive(MatchSlots)]
pub fn derive_match_slots(input: TokenStream) -> TokenStream {
    let tokens: Vec<TokenTree> = input.into_iter().collect();
    let mut i = 0;
    while i < tokens.len() {
        if let TokenTree::Ident(id) = &tokens[i] {
            if id.to_string() == "enum" {
                i += 1;
                break;
            }
        }
        i += 1;
    }
    let enum_name = match tokens.get(i) {
        Some(TokenTree::Ident(id)) => id.to_string(),
        _ => return compile_error("MatchSlots: expected enum name"),
    };
    let brace_group = match tokens[i + 1..].iter().find_map(|t| match t {
        TokenTree::Group(g) if g.delimiter() == Delimiter::Brace => Some(g),
        _ => None,
    }) {
        Some(g) => g,
        None => return compile_error("MatchSlots: expected enum body"),
    };

    let body: Vec<TokenTree> = brace_group.stream().into_iter().collect();
    let mut j = 0;
    let mut slot_names = Vec::new();

    while j < body.len() {
        if let TokenTree::Punct(p) = &body[j] {
            if p.as_char() == '#' {
                j += 2;
                continue;
            }
        }
        let variant = match body.get(j) {
            Some(TokenTree::Ident(id)) => id.to_string(),
            _ => {
                j += 1;
                continue;
            }
        };
        j += 1;
        let wire_name = to_snake_case(&variant);
        slot_names.push(escape_rust_str(&wire_name));

        let mut field_names: Vec<String> = Vec::new();
        if let Some(TokenTree::Group(g)) = body.get(j) {
            if g.delimiter() == Delimiter::Brace {
                let fbody: Vec<TokenTree> = g.stream().into_iter().collect();
                let mut k = 0;
                while k < fbody.len() {
                    if let TokenTree::Punct(p) = &fbody[k] {
                        if p.as_char() == '#' {
                            k += 2;
                            continue;
                        }
                    }
                    if let TokenTree::Ident(fid) = &fbody[k] {
                        field_names.push(fid.to_string());
                        while k < fbody.len() {
                            if matches!(&fbody[k], TokenTree::Punct(p) if p.as_char() == ',') {
                                k += 1;
                                break;
                            }
                            k += 1;
                        }
                        continue;
                    }
                    k += 1;
                }
                j += 1;
            }
        }
        if matches!(body.get(j), Some(TokenTree::Punct(p)) if p.as_char() == ',') {
            j += 1;
        }

        // A slot's fields are the host's props; the bundle writes them.
        let _ = field_names;
    }

    let code = format!(
        "impl {enum_name} {{\n    pub const SLOTS: &'static [&'static str] = &[{}];\n}}\n",
        slot_names.join(", ")
    );
    code.parse().unwrap()
}

/// Generates `impl <Enum> { pub const TAPS: &'static [crate::schema::Name]; pub const fn name(self) -> &'static str; pub fn parse(action: &str) -> Option<Self>; }`
/// for compile-time checked Match tap actions.
#[proc_macro_derive(MatchTaps, attributes(tap))]
pub fn derive_match_taps(input: TokenStream) -> TokenStream {
    let tokens: Vec<TokenTree> = input.into_iter().collect();
    let mut i = 0;
    while i < tokens.len() {
        if let TokenTree::Ident(id) = &tokens[i] {
            if id.to_string() == "enum" {
                i += 1;
                break;
            }
        }
        i += 1;
    }
    let enum_name = match tokens.get(i) {
        Some(TokenTree::Ident(id)) => id.to_string(),
        _ => return compile_error("MatchTaps: expected enum name"),
    };
    let brace_group = match tokens[i + 1..].iter().find_map(|t| match t {
        TokenTree::Group(g) if g.delimiter() == Delimiter::Brace => Some(g),
        _ => None,
    }) {
        Some(g) => g,
        None => return compile_error("MatchTaps: expected enum body"),
    };

    let body: Vec<TokenTree> = brace_group.stream().into_iter().collect();
    let mut j = 0;
    let mut docs: Vec<String> = Vec::new();
    let mut arg_values: Vec<String> = Vec::new();
    let mut tap_entries = String::new();
    let mut name_arms = String::new();
    let mut parse_arms = String::new();

    while j < body.len() {
        if let TokenTree::Punct(p) = &body[j] {
            if p.as_char() == '#' {
                if let Some(TokenTree::Group(g)) = body.get(j + 1) {
                    if let Some(d) = extract_doc_from_attr(g) {
                        if !d.is_empty() {
                            docs.push(d);
                        }
                    } else {
                        let attr_tts: Vec<TokenTree> = g.stream().into_iter().collect();
                        if attr_tts.len() >= 2 && attr_tts[0].to_string() == "tap" {
                            if let TokenTree::Group(inner) = &attr_tts[1] {
                                for part in split_top_level_commas(inner.stream()) {
                                    if let [TokenTree::Ident(id), TokenTree::Punct(eq), TokenTree::Literal(lit)] =
                                        part.as_slice()
                                    {
                                        if eq.as_char() == '=' {
                                            if let Some(s) = unquote_string(&lit.to_string()) {
                                                if id.to_string() == "arg" {
                                                    arg_values.push(s);
                                                } else if id.to_string() == "args" {
                                                    for item in s.split(',') {
                                                        let t = item.trim();
                                                        if !t.is_empty() {
                                                            arg_values.push(t.to_string());
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    j += 2;
                    continue;
                }
            }
        }
        let variant = match body.get(j) {
            Some(TokenTree::Ident(id)) => id.to_string(),
            _ => {
                j += 1;
                continue;
            }
        };
        j += 1;
        if matches!(body.get(j), Some(TokenTree::Punct(p)) if p.as_char() == ',') {
            j += 1;
        }
        let wire_name = to_snake_case(&variant);
        let doc_str = docs.join(" ");
        docs.clear();
        let arg_lits: Vec<String> = arg_values.drain(..).map(|a| escape_rust_str(&a)).collect();
        tap_entries.push_str(&format!(
            "    crate::schema::Name::new({}, &[{}], {}),\n",
            escape_rust_str(&wire_name),
            arg_lits.join(", "),
            escape_rust_str(&doc_str),
        ));
        name_arms.push_str(&format!("            Self::{variant} => {},\n", escape_rust_str(&wire_name)));
        parse_arms.push_str(&format!("            {} => Some(Self::{variant}),\n", escape_rust_str(&wire_name)));
    }

    let code = format!(
        "impl {enum_name} {{\n    pub const TAPS: &'static [crate::schema::Name] = &[\n{tap_entries}    ];\n    pub const fn name(self) -> &'static str {{\n        match self {{\n{name_arms}        }}\n    }}\n    pub fn parse(action: &str) -> Option<Self> {{\n        match action {{\n{parse_arms}            _ => None,\n        }}\n    }}\n}}\nimpl From<{enum_name}> for &'static str {{\n    fn from(t: {enum_name}) -> &'static str {{ t.name() }}\n}}\n"
    );
    code.parse().unwrap()
}
