use crate::ids::{check_id, decode_name, encode_id};
use crate::json::{self, Map, Value};
use crate::{call, Store};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

// ---------------------------------------------------------------- helpers

pub(crate) fn j(text: &str) -> Value {
    json::parse(text).unwrap_or_else(|e| panic!("test JSON {text}: {e}"))
}

/// A unique temporary directory, removed when dropped.
pub(crate) struct Tmp(PathBuf);

impl Tmp {
    pub(crate) fn new() -> Tmp {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let nanos = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let name = format!(
            "match-data-test-{}-{}-{nanos}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        );
        let path = std::env::temp_dir().join(name);
        fs::create_dir_all(&path).unwrap();
        Tmp(path)
    }

    pub(crate) fn path(&self, relative: &str) -> PathBuf {
        self.0.join(relative)
    }

    pub(crate) fn roots(&self) -> Value {
        let mut roots = Map::new();
        for name in ["documents", "support", "cache"] {
            roots.insert(name, self.path(name).to_str().unwrap());
        }
        Value::Object(roots)
    }

    pub(crate) fn write(&self, relative: &str, content: &str) {
        let path = self.path(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }

    pub(crate) fn read(&self, relative: &str) -> String {
        fs::read_to_string(self.path(relative)).unwrap()
    }

    fn names(&self, relative: &str) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(self.path(relative))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_str().unwrap().to_string())
            .collect();
        names.sort();
        names
    }
}

impl Drop for Tmp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

const SCHEMA: &str = r#"{"collections":[
  {"name":"notes","kind":"docs","root":"support","dir":"notes","version":2,"access":"write",
   "fields":{"title":"string","count":"number?","done":"bool","tags":"array?","meta":"object?","x":"any?"},
   "migrations":[{"to":2,"rename":{"old":"new"},"set":{"done":false},"drop":["legacy"]}]},
  {"name":"trails","kind":"docs"},
  {"name":"breadcrumbs","kind":"log","root":"documents","dir":"breadcrumbs","ext":"jsonl","version":1,"access":"read"},
  {"name":"settings","kind":"native","version":1,"access":"write"}
]}"#;

fn open_with(tmp: &Tmp, schema: &str) -> Store {
    Store::open(&tmp.roots(), &j(schema)).unwrap()
}

fn open(tmp: &Tmp) -> Store {
    open_with(tmp, SCHEMA)
}

/// Runs a request that must succeed.
fn ok(store: &mut Store, request: &str) -> Value {
    let response = store.handle(&j(request));
    assert_eq!(
        response.get("ok"),
        Some(&Value::Bool(true)),
        "{request} -> {response}"
    );
    response
}

/// Runs a request that must fail and returns its message.
fn err(store: &mut Store, request: &str) -> String {
    let response = store.handle(&j(request));
    assert_eq!(
        response.get("ok"),
        Some(&Value::Bool(false)),
        "{request} -> {response}"
    );
    response
        .get("error")
        .and_then(Value::as_str)
        .expect("an error message")
        .to_string()
}

fn age(path: &Path, seconds: u64) {
    let file = fs::File::options().write(true).open(path).unwrap();
    file.set_modified(SystemTime::now() - Duration::from_secs(seconds))
        .unwrap();
}

fn row_ids(response: &Value) -> Vec<String> {
    response
        .get("rows")
        .and_then(Value::as_array)
        .expect("rows")
        .iter()
        .map(|row| {
            row.get("id")
                .and_then(Value::as_str)
                .expect("id")
                .to_string()
        })
        .collect()
}

// ---------------------------------------------------------------- json

#[test]
fn json_round_trips() {
    for text in [
        "null",
        "true",
        "false",
        "0",
        "-1",
        "9223372036854775807",
        "-9223372036854775808",
        "1.5",
        "1.0",
        "-0.0",
        "1e300",
        "1.5e-10",
        "\"\"",
        "[]",
        "{}",
        r#"{"a":[1,2.5,{"b":null,"c":[[],{}]}],"z":"y","m":{"n":{"o":[true,false]}}}"#,
        r#""héllo 日本 😀 \" \\ / \n\r\t\b\f""#,
    ] {
        assert_eq!(j(text).to_json(), text);
    }
    assert_eq!(
        j(" [ 1 , 2 ,\n{ \"a\" :\t3 } ] \r\n").to_json(),
        r#"[1,2,{"a":3}]"#
    );
}

