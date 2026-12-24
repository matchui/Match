//! Typed facts, node definitions and ordered schema serialization.

use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;

use crate::json::{parse, parse_object, write_str, Json, Value};

// --- Facts -------------------------------------------------------------------

/// How one fact's JSON value is read. `null` is unknown everywhere: NaN for a
/// number, "" for a text, `None` for an optional flag, empty for a list.
pub enum FactSet<F: 'static> {
    /// A number; `null` is NaN.
    Num(fn(&mut F, f64)),
    /// A number that is a code (an enum, a direction); `null` is NaN.
    Code(fn(&mut F, f64)),
    /// A whole count ≥ 0; `null`, negative or not finite is 0.
    Count(fn(&mut F, u32)),
    /// `true` or `false`.
    Flag(fn(&mut F, bool)),
    /// `true`, `false` or `null`.
    OptFlag(fn(&mut F, Option<bool>)),
    /// A string; `null` is "". The setter may refuse a value it does not know.
    Text(fn(&mut F, String) -> Result<(), String>),
    /// A list of strings (config records only); `null` is empty.
    Texts(fn(&mut F, Vec<String>)),
    /// A list of numbers (config records only); `null` is empty, a `null` item NaN.
    Nums(fn(&mut F, Vec<f64>)),
    /// A list of records one level down (config records only), read through
    /// its own table with [`read_list`]; the docs are that table's
    /// ([`field_docs`]).
    List(fn(&mut F, &Json) -> Result<(), String>, &'static [FieldDoc]),
}

/// One fact: its camelCase key, how it is read, what it means.
pub struct Fact<F: 'static> {
    pub key: &'static str,
    pub set: FactSet<F>,
    pub doc: &'static str,
}

/// The schema's name for a fact type.
const fn type_name<F>(set: &FactSet<F>) -> &'static str {
    match set {
        FactSet::Num(_) => "num",
        FactSet::Code(_) => "code",
        FactSet::Count(_) => "count",
        FactSet::Flag(_) => "flag",
        FactSet::OptFlag(_) => "optFlag",
        FactSet::Text(_) => "text",
        FactSet::Texts(_) => "texts",
        FactSet::Nums(_) => "nums",
        FactSet::List(..) => "list",
    }
}

impl<F> Fact<F> {
    /// The schema's name for the value's type.
    pub fn ty(&self) -> &'static str {
        type_name(&self.set)
    }
}

/// One field of a config record, as the schema and the generated types see
/// it. Never written by hand: [`field_docs`] derives it from the `Fact`
/// table that parses the record, so the two cannot drift.
#[derive(Clone, Copy)]
pub struct FieldDoc {
    pub key: &'static str,
    /// `num`, `code`, `count`, `flag`, `optFlag`, `text`, `texts`, `nums`, `list`.
    pub ty: &'static str,
    pub doc: &'static str,
    /// A `list` field's record fields; empty otherwise.
    pub fields: &'static [FieldDoc],
}

/// The docs of a record table, for its [`ConfigKey`]:
/// `const ROW_DOCS: [FieldDoc; ROW.len()] = field_docs(ROW);`
pub const fn field_docs<F: 'static, const N: usize>(table: &'static [Fact<F>]) -> [FieldDoc; N] {
    assert!(table.len() == N, "field_docs: N is the table's length");
    let mut out = [FieldDoc { key: "", ty: "", doc: "", fields: &[] }; N];
    let mut i = 0;
    while i < N {
        let f = &table[i];
        let fields: &'static [FieldDoc] = match &f.set {
            FactSet::List(_, fields) => fields,
            _ => &[],
        };
        out[i] = FieldDoc { key: f.key, ty: type_name(&f.set), doc: f.doc, fields };
        i += 1;
    }
    out
}

/// One JSON value through its fact row.
fn set_fact<F>(def: &Fact<F>, f: &mut F, k: &str, v: &Json) -> Result<(), String> {
    let num = || match v {
        Json::Num(x) => Ok(*x),
        Json::Null => Ok(f64::NAN),
        _ => Err(format!("{k}: expected a number")),
    };
    match def.set {
        FactSet::Num(set) | FactSet::Code(set) => set(f, num()?),
        FactSet::Count(set) => {
            let x = num()?;
            set(f, if x.is_finite() && x > 0.0 { x.min(u32::MAX as f64) as u32 } else { 0 })
        }
        FactSet::Flag(set) => match v {
            Json::Bool(b) => set(f, *b),
            _ => return Err(format!("{k}: expected true or false")),
        },
        FactSet::OptFlag(set) => match v {
            Json::Bool(b) => set(f, Some(*b)),
            Json::Null => set(f, None),
            _ => return Err(format!("{k}: expected true, false or null")),
        },
        FactSet::Text(set) => match v {
            Json::Str(t) => set(f, t.clone())?,
            Json::Null => set(f, String::new())?,
            _ => return Err(format!("{k}: expected a string")),
        },
        FactSet::Texts(set) => set(f, texts(v).map_err(|e| format!("{k}: {e}"))?),
        FactSet::Nums(set) => {
            let items = match v {
                Json::Arr(items) => items.as_slice(),
                Json::Null => &[],
                _ => return Err(format!("{k}: expected a list of numbers")),
            };
            let mut out = Vec::with_capacity(items.len());
            for x in items {
                out.push(match x {
                    Json::Num(x) => *x,
                    Json::Null => f64::NAN,
                    _ => return Err(format!("{k}: expected a list of numbers")),
                });
            }
            set(f, out)
        }
        FactSet::List(set, _) => set(f, v).map_err(|e| format!("{k}: {e}"))?,
    }
    Ok(())
}

