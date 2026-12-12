//! Build-time Match registry. Include in build.rs alongside a json module with
//! an ordered Json tree and write_str. No parser or schema document in the app.
use crate::json::{parse, write_str, Json};
use std::collections::BTreeSet;
use std::fmt::Write;

fn array<'a>(root: &'a Json, name: &str) -> &'a [Json] {
    match root.get(name) {
        Some(Json::Arr(rows)) => rows,
        _ => panic!("expected array {name}"),
    }
}

fn unique<'a>(names: impl Iterator<Item = &'a str>, section: &str) -> Vec<&'a str> {
    let mut seen = BTreeSet::new();
    names
        .inspect(|s| {
            assert!(
                !s.is_empty() && seen.insert(*s),
                "{section}: empty or repeated name {s}"
            )
        })
        .collect()
}

// Match schema uses one line per declaration, with nested records inline.
fn inline(out: &mut String, value: &Json) {
    match value {
        Json::Str(s) => write_str(out, s),
        Json::Arr(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                inline(out, item);
            }
            out.push(']');
        }
        Json::Obj(fields) => {
            out.push('{');
            for (i, (name, item)) in fields.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_str(out, name);
                out.push(':');
                inline(out, item);
            }
            out.push('}');
        }
        _ => panic!("unexpected scalar in screen declaration: {value:?}"),
    }
}

fn validate_fields(rows: &[Json], section: &str) {
    unique(rows.iter().map(|r| r.str("key").expect("field key")), section);
    for row in rows {
        let ty = row.str("type").expect("field type");
        assert!(
            matches!(
                ty,
                "flag" | "optFlag" | "num" | "code" | "text" | "count" | "texts" | "nums" | "list"
            ),
            "{section}: unknown field type {ty}"
        );
        if ty == "list" {
            validate_fields(array(row, "fields"), section);
        }
    }
}

/// Emit the runtime allowlists and the JSX-owned declarations to preserve
/// when regenerating native schema sections. Only ids and config keys ship.
pub fn generate(input: &str, native: &[&str], reserved: &[&str]) -> (String, String) {
    let root = parse(input).expect("invalid Match schema");
    let Json::Obj(fields) = &root else {
        panic!("expected Match schema object")
    };
    unique(fields.iter().map(|(k, _)| k.as_str()), "schema");
    let screens = array(&root, "screens");
    let ids = unique(screens.iter().map(|s| s.str("id").expect("screen id")), "screens");
    unique(
        screens.iter().map(|s| s.str("prefix").expect("screen prefix")),
        "prefixes",
    );
    assert!(native.iter().all(|id| ids.contains(id)), "missing native screen");
    let jsx: Vec<_> = ids.iter().filter(|id| !native.contains(id)).collect();
    let mut registry =
        format!("const SCREEN_IDS: &[&str] = &{ids:?};\nconst JSX_SCREEN_IDS: &[&str] = &{jsx:?};\n");
    registry.push_str("fn screen_config(id: &str) -> &'static [&'static str] { match id {\n");
    let mut sections = String::from("fn write_screen_sections(w: &mut W) {\n");
    let mut owned = BTreeSet::new();
    let mut previous = "";
    for (s, id) in screens.iter().zip(ids) {
        let prefix = s.str("prefix").unwrap();
        assert!(
            id.split('_')
                .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())),
            "invalid screen id {id}"
        );
        assert!(id > previous, "screen ids must be sorted: {previous}, {id}");
        previous = id;
        let mut parts = id.split('_');
        let mut expected = parts.next().unwrap().to_owned();
        for part in parts {
            expected.push_str(&part[..1].to_ascii_uppercase());
            expected.push_str(&part[1..]);
        }
        assert_eq!(prefix, expected, "wrong prefix for {id}");
        assert!(!reserved.contains(&prefix), "{id} conflicts with native schema");
        if native.contains(&id) {
            writeln!(sections, "write_native_screen(w, {id:?});").unwrap();
            continue;
        }
        let mut text = String::new();
        for suffix in ["Facts", "Taps", "Events", "Commands", "Parts", "Slots", "Config"] {
            let name = format!("{prefix}{suffix}");
            if matches!(suffix, "Events" | "Parts" | "Config") && root.get(&name).is_none() {
                continue;
            }
            owned.insert(name.clone());
            let rows = array(&root, &name);
            write!(text, ",\n{name:?}:").unwrap();
            match suffix {
                "Parts" | "Slots" => {
                    unique(
                        rows.iter().map(|r| match r {
                            Json::Str(s) => s.as_str(),
                            _ => panic!("{name}: expected string"),
                        }),
                        &name,
                    );
                    inline(&mut text, root.get(&name).unwrap());
                    continue;
                }
                "Facts" => validate_fields(rows, &name),
                "Config" => {
                    let keys = unique(rows.iter().map(|r| r.str("key").expect("config key")), &name);
                    for row in rows {
                        assert!(
                            matches!(row.str("shape"), Some("one" | "optOne" | "list" | "doc" | "texts")),
                            "{name}: bad config shape"
                        );
                        validate_fields(array(row, "fields"), &name);
                    }
                    writeln!(registry, "{id:?} => &{keys:?},").unwrap();
                }
                _ => {
                    unique(rows.iter().map(|r| r.str("name").expect("action name")), &name);
                    for row in rows {
                        unique(
                            array(row, "fields").iter().map(|field| match field {
                                Json::Str(s) => s.as_str(),
                                _ => panic!("{name}: expected string field"),
                            }),
                            &name,
                        );
                    }
                }
            }
            text.push('[');
            for (i, row) in rows.iter().enumerate() {
                text.push_str(if i == 0 { "\n  " } else { ",\n  " });
                inline(&mut text, row);
            }
            text.push_str("\n]");
        }
        writeln!(sections, "w.out.push_str({text:?});").unwrap();
    }
    // Never let regeneration silently drop a misspelled or orphaned section.
    for (key, _) in fields {
        if owned.contains(key) {
            continue;
        }
        for suffix in ["Facts", "Taps", "Events", "Commands", "Parts", "Slots", "Config"] {
            if let Some(prefix) = key.strip_suffix(suffix) {
                assert!(
                    native.contains(&prefix) || reserved.contains(&prefix),
                    "unregistered section {key}"
                );
            }
        }
    }
    registry.push_str("_ => &[], } }\n");
    sections.push_str("}\n");
    (registry, sections)
}