#[test]
fn json_string_escapes() {
    let value = j(r#""\"\\\/\b\f\n\r\t\u0041\u00e9\u00E9\ud83d\ude00\u0001\u007f""#);
    assert_eq!(
        value.as_str().unwrap(),
        "\"\\/\u{8}\u{c}\n\r\tAéé😀\u{1}\u{7f}"
    );
    // Only what JSON requires is escaped on the way out.
    assert_eq!(
        value.to_json(),
        "\"\\\"\\\\/\\b\\f\\n\\r\\tAéé😀\\u0001\u{7f}\""
    );
    assert_eq!(j(&value.to_json()), value);
    assert_eq!(j(r#""\ud834\udd1e""#).as_str().unwrap(), "\u{1D11E}");
    assert_eq!(Value::from("\u{2028}é").to_json(), "\"\u{2028}é\"");
}

#[test]
fn json_numbers() {
    assert!(matches!(j("9223372036854775807"), Value::Int(i64::MAX)));
    assert!(matches!(j("-9223372036854775808"), Value::Int(i64::MIN)));
    assert!(matches!(j("9223372036854775808"), Value::Float(_)));
    assert!(matches!(j("12345678901234567890123"), Value::Float(_)));
    assert!(matches!(j("1.0"), Value::Float(_)));
    assert!(matches!(j("1e2"), Value::Float(_)));
    assert!(matches!(j("-0"), Value::Float(_)));
    assert_eq!(j("1E2").to_json(), "100.0");
    assert_eq!(j("-0").to_json(), "-0.0");
    assert_eq!(j("1700000000123").to_json(), "1700000000123");
    assert_eq!(Value::from(f64::NAN).to_json(), "null");
    assert_eq!(j("0.1").to_json(), "0.1");
}

#[test]
fn json_objects_keep_order_and_last_duplicate() {
    assert_eq!(
        j(r#"{"z":1,"a":2,"m":3}"#).to_json(),
        r#"{"z":1,"a":2,"m":3}"#
    );
    assert_eq!(j(r#"{"a":1,"b":2,"a":3}"#).to_json(), r#"{"a":3,"b":2}"#);
    let many: String = (0..40).map(|i| format!("\"k{i}\":{i},")).collect();
    let text = format!("{{{many}\"k3\":\"again\"}}");
    let value = j(&text);
    assert_eq!(value.as_object().unwrap().len(), 40);
    assert_eq!(value.get("k3"), Some(&Value::from("again")));
    assert_eq!(value.as_object().unwrap().keys().nth(3), Some("k3"));
}

#[test]
fn json_rejects_malformed() {
    let deep = format!("{}1{}", "[".repeat(200), "]".repeat(200));
    for text in [
        "",
        " ",
        "{",
        "}",
        "[",
        "[1,]",
        "[1 2]",
        "{\"a\":1,}",
        "{\"a\"}",
        "{\"a\":}",
        "{a:1}",
        "{1:2}",
        "01",
        "-",
        "1.",
        ".5",
        "+1",
        "1e",
        "1e+",
        "-01",
        "nul",
        "tru",
        "falsey",
        "NaN",
        "Infinity",
        "\"abc",
        "\"\\x\"",
        "\"\\u12\"",
        "\"\\u12G4\"",
        "\"\\ud800\"",
        "\"\\udc00\"",
        "\"\\ud800\\u0041\"",
        "\"\\ud800x\"",
        "{} x",
        "1 2",
        "[1] ]",
        "null,",
        "'a'",
        "\"a\nb\"",
        "\"a\tb\"",
        "1e999",
        "-1e999",
        "[1,,2]",
        "{\"a\":1 \"b\":2}",
        "\"\\",
        &deep,
    ] {
        assert!(json::parse(text).is_err(), "{text:?} must be rejected");
    }
    let fine = format!("{}1{}", "[".repeat(100), "]".repeat(100));
    assert!(json::parse(&fine).is_ok());
}

#[test]
fn json_equality() {
    assert_eq!(j("1"), j("1.0"));
    assert_eq!(
        j(r#"{"a":1,"b":[2,{"c":3.0}]}"#),
        j(r#"{"b":[2.0,{"c":3}],"a":1.0}"#)
    );
    assert_ne!(j("9007199254740993"), j("9007199254740992.0"));
    assert_ne!(j("1"), j("\"1\""));
    assert_ne!(j("[1,2]"), j("[2,1]"));
    assert_ne!(j(r#"{"a":1}"#), j(r#"{"a":1,"b":null}"#));
    assert_ne!(j("null"), j("false"));
}

// ---------------------------------------------------------------- ids

#[test]
fn id_file_names() {
    for (id, name) in [
        ("local:abc", "local%3Aabc"),
        ("..", "%2E."),
        (".", "%2E"),
        (".hidden", "%2Ehidden"),
        ("a/b", "a%2Fb"),
        ("../../etc", "%2E.%2F..%2Fetc"),
        ("a\\b", "a%5Cb"),
        ("é", "%C3%A9"),
        ("日本", "%E6%97%A5%E6%9C%AC"),
        ("a.b-c_D9", "a.b-c_D9"),
        ("a b%", "a%20b%25"),
        ("nul\0", "nul%00"),
    ] {
        assert_eq!(encode_id(id), name);
        assert_eq!(decode_name(name).as_deref(), Some(id));
    }
    for name in [
        "", "%", "%4", "%3a", "%41", "%G0", ".x", "a b", "%FF", "a/b", "é",
    ] {
        assert_eq!(
            decode_name(name),
            None,
            "{name:?} is not a record file name"
        );
    }
    assert!(check_id("").is_err());
    assert!(check_id(&"x".repeat(200)).is_ok());
    assert!(check_id(&"x".repeat(201)).is_err());
    assert_eq!(decode_name(&"x".repeat(201)), None);
}

#[test]
fn awkward_ids_stay_inside_the_directory() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    let ids = [
        "..",
        ".",
        ".hidden",
        "a/b",
        "../escape",
        "日本",
        "local:abc",
        "plain",
    ];
    for id in ids {
        let mut req = j(r#"{"op":"put","c":"trails","doc":{"n":1}}"#);
        req.as_object_mut().unwrap().insert("id", id);
        assert_eq!(store.handle(&req).get("ok"), Some(&Value::Bool(true)));
    }
    assert_eq!(tmp.names("support"), ["trails"]);
    assert_eq!(
        tmp.names("support/trails"),
        [
            "%2E.%2Fescape.json",
            "%2E..json",
            "%2E.json",
            "%2Ehidden.json",
            "%E6%97%A5%E6%9C%AC.json",
            "a%2Fb.json",
            "local%3Aabc.json",
            "plain.json"
        ]
    );
    let mut sorted: Vec<&str> = ids.to_vec();
    sorted.sort();
    let listed = ok(&mut store, r#"{"op":"ids","c":"trails"}"#);
    let listed: Vec<&str> = listed
        .get("ids")
        .unwrap()
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    assert_eq!(listed, sorted);
    let doc = ok(&mut store, r#"{"op":"get","c":"trails","id":"../escape"}"#);
    assert_eq!(
        doc.get("doc").unwrap().get("id"),
        Some(&Value::from("../escape"))
    );

    assert_eq!(
        err(&mut store, r#"{"op":"get","c":"trails","id":""}"#),
        "id is empty"
    );
    assert_eq!(
        err(&mut store, r#"{"op":"get","c":"trails","id":7}"#),
        "id must be a string"
    );
    assert_eq!(
        err(&mut store, r#"{"op":"get","c":"trails"}"#),
        "missing id"
    );
    let long = format!(r#"{{"op":"get","c":"trails","id":"{}"}}"#, "x".repeat(201));
    assert_eq!(err(&mut store, &long), "id is longer than 200 bytes");
}

#[test]
fn listing_ignores_foreign_files() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    ok(&mut store, r#"{"op":"put","c":"trails","id":"a","doc":{}}"#);
    tmp.write("support/trails/.hidden.json", "{}");
    tmp.write("support/trails/notes.txt", "hello");
    tmp.write("support/trails/b.json.tmp-1-2", "{");
    tmp.write("support/trails/%3a.json", "{}");
    tmp.write("support/trails/sp ace.json", "{}");
    tmp.write("support/trails/json", "{}");
    fs::create_dir_all(tmp.path("support/trails/dir.json")).unwrap();
    assert_eq!(
        ok(&mut store, r#"{"op":"ids","c":"trails"}"#).get("ids"),
        Some(&j(r#"["a"]"#))
    );
    assert_eq!(
        row_ids(&ok(&mut store, r#"{"op":"query","c":"trails"}"#)),
        ["a"]
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"get","c":"trails","id":"dir"}"#).get("doc"),
        Some(&Value::Null)
    );
}

// ---------------------------------------------------------------- records

#[test]
fn put_get_patch_delete_ids() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    assert_eq!(
        ok(&mut store, r#"{"op":"ids","c":"notes"}"#).to_json(),
        r#"{"ok":true,"ids":[]}"#
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"get","c":"notes","id":"a"}"#).to_json(),
        r#"{"ok":true,"doc":null}"#
    );
    assert!(!tmp.path("support").exists(), "reading creates nothing");

    let put = ok(
        &mut store,
        r#"{"op":"put","c":"notes","id":"a","doc":{"title":"One","done":false,"count":3}}"#,
    );
    assert_eq!(put.to_json(), r#"{"ok":true,"rev":1}"#);
    assert_eq!(
        tmp.read("support/notes/a.json"),
        r#"{"title":"One","done":false,"count":3,"id":"a","_v":2}"#
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"get","c":"notes","id":"a"}"#).to_json(),
        r#"{"ok":true,"doc":{"title":"One","done":false,"count":3,"id":"a","_v":2}}"#
    );

    // put replaces the whole record; a wrong id inside the doc is overwritten.
    ok(
        &mut store,
        r#"{"op":"put","c":"notes","id":"a","doc":{"id":"zzz","_v":1,"title":"Two","done":true}}"#,
    );
    assert_eq!(
        tmp.read("support/notes/a.json"),
        r#"{"id":"a","_v":2,"title":"Two","done":true}"#
    );

    // patch merges, null removes, id/_v in the patch are ignored.
    let patched = ok(
        &mut store,
        r#"{"op":"patch","c":"notes","id":"a","doc":{"count":1.5,"tags":["x"],"id":"nope","_v":77}}"#,
    );
    assert_eq!(patched.to_json(), r#"{"ok":true,"rev":3}"#);
    ok(
        &mut store,
        r#"{"op":"patch","c":"notes","id":"a","doc":{"count":null,"title":"Three"}}"#,
    );
    assert_eq!(
        tmp.read("support/notes/a.json"),
        r#"{"id":"a","_v":2,"title":"Three","done":true,"tags":["x"]}"#
    );

    // patch creates a missing record.
    ok(
        &mut store,
        r#"{"op":"patch","c":"notes","id":"b","doc":{"title":"B","done":false}}"#,
    );
    assert_eq!(
        tmp.read("support/notes/b.json"),
        r#"{"title":"B","done":false,"id":"b","_v":2}"#
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"ids","c":"notes"}"#).get("ids"),
        Some(&j(r#"["a","b"]"#))
    );

    assert_eq!(
        ok(&mut store, r#"{"op":"delete","c":"notes","id":"a"}"#).to_json(),
        r#"{"ok":true,"rev":6,"existed":true}"#
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"delete","c":"notes","id":"a"}"#).to_json(),
        r#"{"ok":true,"rev":7,"existed":false}"#
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"get","c":"notes","id":"a"}"#).get("doc"),
        Some(&Value::Null)
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"ids","c":"notes"}"#).get("ids"),
        Some(&j(r#"["b"]"#))
    );
}

#[test]
fn writes_leave_no_temporary_files() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    for round in 0..20 {
        let request = format!(
            r#"{{"op":"put","c":"trails","id":"a","doc":{{"round":{round},"pad":"{}"}}}}"#,
            "x".repeat(round)
        );
        ok(&mut store, &request);
        ok(
            &mut store,
            r#"{"op":"patch","c":"trails","id":"b","doc":{"n":1}}"#,
        );
    }
    // A write that fails validation leaves nothing behind either.
    err(&mut store, r#"{"op":"put","c":"notes","id":"a","doc":{}}"#);
    assert_eq!(tmp.names("support/trails"), ["a.json", "b.json"]);
    assert!(!tmp.path("support/notes").exists());
    assert_eq!(
        j(&tmp.read("support/trails/a.json")).get("round"),
        Some(&Value::Int(19))
    );
}

#[test]
fn validation() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    let put = |store: &mut Store, doc: &str| {
        err(
            store,
            &format!(r#"{{"op":"put","c":"notes","id":"a","doc":{doc}}}"#),
        )
    };
    assert_eq!(
        put(&mut store, r#"{"done":true}"#),
        "missing required field title"
    );
    assert_eq!(
        put(&mut store, r#"{"title":null,"done":true}"#),
        "missing required field title"
    );
    assert_eq!(
        put(&mut store, r#"{"title":"t"}"#),
        "missing required field done"
    );
    assert_eq!(
        put(&mut store, r#"{"title":1,"done":true}"#),
        "field title must be a string, got number"
    );
    assert_eq!(
        put(&mut store, r#"{"title":"t","done":"yes"}"#),
        "field done must be a bool, got string"
    );
    assert_eq!(
        put(&mut store, r#"{"title":"t","done":true,"count":"3"}"#),
        "field count must be a number, got string"
    );
    assert_eq!(
        put(&mut store, r#"{"title":"t","done":true,"tags":{}}"#),
        "field tags must be a array, got object"
    );
    assert_eq!(
        put(&mut store, r#"{"title":"t","done":true,"meta":[]}"#),
        "field meta must be a object, got array"
    );
    assert_eq!(
        err(&mut store, r#"{"op":"put","c":"notes","id":"a","doc":[1]}"#),
        "doc must be an object"
    );
    assert_eq!(
        err(&mut store, r#"{"op":"put","c":"notes","id":"a"}"#),
        "doc must be an object"
    );
    assert!(!tmp.path("support/notes").exists());
    assert_eq!(
        ok(&mut store, r#"{"op":"revs"}"#)
            .get("revs")
            .unwrap()
            .get("notes"),
        Some(&Value::Int(0))
    );

    // Optional fields may be absent or null; "any" takes every type; numbers may be floats.
    ok(
        &mut store,
        r#"{"op":"put","c":"notes","id":"a","doc":{"title":"t","done":true,"count":null,"tags":[],"meta":{},"x":[1]}}"#,
    );
    ok(
        &mut store,
        r#"{"op":"patch","c":"notes","id":"a","doc":{"count":2.5,"x":"text"}}"#,
    );

    // A patch is judged by its result, and a rejected patch changes nothing.
    let before = tmp.read("support/notes/a.json");
    assert_eq!(
        err(
            &mut store,
            r#"{"op":"patch","c":"notes","id":"a","doc":{"title":null}}"#
        ),
        "missing required field title"
    );
    assert_eq!(
        err(
            &mut store,
            r#"{"op":"patch","c":"notes","id":"a","doc":{"done":3}}"#
        ),
        "field done must be a bool, got number"
    );
    assert_eq!(
        err(
            &mut store,
            r#"{"op":"patch","c":"notes","id":"new","doc":{"title":"x"}}"#
        ),
        "missing required field done"
    );
    assert_eq!(tmp.read("support/notes/a.json"), before);
    assert_eq!(
        ok(&mut store, r#"{"op":"revs"}"#)
            .get("revs")
            .unwrap()
            .get("notes"),
        Some(&Value::Int(2))
    );
}

#[test]
fn undeclared_fields_are_preserved() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    ok(
        &mut store,
        r#"{"op":"put","c":"notes","id":"a","doc":{"title":"t","done":true,"future":{"deep":[1,2,{"k":"v"}]},"n":12345678901234}}"#,
    );
    ok(
        &mut store,
        r#"{"op":"patch","c":"notes","id":"a","doc":{"title":"u","other":"kept"}}"#,
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"get","c":"notes","id":"a"}"#)
            .get("doc")
            .unwrap()
            .to_json(),
        r#"{"title":"u","done":true,"future":{"deep":[1,2,{"k":"v"}]},"n":12345678901234,"id":"a","_v":2,"other":"kept"}"#
    );
}

#[test]
fn migrations() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    let raw = r#"{"old":"x","legacy":1,"title":"t","keep":[1]}"#;
    tmp.write("support/notes/a.json", raw);
    let expected = r#"{"title":"t","keep":[1],"new":"x","done":false,"_v":2,"id":"a"}"#;
    assert_eq!(
        ok(&mut store, r#"{"op":"get","c":"notes","id":"a"}"#)
            .get("doc")
            .unwrap()
            .to_json(),
        expected
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"query","c":"notes"}"#)
            .get("rows")
            .unwrap()
            .to_json(),
        format!("[{expected}]")
    );
    // Reads never write.
    assert_eq!(tmp.read("support/notes/a.json"), raw);
    assert_eq!(tmp.names("support/notes"), ["a.json"]);
    // The next patch stores the migrated form.
    ok(
        &mut store,
        r#"{"op":"patch","c":"notes","id":"a","doc":{"count":1}}"#,
    );
    assert_eq!(
        tmp.read("support/notes/a.json"),
        r#"{"title":"t","keep":[1],"new":"x","done":false,"_v":2,"id":"a","count":1}"#
    );

    // rename does not overwrite, set does not overwrite, an explicit _v of 1 migrates too.
    tmp.write(
        "support/notes/b.json",
        r#"{"_v":1,"old":"x","new":"y","done":true,"title":"t"}"#,
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"get","c":"notes","id":"b"}"#)
            .get("doc")
            .unwrap()
            .to_json(),
        r#"{"_v":2,"old":"x","new":"y","done":true,"title":"t","id":"b"}"#
    );
    // A current record is left alone.
    tmp.write("support/notes/c.json", r#"{"_v":2,"old":"x","legacy":1}"#);
    assert_eq!(
        ok(&mut store, r#"{"op":"get","c":"notes","id":"c"}"#)
            .get("doc")
            .unwrap()
            .to_json(),
        r#"{"_v":2,"old":"x","legacy":1,"id":"c"}"#
    );
    // A record from a newer app is returned as is and keeps its version when patched.
    tmp.write(
        "support/notes/d.json",
        r#"{"_v":9,"old":"x","legacy":1,"title":"t","done":true}"#,
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"get","c":"notes","id":"d"}"#)
            .get("doc")
            .unwrap()
            .to_json(),
        r#"{"_v":9,"old":"x","legacy":1,"title":"t","done":true,"id":"d"}"#
    );
    ok(
        &mut store,
        r#"{"op":"patch","c":"notes","id":"d","doc":{"count":4}}"#,
    );
    assert_eq!(
        tmp.read("support/notes/d.json"),
        r#"{"_v":9,"old":"x","legacy":1,"title":"t","done":true,"id":"d","count":4}"#
    );
    // put keeps a higher _v it is handed, and never stores a lower one.
    ok(
        &mut store,
        r#"{"op":"put","c":"notes","id":"e","doc":{"_v":9,"title":"t","done":true}}"#,
    );
    assert_eq!(
        tmp.read("support/notes/e.json"),
        r#"{"_v":9,"title":"t","done":true,"id":"e"}"#
    );
}

#[test]
fn migration_chains() {
    let tmp = Tmp::new();
    let schema = r#"{"collections":[{"name":"hikes","kind":"docs","version":4,"migrations":[
        {"to":4,"rename":{"b":"c"},"drop":["tmp"]},
        {"to":2,"rename":{"a":"b"},"set":{"tmp":1,"two":true}},
        {"to":3,"set":{"three":true}}
    ]}]}"#;
    let mut store = open_with(&tmp, schema);
    tmp.write("support/hikes/v1.json", r#"{"a":"value"}"#);
    tmp.write(
        "support/hikes/v2.json",
        r#"{"_v":2,"a":"stays","b":"value"}"#,
    );
    tmp.write("support/hikes/v3.json", r#"{"_v":3,"b":"value","tmp":5}"#);
    tmp.write("support/hikes/v4.json", r#"{"_v":4,"b":"value","tmp":5}"#);
    let get = |store: &mut Store, id: &str| {
        ok(store, &format!(r#"{{"op":"get","c":"hikes","id":"{id}"}}"#))
            .get("doc")
            .unwrap()
            .to_json()
    };
    assert_eq!(
        get(&mut store, "v1"),
        r#"{"two":true,"three":true,"c":"value","_v":4,"id":"v1"}"#
    );
    assert_eq!(
        get(&mut store, "v2"),
        r#"{"_v":4,"a":"stays","three":true,"c":"value","id":"v2"}"#
    );
    assert_eq!(get(&mut store, "v3"), r#"{"_v":4,"c":"value","id":"v3"}"#);
    assert_eq!(
        get(&mut store, "v4"),
        r#"{"_v":4,"b":"value","tmp":5,"id":"v4"}"#
    );
}

#[test]
fn external_changes_are_seen() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    ok(
        &mut store,
        r#"{"op":"put","c":"trails","id":"a","doc":{"n":1}}"#,
    );
    let get = |store: &mut Store| {
        ok(store, r#"{"op":"get","c":"trails","id":"a"}"#)
            .get("doc")
            .unwrap()
            .to_json()
    };
    assert_eq!(get(&mut store), r#"{"n":1,"id":"a","_v":1}"#);
    // Same length, written straight away by other code.
    tmp.write("support/trails/a.json", r#"{"n":2,"id":"a","_v":1}"#);
    assert_eq!(get(&mut store), r#"{"n":2,"id":"a","_v":1}"#);
    tmp.write("support/trails/a.json", r#"{"other":"writer"}"#);
    assert_eq!(get(&mut store), r#"{"other":"writer","id":"a"}"#);
    tmp.write("support/trails/b.json", r#"{"n":5}"#);
    assert_eq!(
        row_ids(&ok(&mut store, r#"{"op":"query","c":"trails"}"#)),
        ["a", "b"]
    );
    fs::remove_file(tmp.path("support/trails/a.json")).unwrap();
    assert_eq!(
        ok(&mut store, r#"{"op":"get","c":"trails","id":"a"}"#).get("doc"),
        Some(&Value::Null)
    );
    assert_eq!(
        row_ids(&ok(&mut store, r#"{"op":"query","c":"trails"}"#)),
        ["b"]
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"ids","c":"trails"}"#).get("ids"),
        Some(&j(r#"["b"]"#))
    );
}

#[test]
fn cache_follows_mtime_and_length() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    let path = tmp.path("support/trails/a.json");
    tmp.write("support/trails/a.json", r#"{"n":1}"#);
    age(&path, 60);
    let get = |store: &mut Store| {
        ok(store, r#"{"op":"get","c":"trails","id":"a"}"#)
            .get("doc")
            .unwrap()
            .to_json()
    };
    assert_eq!(get(&mut store), r#"{"n":1,"id":"a"}"#);
    assert_eq!(get(&mut store), r#"{"n":1,"id":"a"}"#);
    ok(&mut store, r#"{"op":"query","c":"trails"}"#);
    assert_eq!(
        store.parses("trails"),
        1,
        "an unchanged, settled file is parsed once"
    );

    // Another length under an old mtime.
    tmp.write("support/trails/a.json", r#"{"n":22}"#);
    age(&path, 60);
    assert_eq!(get(&mut store), r#"{"n":22,"id":"a"}"#);
    assert_eq!(store.parses("trails"), 2);
    // The same length under another mtime.
    tmp.write("support/trails/a.json", r#"{"n":33}"#);
    age(&path, 30);
    assert_eq!(get(&mut store), r#"{"n":33,"id":"a"}"#);
    assert_eq!(get(&mut store), r#"{"n":33,"id":"a"}"#);
    assert_eq!(store.parses("trails"), 3);

    // A file modified a moment ago is not trusted to the cache yet.
    tmp.write("support/trails/a.json", r#"{"n":44}"#);
    get(&mut store);
    get(&mut store);
    assert_eq!(store.parses("trails"), 5);

    // The store's own write is seen by its next read.
    ok(
        &mut store,
        r#"{"op":"patch","c":"trails","id":"a","doc":{"n":55}}"#,
    );
    assert_eq!(get(&mut store), r#"{"n":55,"id":"a","_v":1}"#);
}

#[test]
fn corrupt_files_are_quarantined_and_reported() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    ok(
        &mut store,
        r#"{"op":"put","c":"trails","id":"a","doc":{"n":1}}"#,
    );
    ok(
        &mut store,
        r#"{"op":"put","c":"trails","id":"e","doc":{"n":2}}"#,
    );
    tmp.write("support/trails/b.json", r#"{"n":1,"#);
    tmp.write("support/trails/c.json", "[1,2]");
    tmp.write("support/trails/d.json", "");
    tmp.write("support/trails/f.json", r#"{"_v":"two"}"#);
    fs::write(tmp.path("support/trails/g.json"), [0xff, 0xfe, b'{', b'}']).unwrap();
    tmp.write("support/trails/local%3Ah.json", "{} trailing");

    let response = ok(&mut store, r#"{"op":"query","c":"trails"}"#);
    assert_eq!(row_ids(&response), ["a", "e"]);
    assert_eq!(
        response.get("quarantined"),
        Some(&j(r#"["b","c","d","f","g","local:h"]"#))
    );
    assert_eq!(
        tmp.names("support/trails"),
        [".quarantine", "a.json", "e.json"]
    );
    assert_eq!(
        tmp.names("support/trails/.quarantine"),
        [
            "b.json",
            "c.json",
            "d.json",
            "f.json",
            "g.json",
            "local%3Ah.json"
        ]
    );
    assert_eq!(tmp.read("support/trails/.quarantine/b.json"), r#"{"n":1,"#);

    // Reported once: the next query is clean.
    let again = ok(&mut store, r#"{"op":"query","c":"trails"}"#);
    assert_eq!(again.get("quarantined"), None);
    assert_eq!(
        ok(&mut store, r#"{"op":"ids","c":"trails"}"#).get("ids"),
        Some(&j(r#"["a","e"]"#))
    );

    // get reports it too, and an earlier quarantined copy is never overwritten.
    tmp.write("support/trails/b.json", "second");
    assert_eq!(
        ok(&mut store, r#"{"op":"get","c":"trails","id":"b"}"#).to_json(),
        r#"{"ok":true,"doc":null,"quarantined":["b"]}"#
    );
    tmp.write("support/trails/b.json", "third");
    assert_eq!(
        ok(&mut store, r#"{"op":"query","c":"trails","q":{"id":"b"}}"#).to_json(),
        r#"{"ok":true,"doc":null,"quarantined":["b"]}"#
    );
    assert_eq!(tmp.read("support/trails/.quarantine/b.json"), r#"{"n":1,"#);
    assert_eq!(tmp.read("support/trails/.quarantine/b.json.1"), "second");
    assert_eq!(tmp.read("support/trails/.quarantine/b.json.2"), "third");

    // patch does not build a new record on top of a corrupt one.
    tmp.write("support/trails/b.json", "fourth");
    let response = store.handle(&j(r#"{"op":"patch","c":"trails","id":"b","doc":{"n":9}}"#));
    assert_eq!(
        response.to_json(),
        r#"{"ok":false,"error":"record b could not be parsed and was quarantined; nothing was written","quarantined":["b"]}"#
    );
    assert!(!tmp.path("support/trails/b.json").exists());
    assert_eq!(tmp.read("support/trails/.quarantine/b.json.3"), "fourth");
    // A byte-order mark is not corruption.
    tmp.write("support/trails/bom.json", "\u{feff}{\"n\":3}");
    assert_eq!(
        ok(&mut store, r#"{"op":"get","c":"trails","id":"bom"}"#)
            .get("doc")
            .unwrap()
            .to_json(),
        r#"{"n":3,"id":"bom"}"#
    );
}

// ---------------------------------------------------------------- query

const ROWS: &str = r#"[
  {"id":"a","name":"Blue Ridge","isSaved":true,"stats":{"km":5,"up":300},"kind":"a","photo":"p.jpg","owner":"me","dateAdded":30,"tags":["Easy","loop"]},
  {"id":"b","name":"ridge walk","isSaved":false,"stats":{"km":12.5,"up":900},"kind":"b","photo":null,"owner":"you","dateAdded":10,"tags":[]},
  {"id":"c","name":"Canyon","isSaved":true,"stats":{"km":20.0},"kind":"c","owner":"you","dateAdded":20,"tags":[1,"x"]},
  {"id":"d","name":"Áltos","isSaved":true,"stats":{"km":4.9},"kind":"a","photo":"q.jpg","dateAdded":20,"flag":true},
  {"id":"e","name":"zeta","stats":"none","kind":"b","owner":null,"dateAdded":"soon","flag":false,"dotted.key":7}
]"#;

fn seeded(tmp: &Tmp) -> Store {
    let mut store = open(tmp);
    for row in j(ROWS).as_array().unwrap() {
        let mut request = j(r#"{"op":"put","c":"trails"}"#);
        let map = request.as_object_mut().unwrap();
        map.insert("id", row.get("id").unwrap().clone());
        map.insert("doc", row.clone());
        assert_eq!(store.handle(&request).get("ok"), Some(&Value::Bool(true)));
    }
    store
}

fn found(store: &mut Store, q: &str) -> String {
    row_ids(&ok(
        store,
        &format!(r#"{{"op":"query","c":"trails","q":{q}}}"#),
    ))
    .join("")
}

#[test]
fn where_operators() {
    let tmp = Tmp::new();
    let mut store = seeded(&tmp);
    let s = &mut store;
    assert_eq!(found(s, "{}"), "abcde");
    assert_eq!(found(s, r#"{"where":{}}"#), "abcde");
    // Equality, plain and spelled out; integers and floats are one kind of number.
    assert_eq!(found(s, r#"{"where":{"isSaved":true}}"#), "acd");
    assert_eq!(found(s, r#"{"where":{"kind":"a"}}"#), "ad");
    assert_eq!(found(s, r#"{"where":{"kind":{"eq":"a"}}}"#), "ad");
    assert_eq!(found(s, r#"{"where":{"stats.km":5.0}}"#), "a");
    assert_eq!(found(s, r#"{"where":{"stats.km":20}}"#), "c");
    assert_eq!(found(s, r#"{"where":{"dateAdded":20.0}}"#), "cd");
    assert_eq!(
        found(s, r#"{"where":{"stats":{"eq":{"up":300.0,"km":5}}}}"#),
        "a"
    );
    assert_eq!(found(s, r#"{"where":{"tags":["Easy","loop"]}}"#), "a");
    assert_eq!(found(s, r#"{"where":{"tags":{"eq":[]}}}"#), "b");
    assert_eq!(found(s, r#"{"where":{"photo":null}}"#), "bce");
    assert_eq!(found(s, r#"{"where":{"isSaved":"true"}}"#), "");
    assert_eq!(found(s, r#"{"where":{"dotted.key":7}}"#), "e");
    assert_eq!(found(s, r#"{"where":{"stats.km.deeper":1}}"#), "");
    // ne: a missing field is not equal to anything but null.
    assert_eq!(found(s, r#"{"where":{"owner":{"ne":"me"}}}"#), "bcde");
    assert_eq!(found(s, r#"{"where":{"owner":{"ne":null}}}"#), "abc");
    assert_eq!(found(s, r#"{"where":{"stats.km":{"ne":5}}}"#), "bcde");
    // Ranges: numbers with numbers, strings with strings, nothing else.
    assert_eq!(
        found(s, r#"{"where":{"stats.km":{"gte":5,"lt":20}}}"#),
        "ab"
    );
    assert_eq!(
        found(s, r#"{"where":{"stats.km":{"gt":5,"lte":20}}}"#),
        "bc"
    );
    assert_eq!(found(s, r#"{"where":{"stats.km":{"gt":4.9}}}"#), "abc");
    assert_eq!(found(s, r#"{"where":{"stats.km":{"lt":5}}}"#), "d");
    assert_eq!(found(s, r#"{"where":{"stats.up":{"lt":100000}}}"#), "ab");
    assert_eq!(found(s, r#"{"where":{"dateAdded":{"gte":"a"}}}"#), "e");
    assert_eq!(found(s, r#"{"where":{"dateAdded":{"lt":25}}}"#), "bcd");
    assert_eq!(found(s, r#"{"where":{"name":{"gte":"a"}}}"#), "bde");
    assert_eq!(found(s, r#"{"where":{"name":{"lt":"a"}}}"#), "ac");
    assert_eq!(found(s, r#"{"where":{"name":{"gt":"zeta"}}}"#), "d");
    // in
    assert_eq!(found(s, r#"{"where":{"kind":{"in":["a","b"]}}}"#), "abde");
    assert_eq!(
        found(s, r#"{"where":{"stats.km":{"in":[5.0,20,"x"]}}}"#),
        "ac"
    );
    assert_eq!(found(s, r#"{"where":{"kind":{"in":[]}}}"#), "");
    assert_eq!(found(s, r#"{"where":{"photo":{"in":[null]}}}"#), "bce");
    // contains: case-insensitive substring, or array membership.
    assert_eq!(found(s, r#"{"where":{"name":{"contains":"ridge"}}}"#), "ab");
    assert_eq!(
        found(s, r#"{"where":{"name":{"contains":"RIDGE W"}}}"#),
        "b"
    );
    assert_eq!(found(s, r#"{"where":{"name":{"contains":"áLT"}}}"#), "d");
    assert_eq!(found(s, r#"{"where":{"name":{"contains":""}}}"#), "abcde");
    assert_eq!(found(s, r#"{"where":{"tags":{"contains":"Easy"}}}"#), "a");
    assert_eq!(found(s, r#"{"where":{"tags":{"contains":"easy"}}}"#), "");
    assert_eq!(found(s, r#"{"where":{"tags":{"contains":1.0}}}"#), "c");
    assert_eq!(found(s, r#"{"where":{"dateAdded":{"contains":2}}}"#), "");
    assert_eq!(found(s, r#"{"where":{"name":{"contains":5}}}"#), "");
    // exists
    assert_eq!(found(s, r#"{"where":{"photo":{"exists":true}}}"#), "ad");
    assert_eq!(found(s, r#"{"where":{"photo":{"exists":false}}}"#), "bce");
    assert_eq!(found(s, r#"{"where":{"stats.up":{"exists":true}}}"#), "ab");
    assert_eq!(found(s, r#"{"where":{"flag":{"exists":true}}}"#), "de");
    // Everything must hold.
    assert_eq!(
        found(
            s,
            r#"{"where":{"isSaved":true,"kind":{"in":["a","c"]},"stats.km":{"gte":5}}}"#
        ),
        "ac"
    );
    assert_eq!(
        found(s, r#"{"where":{"owner":{"ne":"me","exists":true}}}"#),
        "bc"
    );
}

#[test]
fn query_errors() {
    let tmp = Tmp::new();
    let mut store = seeded(&tmp);
    let q = |store: &mut Store, q: &str| {
        err(store, &format!(r#"{{"op":"query","c":"trails","q":{q}}}"#))
    };
    assert_eq!(
        q(&mut store, r#"{"where":{"name":{"like":"x"}}}"#),
        "where.name: unknown operator like"
    );
    assert_eq!(
        q(&mut store, r#"{"where":{"name":{"gt":1,"regex":"x"}}}"#),
        "where.name: unknown operator regex"
    );
    assert!(
        q(&mut store, r#"{"where":{"name":{}}}"#).starts_with("where.name: empty operator object")
    );
    assert_eq!(
        q(&mut store, r#"{"where":{"name":{"in":"a"}}}"#),
        "where.name.in needs an array"
    );
    assert_eq!(
        q(&mut store, r#"{"where":{"name":{"exists":1}}}"#),
        "where.name.exists needs true or false"
    );
    assert_eq!(
        q(&mut store, r#"{"where":{"name":{"gt":true}}}"#),
        "where.name.gt needs a number or a string"
    );
    assert_eq!(
        q(&mut store, r#"{"where":[1]}"#),
        "q.where must be an object"
    );
    assert_eq!(
        q(&mut store, r#"{"limit":-1}"#),
        "q.limit must be a non-negative integer"
    );
    assert_eq!(
        q(&mut store, r#"{"offset":1.5}"#),
        "q.offset must be a non-negative integer"
    );
    assert_eq!(
        q(&mut store, r#"{"order":5}"#),
        "q.order must be a string or an array of strings"
    );
    assert_eq!(
        q(&mut store, r#"{"order":["name",5]}"#),
        "q.order must be an array of strings"
    );
    assert_eq!(
        q(&mut store, r#"{"order":"-"}"#),
        "q.order has an empty field name"
    );
    assert_eq!(
        q(&mut store, r#"{"select":"name"}"#),
        "q.select must be an array of strings"
    );
    assert_eq!(
        q(&mut store, r#"{"sort":"name"}"#),
        "unknown query key sort"
    );
    assert_eq!(q(&mut store, r#"{"id":5}"#), "q.id must be a string");
    assert_eq!(q(&mut store, "[]"), "q must be an object");
    // Errors do not depend on there being rows.
    assert_eq!(
        err(
            &mut store,
            r#"{"op":"query","c":"notes","q":{"where":{"a":{"nope":1}}}}"#
        ),
        "where.a: unknown operator nope"
    );
}

#[test]
fn ordering() {
    let tmp = Tmp::new();
    let mut store = seeded(&tmp);
    let s = &mut store;
    // No order: ascending id.
    assert_eq!(found(s, "{}"), "abcde");
    // Code point order: capitals, then lower case, then the accented capital.
    assert_eq!(found(s, r#"{"order":"name"}"#), "acbed");
    assert_eq!(found(s, r#"{"order":["-name"]}"#), "debca");
    // Numbers numerically, integer or float; the string-valued one ranks after numbers.
    assert_eq!(found(s, r#"{"order":"stats.km"}"#), "dabce");
    assert_eq!(found(s, r#"{"order":"-stats.km"}"#), "cbade");
    // Ties fall back to ascending id in both directions; types rank number < string.
    assert_eq!(found(s, r#"{"order":"dateAdded"}"#), "bcdae");
    assert_eq!(found(s, r#"{"order":"-dateAdded"}"#), "eacdb");
    assert_eq!(found(s, r#"{"order":["-dateAdded","-name"]}"#), "eadcb");
    assert_eq!(found(s, r#"{"order":["kind","-stats.km"]}"#), "adbec");
    // Missing and null are last whichever the direction.
    assert_eq!(found(s, r#"{"order":"photo"}"#), "adbce");
    assert_eq!(found(s, r#"{"order":"-photo"}"#), "dabce");
    assert_eq!(found(s, r#"{"order":"stats.up"}"#), "abcde");
    assert_eq!(found(s, r#"{"order":"-stats.up"}"#), "bacde");
    assert_eq!(found(s, r#"{"order":"owner"}"#), "abcde");
    assert_eq!(found(s, r#"{"order":"-owner"}"#), "bcade");
    // Booleans: false before true.
    assert_eq!(found(s, r#"{"order":"flag"}"#), "edabc");
    assert_eq!(found(s, r#"{"order":"-flag"}"#), "deabc");
    assert_eq!(found(s, r#"{"order":"isSaved"}"#), "bacde");
    assert_eq!(found(s, r#"{"order":"-id"}"#), "edcba");
}

#[test]
fn offset_limit_select() {
    let tmp = Tmp::new();
    let mut store = seeded(&tmp);
    let s = &mut store;
    assert_eq!(found(s, r#"{"limit":2}"#), "ab");
    assert_eq!(found(s, r#"{"offset":1,"limit":2}"#), "bc");
    assert_eq!(found(s, r#"{"offset":3}"#), "de");
    assert_eq!(found(s, r#"{"offset":4.0,"limit":50}"#), "e");
    assert_eq!(found(s, r#"{"offset":9}"#), "");
    assert_eq!(found(s, r#"{"limit":0}"#), "");
    assert_eq!(
        found(
            s,
            r#"{"order":"-id","offset":1,"limit":2,"where":{"isSaved":true}}"#
        ),
        "ca"
    );

    let rows = ok(
        s,
        r#"{"op":"query","c":"trails","q":{"select":["name","stats.km","stats.up","missing","dotted.key"],"offset":2}}"#,
    );
    assert_eq!(
        rows.get("rows").unwrap().to_json(),
        r#"[{"id":"c","name":"Canyon","stats":{"km":20.0}},{"id":"d","name":"Áltos","stats":{"km":4.9}},{"id":"e","name":"zeta","dotted.key":7}]"#
    );
    let rows = ok(
        s,
        r#"{"op":"query","c":"trails","q":{"select":[],"limit":2}}"#,
    );
    assert_eq!(
        rows.get("rows").unwrap().to_json(),
        r#"[{"id":"a"},{"id":"b"}]"#
    );
    let rows = ok(
        s,
        r#"{"op":"query","c":"trails","q":{"select":["stats","id"],"limit":1}}"#,
    );
    assert_eq!(
        rows.get("rows").unwrap().to_json(),
        r#"[{"id":"a","stats":{"km":5,"up":300}}]"#
    );
    // Filtering and ordering see the whole record, not the selection.
    let rows = ok(
        s,
        r#"{"op":"query","c":"trails","q":{"select":["kind"],"where":{"isSaved":true},"order":"-name"}}"#,
    );
    assert_eq!(
        rows.get("rows").unwrap().to_json(),
        r#"[{"id":"d","kind":"a"},{"id":"c","kind":"c"},{"id":"a","kind":"a"}]"#
    );

    // q.id: one record, where/order/limit ignored, select applied.
    let one = ok(
        s,
        r#"{"op":"query","c":"trails","q":{"id":"b","where":{"kind":"zzz"},"limit":0,"select":["stats.up"]}}"#,
    );
    assert_eq!(
        one.to_json(),
        r#"{"ok":true,"doc":{"id":"b","stats":{"up":900}}}"#
    );
    let whole = ok(s, r#"{"op":"query","c":"trails","q":{"id":"b"}}"#);
    assert_eq!(
        whole.get("doc"),
        ok(s, r#"{"op":"get","c":"trails","id":"b"}"#).get("doc")
    );
    let none = ok(s, r#"{"op":"query","c":"trails","q":{"id":"nope"}}"#);
    assert_eq!(none.to_json(), r#"{"ok":true,"doc":null}"#);
}

#[test]
fn eval_matches_query() {
    let tmp = Tmp::new();
    let mut store = seeded(&tmp);
    let all = ok(&mut store, r#"{"op":"query","c":"trails"}"#)
        .get("rows")
        .unwrap()
        .clone();
    // The caller's rows arrive in any order.
    let mut shuffled = all.as_array().unwrap().clone();
    shuffled.reverse();
    shuffled.swap(1, 3);
    let mut blank = Store::open(&j("{}"), &j(r#"{"collections":[]}"#)).unwrap();
    for q in [
        "{}",
        r#"{"where":{"isSaved":true,"stats.km":{"gte":5,"lt":20}}}"#,
        r#"{"where":{"name":{"contains":"ridge"}},"order":["-dateAdded","name"]}"#,
        r#"{"where":{"kind":{"in":["a","b"]},"photo":{"exists":true},"owner":{"ne":"me"}}}"#,
        r#"{"order":["-dateAdded","name"],"offset":1,"limit":3,"select":["name","stats.km"]}"#,
        r#"{"order":"-stats.up","select":["stats.up"]}"#,
        r#"{"id":"c","select":["name"]}"#,
        r#"{"id":"c"}"#,
        r#"{"id":"nope"}"#,
        r#"{"limit":0}"#,
    ] {
        let queried = ok(
            &mut store,
            &format!(r#"{{"op":"query","c":"trails","q":{q}}}"#),
        );
        let mut request = j(&format!(r#"{{"op":"eval","q":{q}}}"#));
        request
            .as_object_mut()
            .unwrap()
            .insert("rows", shuffled.clone());
        let evaluated = blank.handle(&request);
        assert_eq!(evaluated.to_json(), queried.to_json(), "q = {q}");
    }
    assert_eq!(
        ok(&mut blank, r#"{"op":"eval","rows":[{"id":2,"n":1},{"n":1},{"id":1,"n":1},{"id":"x","n":0}],"q":{"order":"-n"}}"#)
            .get("rows")
            .unwrap()
            .to_json(),
        r#"[{"id":1,"n":1},{"id":2,"n":1},{"n":1},{"id":"x","n":0}]"#
    );
    assert_eq!(
        ok(&mut blank, r#"{"op":"eval","rows":[]}"#).to_json(),
        r#"{"ok":true,"rows":[]}"#
    );
    assert_eq!(
        err(&mut blank, r#"{"op":"eval","q":{}}"#),
        "rows must be an array"
    );
    assert_eq!(
        err(&mut blank, r#"{"op":"eval","rows":[{},3]}"#),
        "rows[1] is not an object"
    );
    assert_eq!(
        err(
            &mut blank,
            r#"{"op":"eval","rows":[],"q":{"where":{"a":{"x":1}}}}"#
        ),
        "where.a: unknown operator x"
    );
}

// ---------------------------------------------------------------- logs

#[test]
fn log_append_and_lines() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    let lines = |store: &mut Store, extra: &str| {
        ok(
            store,
            &format!(r#"{{"op":"lines","c":"breadcrumbs","id":"walk:1"{extra}}}"#),
        )
        .to_json()
    };
    assert_eq!(
        lines(&mut store, ""),
        r#"{"ok":true,"lines":[],"next":0,"bad":0}"#
    );
    assert!(!tmp.path("documents").exists());

    for i in 0..5 {
        let request = format!(
            r#"{{"op":"append","c":"breadcrumbs","id":"walk:1","line":{{"i":{i},"note":"a\nb é"}}}}"#
        );
        assert_eq!(
            ok(&mut store, &request).get("rev"),
            Some(&Value::Int(i + 1))
        );
    }
    let file = "documents/breadcrumbs/walk%3A1.jsonl";
    assert_eq!(tmp.read(file).lines().count(), 5);
    assert_eq!(
        tmp.read(file).lines().next(),
        Some(r#"{"i":0,"note":"a\nb é"}"#)
    );
    assert_eq!(
        lines(&mut store, r#","from":1,"limit":2"#),
        r#"{"ok":true,"lines":[{"i":1,"note":"a\nb é"},{"i":2,"note":"a\nb é"}],"next":3,"bad":0}"#
    );
    assert_eq!(
        lines(&mut store, r#","from":5"#),
        r#"{"ok":true,"lines":[],"next":5,"bad":0}"#
    );
    assert_eq!(
        lines(&mut store, r#","from":3,"limit":0"#),
        r#"{"ok":true,"lines":[],"next":3,"bad":0}"#
    );
    assert_eq!(
        j(&lines(&mut store, ""))
            .get("lines")
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        5
    );
    assert_eq!(
        j(&lines(&mut store, r#","from":4,"limit":500"#)).get("next"),
        Some(&Value::Int(5))
    );
    // Any JSON value is a line.
    ok(
        &mut store,
        r#"{"op":"append","c":"breadcrumbs","id":"other","line":[1,"two",null]}"#,
    );
    assert_eq!(
        tmp.read("documents/breadcrumbs/other.jsonl"),
        "[1,\"two\",null]\n"
    );
    assert_eq!(
        err(
            &mut store,
            r#"{"op":"append","c":"breadcrumbs","id":"other"}"#
        ),
        "missing line"
    );
    assert_eq!(
        err(
            &mut store,
            r#"{"op":"lines","c":"breadcrumbs","id":"other","from":-1}"#
        ),
        "from must be a non-negative integer"
    );
}

#[test]
fn log_bad_and_partial_lines() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    let file = "documents/breadcrumbs/w.jsonl";
    tmp.write(
        file,
        "{\"i\":0}\nnot json\n\n{\"i\":3}\r\n{\"i\":4}\n{\"i\":5,\"torn",
    );
    let lines = |store: &mut Store, extra: &str| {
        ok(
            store,
            &format!(r#"{{"op":"lines","c":"breadcrumbs","id":"w"{extra}}}"#),
        )
        .to_json()
    };
    // The torn last line is neither returned nor counted.
    assert_eq!(
        lines(&mut store, ""),
        r#"{"ok":true,"lines":[{"i":0},{"i":3},{"i":4}],"next":5,"bad":2}"#
    );
    // Indexes count every complete line, bad ones included.
    assert_eq!(
        lines(&mut store, r#","limit":2"#),
        r#"{"ok":true,"lines":[{"i":0},{"i":3}],"next":4,"bad":2}"#
    );
    assert_eq!(
        lines(&mut store, r#","from":4"#),
        r#"{"ok":true,"lines":[{"i":4}],"next":5,"bad":0}"#
    );
    assert_eq!(
        lines(&mut store, r#","from":2,"limit":1"#),
        r#"{"ok":true,"lines":[{"i":3}],"next":4,"bad":1}"#
    );
    assert_eq!(
        lines(&mut store, r#","from":9"#),
        r#"{"ok":true,"lines":[],"next":5,"bad":0}"#
    );
    // The writer finishes its line: now it is there.
    tmp.write(
        file,
        "{\"i\":0}\nnot json\n\n{\"i\":3}\r\n{\"i\":4}\n{\"i\":5,\"torn\":1}\n",
    );
    assert_eq!(
        lines(&mut store, r#","from":5"#),
        r#"{"ok":true,"lines":[{"i":5,"torn":1}],"next":6,"bad":0}"#
    );

    // Appending after a torn line does not glue the new line onto it.
    tmp.write(file, "{\"i\":0}\n{\"torn");
    ok(
        &mut store,
        r#"{"op":"append","c":"breadcrumbs","id":"w","line":{"i":1}}"#,
    );
    assert_eq!(tmp.read(file), "{\"i\":0}\n{\"torn\n{\"i\":1}\n");
    assert_eq!(
        lines(&mut store, ""),
        r#"{"ok":true,"lines":[{"i":0},{"i":1}],"next":3,"bad":1}"#
    );
}

// ---------------------------------------------------------------- revisions, errors, open

#[test]
fn revisions() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    let revs = |store: &mut Store| ok(store, r#"{"op":"revs"}"#).to_json();
    assert_eq!(
        revs(&mut store),
        r#"{"ok":true,"revs":{"notes":0,"trails":0,"breadcrumbs":0,"settings":0}}"#
    );
    ok(&mut store, r#"{"op":"put","c":"trails","id":"a","doc":{}}"#);
    ok(
        &mut store,
        r#"{"op":"patch","c":"trails","id":"a","doc":{"n":1}}"#,
    );
    ok(&mut store, r#"{"op":"delete","c":"trails","id":"a"}"#);
    ok(
        &mut store,
        r#"{"op":"append","c":"breadcrumbs","id":"w","line":{}}"#,
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"touch","c":"settings"}"#).to_json(),
        r#"{"ok":true,"rev":1}"#
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"touch","c":"settings"}"#).to_json(),
        r#"{"ok":true,"rev":2}"#
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"touch","c":"trails"}"#).to_json(),
        r#"{"ok":true,"rev":4}"#
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"touch","c":"breadcrumbs"}"#).to_json(),
        r#"{"ok":true,"rev":2}"#
    );
    // Reads and failures do not move a revision.
    ok(&mut store, r#"{"op":"get","c":"trails","id":"a"}"#);
    ok(&mut store, r#"{"op":"query","c":"trails"}"#);
    ok(&mut store, r#"{"op":"ids","c":"trails"}"#);
    ok(&mut store, r#"{"op":"lines","c":"breadcrumbs","id":"w"}"#);
    err(&mut store, r#"{"op":"put","c":"notes","id":"a","doc":{}}"#);
    err(&mut store, r#"{"op":"touch","c":"nope"}"#);
    assert_eq!(
        revs(&mut store),
        r#"{"ok":true,"revs":{"notes":0,"trails":4,"breadcrumbs":2,"settings":2}}"#
    );
}

#[test]
fn wrong_kind_unknown_collection_unknown_op() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    for op in ["get", "put", "patch", "delete", "ids", "query"] {
        for (collection, kind) in [("breadcrumbs", "log"), ("settings", "native")] {
            let request = format!(r#"{{"op":"{op}","c":"{collection}","id":"a","doc":{{}}}}"#);
            assert_eq!(
                err(&mut store, &request),
                format!("{op} is not supported on a {kind} collection")
            );
        }
    }
    for op in ["append", "lines"] {
        for (collection, kind) in [("notes", "docs"), ("settings", "native")] {
            let request = format!(r#"{{"op":"{op}","c":"{collection}","id":"a","line":{{}}}}"#);
            assert_eq!(
                err(&mut store, &request),
                format!("{op} is not supported on a {kind} collection")
            );
        }
    }
    for op in [
        "get", "put", "patch", "delete", "ids", "query", "append", "lines", "touch",
    ] {
        let request = format!(r#"{{"op":"{op}","c":"ghosts","id":"a","doc":{{}},"line":{{}}}}"#);
        assert_eq!(err(&mut store, &request), "unknown collection ghosts");
    }
    assert_eq!(err(&mut store, r#"{"op":"get","id":"a"}"#), "missing c");
    assert_eq!(
        err(&mut store, r#"{"op":"get","c":5,"id":"a"}"#),
        "c must be a string"
    );
    assert_eq!(err(&mut store, r#"{"op":"explode"}"#), "unknown op explode");
    assert_eq!(err(&mut store, r#"{"c":"notes"}"#), "missing op");
    assert_eq!(err(&mut store, r#"{"op":7}"#), "op must be a string");
    assert_eq!(
        err(&mut store, r#"[1]"#),
        "the request must be a JSON object"
    );
    assert!(!tmp.path("support").exists() && !tmp.path("documents").exists());
}

#[test]
fn open_describes_and_validates() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    let mut request = j(r#"{"op":"open"}"#);
    request
        .as_object_mut()
        .unwrap()
        .insert("roots", tmp.roots());
    request.as_object_mut().unwrap().insert("schema", j(SCHEMA));
    ok(&mut store, r#"{"op":"touch","c":"notes"}"#);
    // Opening again replaces the store: revisions restart.
    assert_eq!(
        store.handle(&request).to_json(),
        r#"{"ok":true,"collections":{"notes":{"version":2,"kind":"docs","access":"write"},"trails":{"version":1,"kind":"docs","access":"read"},"breadcrumbs":{"version":1,"kind":"log","access":"read"},"settings":{"version":1,"kind":"native","access":"write"}}}"#
    );
    assert_eq!(
        ok(&mut store, r#"{"op":"revs"}"#)
            .get("revs")
            .unwrap()
            .get("notes"),
        Some(&Value::Int(0))
    );

    // Defaults: root support, dir = name, ext json / jsonl.
    ok(&mut store, r#"{"op":"put","c":"trails","id":"a","doc":{}}"#);
    assert!(tmp.path("support/trails/a.json").exists());
    let mut nested = open_with(
        &tmp,
        r#"{"collections":[{"name":"t","kind":"docs","root":"cache","dir":"deep/er","ext":"trail"},{"name":"l","kind":"log","root":"cache"}]}"#,
    );
    ok(&mut nested, r#"{"op":"put","c":"t","id":"a","doc":{}}"#);
    ok(&mut nested, r#"{"op":"append","c":"l","id":"a","line":1}"#);
    assert!(tmp.path("cache/deep/er/a.trail").exists());
    assert!(tmp.path("cache/l/a.jsonl").exists());
    assert_eq!(
        ok(&mut nested, r#"{"op":"ids","c":"t"}"#).get("ids"),
        Some(&j(r#"["a"]"#))
    );

    // A failed open leaves the store as it was.
    ok(&mut store, r#"{"op":"touch","c":"notes"}"#);
    let bad = |store: &mut Store, collections: &str| {
        let mut request = j(&format!(
            r#"{{"op":"open","schema":{{"collections":{collections}}}}}"#
        ));
        request
            .as_object_mut()
            .unwrap()
            .insert("roots", tmp.roots());
        err(store, &request.to_json())
    };
    let s = &mut store;
    assert_eq!(
        bad(
            s,
            r#"[{"name":"a","kind":"docs"},{"name":"a","kind":"log"}]"#
        ),
        "duplicate collection a"
    );
    assert_eq!(
        bad(s, r#"[{"name":"a","kind":"docs","root":"nowhere"}]"#),
        "collection a: unknown root nowhere"
    );
    assert_eq!(
        bad(s, r#"[{"name":"a","kind":"table"}]"#),
        "collection a: unknown kind table"
    );
    assert_eq!(bad(s, r#"[{"name":"a"}]"#), "collection a: missing kind");
    assert_eq!(
        bad(s, r#"[{"kind":"docs"}]"#),
        "a collection needs a non-empty string name"
    );
    assert_eq!(
        bad(s, r#"[{"name":"","kind":"docs"}]"#),
        "a collection needs a non-empty string name"
    );
    assert_eq!(bad(s, "[5]"), "a collection must be an object");
    assert_eq!(bad(s, "{}"), "schema.collections must be an array");
    for dir in ["../up", "a/../b", "/abs", "", "..", "a\\\\..\\\\b", "./a"] {
        let message = bad(
            s,
            &format!(r#"[{{"name":"a","kind":"docs","dir":"{dir}"}}]"#),
        );
        assert!(
            message.ends_with("must be a relative path without '..'"),
            "{dir}: {message}"
        );
    }
    assert!(bad(s, r#"[{"name":"../a","kind":"docs"}]"#)
        .ends_with("must be a relative path without '..'"));
    assert!(bad(s, r#"[{"name":"a","kind":"docs","ext":"a/b"}]"#).starts_with("collection a: ext"));
    assert!(bad(s, r#"[{"name":"a","kind":"docs","ext":""}]"#).starts_with("collection a: ext"));
    assert_eq!(
        bad(s, r#"[{"name":"a","kind":"docs","version":0}]"#),
        "collection a: version must be an integer of 1 or more"
    );
    assert_eq!(
        bad(s, r#"[{"name":"a","kind":"docs","version":"2"}]"#),
        "collection a: version must be an integer of 1 or more"
    );
    assert_eq!(
        bad(s, r#"[{"name":"a","kind":"docs","access":"admin"}]"#),
        "collection a: unknown access admin"
    );
    assert_eq!(
        bad(s, r#"[{"name":"a","kind":"native","fields":{"n":"int"}}]"#),
        "collection a: field n has unknown type int"
    );
    assert_eq!(
        bad(s, r#"[{"name":"a","kind":"docs","fields":{"n":5}}]"#),
        "collection a: field n must name a type"
    );
    assert_eq!(
        bad(s, r#"[{"name":"a","kind":"docs","fields":[]}]"#),
        "collection a: fields must be an object"
    );
    assert_eq!(
        bad(
            s,
            r#"[{"name":"a","kind":"docs","version":2,"migrations":[{"to":3}]}]"#
        ),
        "collection a: migration to 3 is outside 2..=2 (the collection version)"
    );
    assert_eq!(
        bad(
            s,
            r#"[{"name":"a","kind":"docs","version":2,"migrations":[{"to":1}]}]"#
        ),
        "collection a: migration to 1 is outside 2..=2 (the collection version)"
    );
    assert_eq!(
        bad(
            s,
            r#"[{"name":"a","kind":"docs","version":2,"migrations":[{"rename":{}}]}]"#
        ),
        "collection a: a migration needs an integer \"to\""
    );
    assert_eq!(
        bad(
            s,
            r#"[{"name":"a","kind":"docs","version":2,"migrations":[{"to":2,"copy":{}}]}]"#
        ),
        "collection a: unknown migration key copy"
    );
    assert_eq!(
        bad(
            s,
            r#"[{"name":"a","kind":"docs","version":2,"migrations":[{"to":2,"rename":{"a":1}}]}]"#
        ),
        "collection a: migration rename of a must name a key"
    );
    assert_eq!(
        bad(
            s,
            r#"[{"name":"a","kind":"docs","version":2,"migrations":[{"to":2,"drop":"a"}]}]"#
        ),
        "collection a: migration drop must be an array of strings"
    );
    assert_eq!(
        err(
            s,
            r#"{"op":"open","roots":{"support":"relative/path"},"schema":{"collections":[]}}"#
        ),
        "root support must be an absolute path, got \"relative/path\""
    );
    assert_eq!(
        err(
            s,
            r#"{"op":"open","roots":{"support":5},"schema":{"collections":[]}}"#
        ),
        "root support must be a string"
    );
    assert_eq!(
        err(s, r#"{"op":"open","schema":{"collections":[]}}"#),
        "missing roots"
    );
    assert_eq!(err(s, r#"{"op":"open","roots":{}}"#), "missing schema");
    assert_eq!(
        err(s, r#"{"op":"open","roots":[],"schema":{"collections":[]}}"#),
        "roots must be an object"
    );
    // Still the store from before, revision and all.
    assert_eq!(
        ok(s, r#"{"op":"revs"}"#).get("revs").unwrap().get("notes"),
        Some(&Value::Int(1))
    );
    // A native collection needs no root at all.
    assert!(Store::open(
        &j("{}"),
        &j(r#"{"collections":[{"name":"s","kind":"native","root":"x"}]}"#)
    )
    .is_ok());
}

// ---------------------------------------------------------------- the process-wide entry point

static CALL_LOCK: Mutex<()> = Mutex::new(());

#[test]
fn call_before_and_after_open() {
    let _guard = CALL_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    crate::reset_for_tests();
    let tmp = Tmp::new();
    let not_open = r#"{"ok":false,"error":"not open"}"#;
    for request in [
        r#"{"op":"get","c":"notes","id":"a"}"#,
        r#"{"op":"revs"}"#,
        r#"{"op":"touch","c":"settings"}"#,
        r#"{"op":"nonsense"}"#,
        "{}",
        "[]",
    ] {
        assert_eq!(call(request), not_open, "{request}");
    }
    assert!(call("{not json").starts_with(r#"{"ok":false,"error":"bad request: "#));
    assert!(call("").starts_with(r#"{"ok":false,"error":"bad request: "#));
    // eval works without a store.
    assert_eq!(
        call(
            r#"{"op":"eval","rows":[{"id":"b","n":2},{"id":"a","n":1}],"q":{"where":{"n":{"gte":1}},"select":["n"]}}"#
        ),
        r#"{"ok":true,"rows":[{"id":"a","n":1},{"id":"b","n":2}]}"#
    );
    assert_eq!(
        call(r#"{"op":"eval","rows":5}"#),
        r#"{"ok":false,"error":"rows must be an array"}"#
    );
    // A failed first open leaves it closed.
    assert_eq!(
        call(r#"{"op":"open","roots":{},"schema":{}}"#),
        r#"{"ok":false,"error":"schema.collections must be an array"}"#
    );
    assert_eq!(call(r#"{"op":"revs"}"#), not_open);

    let mut open = j(r#"{"op":"open"}"#);
    open.as_object_mut().unwrap().insert("roots", tmp.roots());
    open.as_object_mut().unwrap().insert("schema", j(SCHEMA));
    assert!(call(&open.to_json()).starts_with(
        r#"{"ok":true,"collections":{"notes":{"version":2,"kind":"docs","access":"write"},"#
    ));
    assert_eq!(
        call(r#"{"op":"put","c":"notes","id":"a","doc":{"title":"t","done":true}}"#),
        r#"{"ok":true,"rev":1}"#
    );
    assert_eq!(
        call(r#"{"op":"get","c":"notes","id":"a"}"#),
        r#"{"ok":true,"doc":{"title":"t","done":true,"id":"a","_v":2}}"#
    );
    assert_eq!(
        call(r#"{"op":"eval","rows":[{"id":"x"}],"q":{"id":"x"}}"#),
        r#"{"ok":true,"doc":{"id":"x"}}"#
    );
    assert_eq!(
        call(r#"{"op":"nonsense"}"#),
        r#"{"ok":false,"error":"unknown op nonsense"}"#
    );
    assert_eq!(
        call("[]"),
        r#"{"ok":false,"error":"the request must be a JSON object"}"#
    );

    // A failed re-open keeps the store; a good one replaces it and restarts revisions.
    assert_eq!(
        call(r#"{"op":"open","roots":{},"schema":{}}"#),
        r#"{"ok":false,"error":"schema.collections must be an array"}"#
    );
    assert_eq!(
        call(r#"{"op":"revs"}"#),
        r#"{"ok":true,"revs":{"notes":1,"trails":0,"breadcrumbs":0,"settings":0}}"#
    );
    assert!(call(&open.to_json()).starts_with(r#"{"ok":true,"#));
    assert_eq!(
        call(r#"{"op":"revs"}"#),
        r#"{"ok":true,"revs":{"notes":0,"trails":0,"breadcrumbs":0,"settings":0}}"#
    );
    assert_eq!(
        call(r#"{"op":"ids","c":"notes"}"#),
        r#"{"ok":true,"ids":["a"]}"#
    );
    crate::reset_for_tests();
}

#[test]
fn call_is_safe_from_several_threads() {
    let _guard = CALL_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    crate::reset_for_tests();
    let tmp = Tmp::new();
    let mut open = j(r#"{"op":"open"}"#);
    open.as_object_mut().unwrap().insert("roots", tmp.roots());
    open.as_object_mut().unwrap().insert("schema", j(SCHEMA));
    assert!(call(&open.to_json()).starts_with(r#"{"ok":true,"#));
    let workers: Vec<_> = (0..4)
        .map(|worker| {
            std::thread::spawn(move || {
                for i in 0..25 {
                    let request = format!(
                        r#"{{"op":"put","c":"trails","id":"w{worker}-{i}","doc":{{"i":{i}}}}}"#
                    );
                    assert!(call(&request).starts_with(r#"{"ok":true,"#));
                }
            })
        })
        .collect();
    for worker in workers {
        worker.join().unwrap();
    }
    assert_eq!(
        j(&call(r#"{"op":"revs"}"#))
            .get("revs")
            .unwrap()
            .get("trails"),
        Some(&Value::Int(100))
    );
    assert_eq!(
        j(&call(r#"{"op":"ids","c":"trails"}"#))
            .get("ids")
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        100
    );
    assert_eq!(tmp.names("support/trails").len(), 100);
    crate::reset_for_tests();
}

#[test]
fn apply_writes_a_batch_as_one_change_or_nothing() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    ok(&mut store, r#"{"op":"put","c":"notes","id":"old","doc":{"title":"Old","done":false}}"#);
    let rev = ok(&mut store, r#"{"op":"revs"}"#).get("revs").unwrap().get("notes").and_then(Value::as_i64).unwrap();

    // One bad record: nothing is written, nothing deleted, no revision.
    let message = err(&mut store, r#"{"op":"apply","c":"notes",
        "put":[{"id":"a","title":"A","done":true},{"id":"b","done":"no"}],"delete":["old"]}"#);
    assert!(message.starts_with("b: "), "{message}");
    assert!(ok(&mut store, r#"{"op":"get","c":"notes","id":"a"}"#).get("doc") == Some(&Value::Null));
    assert!(ok(&mut store, r#"{"op":"get","c":"notes","id":"old"}"#).get("doc") != Some(&Value::Null));

    let done = ok(&mut store, r#"{"op":"apply","c":"notes",
        "put":[{"id":"a","title":"A","done":true},{"id":"b","title":"B","done":false}],"delete":["old","never"]}"#);
    assert_eq!(done.get("rev").and_then(Value::as_i64), Some(rev + 1));
    assert_eq!(done.get("put").and_then(Value::as_i64), Some(2));
    assert_eq!(done.get("deleted").and_then(Value::as_i64), Some(1));
    assert_eq!(row_ids(&ok(&mut store, r#"{"op":"query","c":"notes","q":{}}"#)), vec!["a", "b"]);
}

#[test]
fn managed_query_cache_tracks_mutations_and_touch() {
    let tmp = Tmp::new();
    let mut store = open_with(&tmp, r#"{"collections":[{"name":"trails","kind":"docs","root":"support","cacheQueries":true}]}"#);
    let q = j(r#"{"op":"query","c":"trails","q":{"select":["name"]}}"#);
    let empty = store.query_json(&q);
    ok(&mut store, r#"{"op":"put","c":"trails","id":"a","doc":{"name":"first"}}"#);
    assert!(store.query_json(&q).contains("first"));
    ok(&mut store, r#"{"op":"patch","c":"trails","id":"a","doc":{"name":"second"}}"#);
    assert!(store.query_json(&q).contains("second"));
    ok(&mut store, r#"{"op":"apply","c":"trails","delete":["a"],"put":[{"id":"b","name":"third"}]}"#);
    let third = store.query_json(&q);
    assert!(third.contains("third") && !third.contains("second"));
    tmp.write("support/trails/external.json", r#"{"name":"outside"}"#);
    assert_eq!(store.query_json(&q), third);
    ok(&mut store, r#"{"op":"touch","c":"trails"}"#);
    assert!(store.query_json(&q).contains("outside"));
    ok(&mut store, r#"{"op":"delete","c":"trails","id":"b"}"#);
    ok(&mut store, r#"{"op":"delete","c":"trails","id":"external"}"#);
    assert_eq!(store.query_json(&q), empty);
}

#[test]
fn binding_reuses_projected_rows_and_preserves_errors() {
    let tmp = Tmp::new();
    let mut store = open_with(&tmp, r#"{"collections":[
        {"name":"items","kind":"docs","access":"read","cacheQueries":true},
        {"name":"hidden","kind":"docs","access":"none","cacheQueries":true}
    ]}"#);
    let query = j(r#"{"op":"binding","c":"items","q":{"select":["name"]}}"#);
    let normal = j(r#"{"op":"query","c":"items","q":{"select":["name"]}}"#);
    ok(&mut store, r#"{"op":"put","c":"items","id":"x","doc":{"name":"山","other":true}}"#);
    let rows = store.query_json(&query);
    assert_eq!(j(&rows), j(r#"[{"id":"x","name":"山"}]"#));
    assert_eq!(j(&store.query_json(&normal)).get("rows"), Some(&j(&rows)));
    assert!(store.query_json(&j(r#"{"op":"binding","c":"hidden"}"#)).contains(r#""ok":false"#));
    assert!(store.query_json(&j(r#"{"op":"binding","c":"items","q":{"bogus":true}}"#)).contains(r#""ok":false"#));
    tmp.write("support/items/bad.json", "broken");
    ok(&mut store, r#"{"op":"touch","c":"items"}"#);
    assert!(store.query_json(&query).contains("quarantined"));
    assert_eq!(store.query_json(&query), rows);
}

#[test]
fn managed_cold_index_matches_uncached_pages_and_recovers_from_bad_files() {
    let tmp = Tmp::new();
    for i in 0..160 {
        tmp.write(&format!("support/items/{i}.json"), &format!(r#"{{"n":{},"other":"drop"}}"#, i % 7));
    }
    let spec = r#"{"collections":[{"name":"items","kind":"docs","root":"support","cacheQueries":true}]}"#;
    let mut managed = open_with(&tmp, spec);
    let mut plain = open_with(&tmp, &spec.replace("true", "false"));
    let q = j(r#"{"op":"query","c":"items","q":{"order":"-n","select":["n"],"offset":3,"limit":9}}"#);
    let expected = plain.query_json(&q);
    tmp.write("support/items/broken.json", "{");
    assert!(managed.query_json(&q).contains("quarantined"));
    assert_eq!(managed.query_json(&q), expected);
    let parsed = managed.parses("items");
    let other = j(r#"{"op":"query","c":"items","q":{"select":["other"]}}"#);
    assert_eq!(managed.query_json(&other), plain.query_json(&other));
    assert_eq!(managed.parses("items"), parsed);
    tmp.write("support/items/42.json", r#"{"n":99}"#);
    ok(&mut managed, r#"{"op":"touch","c":"items"}"#);
    assert_eq!(managed.query_json(&q), plain.query_json(&q));
}