/// Reads one flat JSON object of facts through `table`. A missing key keeps
/// its default; an unknown key is an error, so a renamed fact on one side
/// fails loudly instead of silently reading as "none".
pub fn read_facts<F: Default>(table: &'static [Fact<F>], s: &str) -> Result<F, String> {
    let map = parse_object(s).map_err(String::from)?;
    let mut f = F::default();
    for (k, v) in &map {
        let Some(def) = table.iter().find(|d| d.key == k) else {
            return Err(format!("unknown fact {k}"));
        };
        let v = match v {
            Value::Null => Json::Null,
            Value::Bool(b) => Json::Bool(*b),
            Value::Num(x) => Json::Num(*x),
            Value::Str(t) => Json::Str(t.clone()),
        };
        set_fact(def, &mut f, k, &v)?;
    }
    Ok(f)
}

/// One record object through its table: the same rules as [`read_facts`]
/// (a missing key keeps its default, an unknown key or a wrong type is an
/// error), plus the list types.
fn record<F: Default>(table: &'static [Fact<F>], v: &Json) -> Result<F, String> {
    let Json::Obj(kv) = v else {
        return Err(String::from("expected an object"));
    };
    let mut f = F::default();
    for (k, v) in kv {
        let Some(def) = table.iter().find(|d| d.key == k) else {
            return Err(format!("unknown field {k}"));
        };
        set_fact(def, &mut f, k, v)?;
    }
    Ok(f)
}

/// A list of records already parsed (a `List` field's value); `null` is empty.
pub fn read_list<F: Default>(table: &'static [Fact<F>], v: &Json) -> Result<Vec<F>, String> {
    let items = match v {
        Json::Arr(items) => items.as_slice(),
        Json::Null => &[],
        _ => return Err(String::from("expected a list")),
    };
    let mut out = Vec::with_capacity(items.len());
    for (i, item) in items.iter().enumerate() {
        out.push(record(table, item).map_err(|e| format!("[{i}] {e}"))?);
    }
    Ok(out)
}

/// A `List` config value: `[{…}, …]` through `table`; `null` is empty.
pub fn read_records<F: Default>(table: &'static [Fact<F>], json: &str) -> Result<Vec<F>, String> {
    read_list(table, &parse(json).map_err(String::from)?)
}

/// A `One` / `OptOne` config value: `{…}` through `table`; `null` is `None`.
pub fn read_record<F: Default>(table: &'static [Fact<F>], json: &str) -> Result<Option<F>, String> {
    match parse(json).map_err(String::from)? {
        Json::Null => Ok(None),
        v => record(table, &v).map(Some),
    }
}

fn texts(v: &Json) -> Result<Vec<String>, String> {
    let items = match v {
        Json::Arr(items) => items.as_slice(),
        Json::Null => &[],
        _ => return Err(String::from("expected a list of strings")),
    };
    let mut out = Vec::with_capacity(items.len());
    for x in items {
        match x {
            Json::Str(t) => out.push(t.clone()),
            _ => return Err(String::from("expected a list of strings")),
        }
    }
    Ok(out)
}

/// A `Texts` config value: `["…", …]`; `null` is empty.
pub fn read_texts(json: &str) -> Result<Vec<String>, String> {
    texts(&parse(json).map_err(String::from)?)
}

// --- Names with their fields ---------------------------------------------------

/// An action, event or command: its wire name, the fields it carries (or its
/// argument `x`), and what it means.
pub struct Name {
    pub name: &'static str,
    pub fields: &'static [&'static str],
    /// The fields a sender may leave out. Every other field is always sent.
    pub optional: &'static [&'static str],
    pub doc: &'static str,
}

impl Name {
    pub const fn new(name: &'static str, fields: &'static [&'static str], doc: &'static str) -> Name {
        Name { name, fields, optional: &[], doc }
    }
    pub const fn optional(self, optional: &'static [&'static str]) -> Name {
        Name { optional, ..self }
    }
}

pub fn find(table: &'static [Name], name: &str) -> Option<&'static Name> {
    table.iter().find(|n| n.name == name)
}

// --- Messages: what a core and its host tell each other outside a screen ----------

/// A closed set of messages, told apart by the word in `tag` (`{"e":"gps","accuracy":"high"}`).
/// codegen writes a Swift enum and a Kotlin sealed interface from it.
///
/// A union the core sends (an effect, a command) gets a reader: an app that does not handle a
/// message, or a word, does not build. A union the host sends (an event) also gets a writer: an
/// app can only build a message that is declared, with every field it needs. Which of the two a
/// union is depends on the list it is written in ([`SchemaWriter::messages_both_ways`]).
pub struct Union {
    pub name: &'static str,
    pub tag: &'static str,
    pub cases: &'static [Case],
    pub doc: &'static str,
}

/// One message of a [`Union`]. Field types: `double`, `int`, `bool`, `string`, an enum's
/// name (a closed set of words), a record's name (an object), a list of any of these
/// (`[string]`, `[Record]`), or another union's name with an empty `wire`: that union is read
/// from the same object.
pub struct Case {
    pub name: &'static str,
    pub fields: &'static [Field],
    pub doc: &'static str,
}

impl Case {
    pub const fn new(name: &'static str, fields: &'static [Field], doc: &'static str) -> Case {
        Case { name, fields, doc }
    }
}

/// An object inside a message.
pub struct Record {
    pub name: &'static str,
    pub fields: &'static [Field],
    pub doc: &'static str,
}

/// Everything a core's messages are made of.
pub struct Messages {
    pub enums: &'static [EnumDef],
    pub records: &'static [Record],
    pub unions: &'static [Union],
}

impl Messages {
    /// Whether `v` is a declared message of `union`: a known word in the tag, every required
    /// field with its type, only words of the enum, and no field the declaration lacks.
    /// A core calls it on what it queues for the host and on what the host sends in.
    pub fn check(&self, union: &str, v: &Json) -> Result<(), String> {
        let mut known = Vec::new();
        self.check_into(union, v, &mut known)?;
        undeclared(v, &known, union)
    }

    fn check_into<'a>(&'a self, union: &str, v: &Json, known: &mut Vec<&'a str>) -> Result<(), String> {
        let u = self.unions.iter().find(|u| u.name == union).ok_or_else(|| format!("no union {union}"))?;
        known.push(u.tag);
        let word = v.str(u.tag).ok_or_else(|| format!("{union}: no `{}`", u.tag))?;
        let c = u.cases.iter().find(|c| c.name == word).ok_or_else(|| format!("{union}: `{word}` is not declared"))?;
        for f in c.fields {
            if f.wire.is_empty() {
                self.check_into(f.ty, v, known)?;
                continue;
            }
            known.push(f.wire);
            self.check_field(f, v.get(f.wire), &format!("{union} {word}.{}", f.wire))?;
        }
        Ok(())
    }

    fn check_field(&self, f: &Field, v: Option<&Json>, at: &str) -> Result<(), String> {
        match v {
            None | Some(Json::Null) if f.optional => Ok(()),
            None | Some(Json::Null) => Err(format!("{at} is missing")),
            // The writers put a number nobody knows as null.
            Some(Json::Num(n)) if f.optional && !n.is_finite() => Ok(()),
            Some(v) => self.check_value(f.ty, v, at),
        }
    }

    fn check_value(&self, ty: &str, v: &Json, at: &str) -> Result<(), String> {
        if let Some(item) = ty.strip_prefix('[').and_then(|t| t.strip_suffix(']')) {
            let Json::Arr(items) = v else { return Err(format!("{at}: {v:?} is not a {ty}")) };
            return items.iter().try_for_each(|x| self.check_value(item, x, &format!("{at}[]")));
        }
        if let Some(r) = self.records.iter().find(|r| r.name == ty) {
            for f in r.fields {
                self.check_field(f, v.get(f.wire), &format!("{at}.{}", f.wire))?;
            }
            let known: Vec<&str> = r.fields.iter().map(|f| f.wire).collect();
            return undeclared(v, &known, at);
        }
        let ok = match (ty, v) {
            ("double", Json::Num(n)) => n.is_finite(),
            ("int", Json::Num(n)) => n.is_finite() && *n == (*n as i64) as f64,
            ("bool", Json::Bool(_)) | ("string", Json::Str(_)) => true,
            (_, Json::Str(word)) => self.enums.iter().any(|e| e.name == ty && e.values.contains(&word.as_str())),
            _ => false,
        };
        if ok { Ok(()) } else { Err(format!("{at}: {v:?} is not a {ty}")) }
    }
}

fn undeclared(v: &Json, known: &[&str], at: &str) -> Result<(), String> {
    let Json::Obj(all) = v else { return Err(format!("{at}: not an object")) };
    match all.iter().find(|(k, _)| !known.contains(&k.as_str())) {
        Some((k, _)) => Err(format!("{at}: field `{k}` is not declared")),
        None => Ok(()),
    }
}

// --- Nodes ---------------------------------------------------------------------

/// One field of a node. Types: `int`, `double`, `bool` (always written),
/// `flag` (written only when true), `string`, `text` / `button` / `num`
/// (nested values), `tap` (`a` + `x`), `[node]`, `[int]`, `[arg]`, `[button]`,
/// `[choiceItem]`, or an enum's name from [`wire_enums`].
pub struct Field {
    pub wire: &'static str,
    /// Its name in the apps' types.
    pub name: &'static str,
    pub ty: &'static str,
    pub optional: bool,
}

/// A field that is always sent.
pub const fn req(wire: &'static str, name: &'static str, ty: &'static str) -> Field {
    Field { wire, name, ty, optional: false }
}

/// A field that may be missing or null.
pub const fn opt(wire: &'static str, name: &'static str, ty: &'static str) -> Field {
    Field { wire, name, ty, optional: true }
}

pub struct NodeDef {
    pub t: &'static str,
    pub fields: &'static [Field],
    pub doc: &'static str,
}

/// Keys any node may carry; the apps read them on every node.
pub const COMMON: &[Field] = &[
    opt("id", "id", "string"),
    opt("tone", "tone", "tone"),
    opt("a", "action", "string"),
    opt("x", "arg", "string"),
    opt("flex", "flex", "int"),
    opt("src", "src", "string"),
];

/// Every inline node primitive in the collapsed 12-primitive Match vocabulary
/// (`stack`, `row`, `text`, `button`, `input`, `toggle`, `image`, `list`, `chart`, `slot`,
/// plus top-level modals `sheet` and `dialog`).
pub const NODES: &[NodeDef] = &[
    NodeDef {
        t: "stack",
        fields: &[
            opt("dir", "dir", "string"),
            opt("gap", "gap", "int"),
            opt("align", "align", "string"),
            opt("pad", "pad", "int"),
            opt("px", "padX", "int"),
            opt("py", "padY", "int"),
            opt("sf", "surface", "surface"),
            opt("bg", "bg", "string"),
            opt("r", "radius", "int"),
            opt("w", "w", "int"),
            opt("h", "h", "int"),
            opt("bd", "border", "string"),
            opt("bw", "borderWidth", "int"),
            opt("dash", "dashed", "flag"),
            opt("bleed", "bleed", "flag"),
            opt("fill", "fill", "bool"),
            opt("ox", "offsetX", "int"),
            opt("oy", "offsetY", "int"),
            opt("c", "children", "[node]"),
        ],
        doc: "vertical (`v`, default) or overlay (`z`) stack with surface, background, radius, border, padding, dimensions, and offset",
    },
    NodeDef {
        t: "row",
        fields: &[
            opt("gap", "gap", "int"),
            opt("fit", "fit", "fit"),
            opt("va", "valign", "valign"),
            opt("justify", "justify", "string"),
            opt("pad", "pad", "int"),
            opt("px", "padX", "int"),
            opt("py", "padY", "int"),
            opt("sf", "surface", "surface"),
            opt("bg", "bg", "string"),
            opt("r", "radius", "int"),
            opt("bd", "border", "string"),
            opt("bw", "borderWidth", "int"),
            opt("w", "w", "int"),
            opt("h", "h", "int"),
            opt("fill", "fill", "bool"),
            opt("c", "children", "[node]"),
        ],
        doc: "horizontal layout; negative gap overlaps children; fit stack/wrap handles narrow widths; optional container styling",
    },
    NodeDef {
        t: "text",
        fields: &[
            opt("k", "key", "string"),
            opt("v", "literal", "string"),
            opt("n", "num", "num"),
            opt("args", "args", "[arg]"),
            opt("spans", "spans", "[text]"),
            opt("s", "style", "textStyle"),
            opt("tone", "tone", "tone"),
            opt("color", "color", "string"),
            opt("align", "align", "align"),
            opt("ml", "maxLines", "int"),
            opt("d", "fallback", "string"),
            opt("sz", "size", "int"),
            opt("wt", "weight", "string"),
            opt("mono", "mono", "flag"),
            opt("mq", "marquee", "flag"),
        ],
        doc: "text line, formatted number (`n`), or inline styled `spans`; `sz`/`wt`/`color` override typography; `mq` one line that scrolls when it doesn't fit",
    },
    NodeDef {
        t: "button",
        fields: &[
            opt("a", "tap", "tap"),
            opt("label", "label", "text"),
            opt("i", "icon", "icon"),
            opt("ti", "trailingIcon", "icon"),
            opt("s", "style", "buttonStyle"),
            opt("lit", "lit", "flag"),
            opt("off", "off", "flag"),
            opt("busy", "busy", "flag"),
            opt("fill", "fill", "bool"),
            opt("sf", "surface", "surface"),
            opt("tone", "tone", "tone"),
            opt("bg", "bg", "string"),
            opt("color", "color", "string"),
            opt("bd", "border", "string"),
            opt("r", "radius", "int"),
            opt("w", "w", "int"),
            opt("h", "h", "int"),
            opt("pad", "pad", "int"),
            opt("px", "padX", "int"),
            opt("py", "padY", "int"),
            opt("items", "items", "[button]"),
            opt("compact", "compact", "flag"),
            opt("ms", "menuStyle", "menuStyle"),
            opt("c", "children", "[node]"),
        ],
        doc: "interactive control, custom tappable wrapper (`c`), or native dropdown menu (`items`)",
    },
    NodeDef {
        t: "input",
        fields: &[
            opt("label", "label", "text"),
            opt("ph", "placeholder", "text"),
            opt("v", "value", "string"),
            opt("kind", "kind", "inputKind"),
            opt("off", "off", "flag"),
            opt("min", "min", "double"),
            opt("max", "max", "double"),
            opt("step", "step", "double"),
            opt("bg", "bg", "string"),
            opt("color", "color", "string"),
            opt("r", "radius", "int"),
            opt("sz", "size", "int"),
        ],
        doc: "text/search/number/multiline input or range slider (`kind: slider`); commits value via `a`",
    },
    NodeDef {
        t: "toggle",
        fields: &[req("on", "on", "bool"), req("label", "label", "text"), opt("off", "off", "flag")],
        doc: "boolean switch with its own label; tap sends `a`",
    },
    NodeDef {
        t: "image",
        fields: &[
            opt("url", "url", "string"),
            opt("i", "icon", "icon"),
            opt("sf", "sfSymbol", "string"),
            opt("ini", "initials", "string"),
            opt("hue", "hue", "int"),
            opt("fit", "fit", "string"),
            opt("rat", "ratio", "double"),
            opt("w", "w", "int"),
            opt("h", "h", "int"),
            opt("sz", "size", "int"),
            opt("r", "radius", "int"),
            opt("rot", "rot", "double"),
            opt("color", "color", "string"),
            opt("ring", "ring", "flag"),
            opt("dot", "dot", "flag"),
            opt("blur", "blur", "int"),
            opt("vec", "vec", "string"),
        ],
        doc: "remote/data image, semantic icon/SF Symbol (`i`/`sf`), initials avatar (`ini`/`hue`), or a vector (`vec`, an id in the screen's `vecs`)",
    },
    NodeDef {
        t: "list",
        fields: &[
            opt("dir", "dir", "string"),
            opt("cols", "cols", "[int]"),
            opt("gap", "gap", "int"),
            opt("snap", "snap", "string"),
            opt("pk", "peek", "double"),
            opt("iw", "itemWidth", "string"),
            opt("ix", "index", "int"),
            opt("ia", "indexAction", "string"),
            opt("c", "children", "[node]"),
        ],
        doc: "vertical lazy list (`dir: v`), horizontal scroll rail (`dir: h`; a pager when `iw: p`, items the width less `pk` each side, reporting the settled page to `ia`), or adaptive multi-column grid (`cols`)",
    },
    NodeDef {
        t: "chart",
        fields: &[
            opt("kind", "kind", "string"),
            opt("v", "value", "double"),
            opt("pts", "points", "[double]"),
            opt("xl", "xLabels", "[string]"),
            opt("yl", "yLabels", "[string]"),
            opt("h", "h", "int"),
            opt("sz", "size", "int"),
            opt("bw", "strokeWidth", "int"),
            opt("color", "color", "string"),
            opt("bg", "bg", "string"),
            opt("grid", "grid", "int"),
            opt("dot", "dot", "flag"),
            opt("c", "children", "[node]"),
        ],
        doc: "declarative visualization: progress `bar`, progress `ring`, or `line`/`area` data chart",
    },
    NodeDef {
        t: "slot",
        fields: &[
            req("slot", "name", "string"),
            opt("label", "label", "text"),
            opt("state", "state", "string"),
            opt("x", "form", "string"),
            opt("n", "value", "double"),
            opt("box", "box", "[double]"),
            opt("p", "props", "map"),
        ],
        doc: "app-provided native view escape hatch",
    },
];

/// A screen's dialog, `"dialog"` beside `lead`/`peek`/`body`/`foot` (at most
/// one): its actions are ordinary buttons (a `red` one is destructive, style
/// `cancel` the cancel one); `dismiss` is the action a dismissal without a
/// choice taps (swipe, back, a tap outside).
pub const DIALOG: &[Field] = &[
    req("id", "id", "string"),
    req("title", "title", "text"),
    opt("body", "body", "text"),
    req("actions", "actions", "[button]"),
    req("dismiss", "dismiss", "string"),
];

/// A first-class modal sheet presented over the screen (`"sheet"`).
pub const SHEET: &[Field] = &[
    req("id", "id", "string"),
    opt("title", "title", "text"),
    req("body", "body", "[node]"),
    req("foot", "foot", "[node]"),
    req("dismiss", "dismiss", "string"),
];

/// A `choice` item.
pub const CHOICE_ITEM: &[Field] = &[req("x", "x", "string"), req("label", "label", "text"), req("on", "on", "flag")];

/// A text arg, one key each, in format order.
pub const ARGS: &[Field] = &[
    req("n", "num", "num"),
    req("v", "literal", "string"),
    req("k", "key", "string"),
    req("i", "int", "int"),
    req("text", "text", "text"),
];

pub struct EnumDef {
    pub name: &'static str,
    pub values: &'static [&'static str],
    pub doc: &'static str,
}

/// The string enums of the wire format.
pub const fn wire_enums(icons: &'static [&'static str]) -> [EnumDef; 10] {
    [
        EnumDef { name: "tone", values: crate::ui::TONES, doc: "a colour each renderer maps to its theme" },
        EnumDef { name: "icon", values: icons, doc: "a symbol each renderer maps to its own set" },
        EnumDef { name: "textStyle", values: crate::ui::TEXT_STYLES, doc: "how a text or number is set" },
        EnumDef { name: "buttonStyle", values: crate::ui::BUTTON_STYLES, doc: "how a button is drawn" },
        EnumDef { name: "fit", values: &["stack", "wrap"], doc: "what a row does when it does not fit" },
        EnumDef { name: "align", values: crate::ui::ALIGNS, doc: "horizontal alignment: leading, center, trailing" },
        EnumDef { name: "valign", values: crate::ui::VALIGNS, doc: "vertical alignment for row: top, center, bottom, baseline" },
        EnumDef { name: "surface", values: crate::ui::SURFACES, doc: "semantic surface: default, glass, glass-tint, elevated, inset, solid, soft, line" },
        EnumDef { name: "inputKind", values: crate::ui::INPUT_KINDS, doc: "text, multiline, search, email, password, number, or slider input" },
        EnumDef { name: "menuStyle", values: &["fill", "chip", "link", "circle"], doc: "how a menu trigger is drawn: fill (filled capsule/chip), chip (a neutral unlit chip), link (bare green text), circle (round glass icon button)" },
    ]
}

// --- The schema as JSON --------------------------------------------------------

pub struct SchemaWriter {
    pub out: String,
}

impl SchemaWriter {
    pub fn s(&mut self, v: &str) {
        write_str(&mut self.out, v);
    }
    pub fn key(&mut self, k: &str) {
        self.s(k);
        self.out.push(':');
    }
    pub fn strs(&mut self, v: &[&str]) {
        self.out.push('[');
        for (i, x) in v.iter().enumerate() {
            if i > 0 {
                self.out.push(',');
            }
            self.s(x);
        }
        self.out.push(']');
    }
    pub fn list<T>(&mut self, v: &[T], mut each: impl FnMut(&mut SchemaWriter, &T)) {
        self.out.push('[');
        for (i, x) in v.iter().enumerate() {
            self.out.push_str(if i > 0 { ",\n  " } else { "\n  " });
            each(self, x);
        }
        self.out.push_str("\n]");
    }
    pub fn fields(&mut self, v: &[Field]) {
        self.out.push('[');
        for (i, f) in v.iter().enumerate() {
            if i > 0 {
                self.out.push(',');
            }
            self.out.push('{');
            self.key("wire");
            self.s(f.wire);
            self.out.push(',');
            self.key("name");
            self.s(f.name);
            self.out.push(',');
            self.key("type");
            self.s(f.ty);
            if f.optional {
                self.out.push_str(",\"optional\":true");
            }
            self.out.push('}');
        }
        self.out.push(']');
    }
    pub fn names(&mut self, v: &[Name]) {
        self.list(v, |w, n| {
            w.out.push('{');
            w.key("name");
            w.s(n.name);
            w.out.push(',');
            w.key("fields");
            w.strs(n.fields);
            w.out.push(',');
            if !n.optional.is_empty() {
                w.key("optional");
                w.strs(n.optional);
                w.out.push(',');
            }
            w.key("doc");
            w.s(n.doc);
            w.out.push('}');
        });
    }
    /// The `messages` section (leaving out the section key) of a core that only sends.
    pub fn messages(&mut self, sent: &Messages) {
        self.messages_both_ways(&[sent], &[]);
    }
    /// The `messages` section (leaving out the section key): the sets a core sends its host, and
    /// the sets the host sends the core (their unions are marked `"from":"host"`). An app has one
    /// namespace for all of them, so a name is declared once.
    pub fn messages_both_ways(&mut self, sent: &[&Messages], received: &[&Messages]) {
        fn row(w: &mut SchemaWriter, name: &str, doc: &str, fields: &[Field]) {
            w.out.push('{');
            w.key("name");
            w.s(name);
            w.out.push(',');
            w.key("fields");
            w.fields(fields);
            w.out.push(',');
            w.key("doc");
            w.s(doc);
            w.out.push('}');
        }
        let all: Vec<&Messages> = sent.iter().chain(received).copied().collect();
        let enums: Vec<&EnumDef> = all.iter().flat_map(|m| m.enums).collect();
        let records: Vec<&Record> = all.iter().flat_map(|m| m.records).collect();
        let unions: Vec<(&Union, bool)> = sent
            .iter()
            .flat_map(|m| m.unions.iter().map(|u| (u, false)))
            .chain(received.iter().flat_map(|m| m.unions.iter().map(|u| (u, true))))
            .collect();
        let mut names: Vec<&str> = enums.iter().map(|e| e.name).chain(records.iter().map(|r| r.name)).chain(unions.iter().map(|u| u.0.name)).collect();
        names.sort_unstable();
        if let Some(twice) = names.windows(2).find(|w| w[0] == w[1]) {
            panic!("messages: {} is declared twice", twice[0]);
        }
        self.out.push('{');
        self.key("enums");
        self.list(&enums, |w, e| {
            w.out.push('{');
            w.key("name");
            w.s(e.name);
            w.out.push(',');
            w.key("values");
            w.strs(e.values);
            w.out.push(',');
            w.key("doc");
            w.s(e.doc);
            w.out.push('}');
        });
        self.out.push(',');
        self.key("records");
        self.list(&records, |w, r| row(w, r.name, r.doc, r.fields));
        self.out.push(',');
        self.key("unions");
        self.list(&unions, |w, (u, from_host)| {
            w.out.push('{');
            w.key("name");
            w.s(u.name);
            w.out.push(',');
            w.key("tag");
            w.s(u.tag);
            w.out.push(',');
            if *from_host {
                w.key("from");
                w.s("host");
                w.out.push(',');
            }
            w.key("doc");
            w.s(u.doc);
            w.out.push(',');
            w.key("cases");
            w.list(u.cases, |w, c| row(w, c.name, c.doc, c.fields));
            w.out.push('}');
        });
        self.out.push('}');
    }
    pub fn facts<F>(&mut self, v: &[Fact<F>]) {
        self.list(v, |w, f| {
            w.out.push('{');
            w.key("key");
            w.s(f.key);
            w.out.push(',');
            w.key("type");
            w.s(f.ty());
            w.out.push(',');
            w.key("doc");
            w.s(f.doc);
            w.out.push('}');
        });
    }
    pub fn section(&mut self, k: &str, first: bool) {
        self.out.push_str(if first { "\n" } else { ",\n" });
        self.key(k);
    }
}

pub fn screen_prefix(id: &str) -> String {
    let mut out = String::new();
    let mut upper = false;
    for ch in id.chars() {
        if ch == '_' {
            upper = true;
        } else if upper {
            out.extend(ch.to_uppercase());
            upper = false;
        } else {
            out.push(ch);
        }
    }
    out
}

/// The schema's rows by name, for the checks in `tests/match_schema.rs`.
pub fn node(t: &str) -> Option<&'static NodeDef> {
    NODES.iter().find(|n| n.t == t)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Item {
        n: f64,
        tags: Vec<String>,
    }

    #[derive(Default)]
    struct Row {
        id: String,
        items: Vec<Item>,
    }

    const ITEM: &[Fact<Item>] = &[
        Fact { key: "n", set: FactSet::Num(|r, v| r.n = v), doc: "" },
        Fact { key: "tags", set: FactSet::Texts(|r, v| r.tags = v), doc: "" },
    ];
    const ITEM_DOCS: [FieldDoc; ITEM.len()] = field_docs(ITEM);
    const ROW: &[Fact<Row>] = &[
        Fact { key: "id", set: FactSet::Text(|r, v| { r.id = v; Ok(()) }), doc: "" },
        Fact { key: "items", set: FactSet::List(|r, v| { r.items = read_list(ITEM, v)?; Ok(()) }, &ITEM_DOCS), doc: "" },
    ];

    /// A config the core does not understand is refused whole, never read as
    /// "none": the host's data would silently vanish.
    #[test]
    fn read_records_refuses_unknown_keys_and_wrong_types() {
        let rows = read_records(ROW, r#"[{"id":"a","items":[{"n":2,"tags":["x"]},{"n":null}]},{}]"#).unwrap();
        assert_eq!((rows.len(), rows[0].id.as_str(), rows[0].items.len()), (2, "a", 2));
        assert!(rows[0].items[1].n.is_nan() && rows[0].items[0].tags == ["x"]);
        assert!(read_records(ROW, "null").unwrap().is_empty());
        for bad in [
            r#"[{"id":"a","nmae":"typo"}]"#,
            r#"[{"id":7}]"#,
            r#"[{"items":[{"n":"2"}]}]"#,
            r#"[{"items":[{"tags":[1]}]}]"#,
            r#"[{"items":[{"extra":1}]}]"#,
            r#"{"id":"a"}"#,
            r#"["a"]"#,
        ] {
            assert!(read_records(ROW, bad).is_err(), "{bad}");
        }
        assert!(read_record(ROW, "null").unwrap().is_none());
        assert!(read_record(ROW, "[]").is_err());
    }

    const TOLD: Messages = Messages {
        enums: &[EnumDef { name: "AppMood", values: &["calm", "loud"], doc: "" }],
        records: &[Record { name: "AppClip", fields: &[req("id", "id", "string"), opt("ms", "ms", "int")], doc: "" }],
        unions: &[Union {
            name: "AppEvent",
            tag: "e",
            doc: "",
            cases: &[
                Case::new("nothing", &[], ""),
                Case::new(
                    "got",
                    &[req("clip", "clip", "AppClip"), req("ids", "ids", "[string]"), opt("clips", "clips", "[AppClip]"), opt("moods", "moods", "[AppMood]"), opt("lat", "lat", "double")],
                    "",
                ),
            ],
        }],
    };

    /// What a host sends in is held to the declaration all the way down, in both directions the same.
    #[test]
    fn a_message_is_checked_down_to_its_records_and_lists() {
        let check = |s: &str| TOLD.check("AppEvent", &parse(s).unwrap());
        assert_eq!(check(r#"{"e":"nothing"}"#), Ok(()));
        assert_eq!(check(r#"{"e":"got","clip":{"id":"a","ms":4},"ids":["x"],"clips":[{"id":"b","ms":null}],"moods":["calm"],"lat":null}"#), Ok(()));
        for (bad, says) in [
            (r#"{"e":"gone"}"#, "`gone` is not declared"),
            (r#"{"ids":[]}"#, "no `e`"),
            (r#"{"e":"nothing","x":1}"#, "field `x` is not declared"),
            (r#"{"e":"got","ids":[]}"#, "got.clip is missing"),
            (r#"{"e":"got","clip":"a","ids":[]}"#, "clip.id is missing"),
            (r#"{"e":"got","clip":{"id":"a","MS":4},"ids":[]}"#, "field `MS` is not declared"),
            (r#"{"e":"got","clip":{"id":"a"},"ids":[1]}"#, "ids[]"),
            (r#"{"e":"got","clip":{"id":"a"},"ids":"x"}"#, "is not a [string]"),
            (r#"{"e":"got","clip":{"id":"a"},"ids":[],"clips":[{"ms":4}]}"#, "clips[].id is missing"),
            (r#"{"e":"got","clip":{"id":"a","ms":4.5},"ids":[]}"#, "is not a int"),
            (r#"{"e":"got","clip":{"id":"a"},"ids":[],"moods":["shy"]}"#, "is not a AppMood"),
        ] {
            let e = check(bad).expect_err(bad);
            assert!(e.contains(says), "{bad}: {e}");
        }
    }

    #[test]
    fn the_schema_says_who_sends_a_union() {
        const SENT: Messages = Messages { enums: &[], records: &[], unions: &[Union { name: "AppEffect", tag: "e", doc: "", cases: &[] }] };
        let mut w = SchemaWriter { out: String::new() };
        w.messages_both_ways(&[&SENT], &[&TOLD]);
        let j = parse(&w.out).unwrap();
        let from: Vec<_> = j.arr("unions").iter().map(|u| (u.str("name"), u.str("from"))).collect();
        assert_eq!(from, [(Some("AppEffect"), None), (Some("AppEvent"), Some("host"))]);
        assert_eq!((j.arr("enums").len(), j.arr("records").len()), (1, 1));
    }

    #[test]
    #[should_panic(expected = "is declared twice")]
    fn a_name_is_declared_once() {
        SchemaWriter { out: String::new() }.messages_both_ways(&[&TOLD], &[&TOLD]);
    }
}
