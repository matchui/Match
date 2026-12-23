//! The store: schema, files, migrations, cache, and the operations.

use crate::ids::{check_id, decode_name, encode_id};
use crate::json::{self, Map, Value};
use crate::outbox::{self, Context, Due, Endpoint, Rule};
use crate::query::{self, Query};
use std::collections::HashMap;
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};
use std::time::{Duration, SystemTime};

/// A cached record is trusted only once its file has been unchanged for this long when it
/// was read: a rewrite of the same length inside one file-system timestamp tick would
/// otherwise go unseen.
const SETTLE: Duration = Duration::from_secs(2);

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    Docs,
    Log,
    Native,
}

impl Kind {
    fn name(self) -> &'static str {
        match self {
            Kind::Docs => "docs",
            Kind::Log => "log",
            Kind::Native => "native",
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum FieldType {
    String,
    Number,
    Bool,
    Array,
    Object,
    Any,
}

struct Field {
    name: String,
    kind: FieldType,
    optional: bool,
}

struct Migration {
    to: i64,
    rename: Vec<(String, String)>,
    set: Vec<(String, Value)>,
    drop: Vec<String>,
}

type Stamp = (Option<SystemTime>, u64);

struct Cached {
    stamp: Stamp,
    read_at: SystemTime,
    doc: Value,
}

struct Collection {
    name: String,
    kind: Kind,
    /// Empty for a native collection.
    dir: PathBuf,
    ext: String,
    version: i64,
    access: String,
    fields: Vec<Field>,
    migrations: Vec<Migration>,
    /// Where its records are sent, for a collection that says so.
    send: Option<Rule>,
    rev: u64,
    cache: HashMap<String, Cached>,
    indexed: bool,
    // Opt in only when every writer goes through this store or calls touch.
    answers: Option<Vec<(String, String)>>,
    /// How many record files were read and parsed (the cache's effect, for tests).
    parses: u64,
}

enum Loaded {
    Missing,
    Doc(Value),
    Quarantined,
}

/// An error response: the message, plus the ids quarantined on the way.
struct Fail {
    message: String,
    quarantined: Vec<String>,
}

impl From<String> for Fail {
    fn from(message: String) -> Fail {
        Fail {
            message,
            quarantined: Vec::new(),
        }
    }
}

type Reply = Result<Map, Fail>;

/// One open store: the collections of a schema, rooted in the app's directories.
pub struct Store {
    collections: Vec<Collection>,
    roots: Map,
    /// Where records may be sent, from the app's schema.
    endpoints: Vec<Endpoint>,
    /// The collections bundles declared: `{name: {stamp, spec}}`, as stored in `declared.json`.
    declared: Map,
    /// Stored declarations this app cannot open, with why; reported by `open`.
    skipped: Map,
    context: Context,
    /// Requests handed out and not reported yet: collection, id, generation, when it counts as lost.
    flying: Vec<(String, String, i64, i64)>,
}

/// Under the support root: what bundles declared, and one directory per collection of theirs.
const BUNDLE_DIR: &str = "bundle-data";
/// Requests handed out by one `due`.
const SENDS: usize = 8;

fn io_error(what: &str, path: &Path, error: io::Error) -> String {
    format!("cannot {what} {}: {error}", path.display())
}

/// `{"ok":false,"error":message}`.
pub fn error_response(message: &str) -> Value {
    let mut map = Map::new();
    map.insert("ok", false);
    map.insert("error", message);
    Value::Object(map)
}

fn respond(reply: Reply) -> Value {
    let mut map = Map::new();
    match reply {
        Ok(body) => {
            map.insert("ok", true);
            for (key, value) in body.into_entries() {
                map.insert(key, value);
            }
        }
        Err(fail) => {
            map.insert("ok", false);
            map.insert("error", fail.message);
            if !fail.quarantined.is_empty() {
                map.insert("quarantined", id_list(fail.quarantined));
            }
        }
    }
    Value::Object(map)
}

fn id_list(ids: Vec<String>) -> Value {
    Value::Array(ids.into_iter().map(Value::Str).collect())
}

fn body(key: &str, value: impl Into<Value>) -> Map {
    let mut map = Map::new();
    map.insert(key, value);
    map
}

fn text<'a>(req: &'a Value, key: &str) -> Result<&'a str, String> {
    match req.get(key) {
        Some(Value::Str(s)) => Ok(s),
        Some(_) => Err(format!("{key} must be a string")),
        None => Err(format!("missing {key}")),
    }
}

fn record_id(req: &Value) -> Result<&str, String> {
    let id = text(req, "id")?;
    check_id(id)?;
    Ok(id)
}

fn count(req: &Value, key: &str) -> Result<Option<usize>, String> {
    match req.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => match v.as_i64() {
            Some(n) if n >= 0 => Ok(Some(usize::try_from(n).unwrap_or(usize::MAX))),
            _ => Err(format!("{key} must be a non-negative integer")),
        },
    }
}

/// The host's wall clock, in ms.
fn clock(req: &Value) -> Result<i64, String> {
    req.get("now").and_then(Value::as_i64).ok_or_else(|| "now must be a time in ms".to_string())
}

/// Who is signed in; null or absent for nobody.
fn account(req: &Value) -> Result<Option<String>, String> {
    match req.get("account") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Str(account)) if !account.is_empty() => Ok(Some(account.clone())),
        Some(_) => Err("account must be a non-empty string or null".to_string()),
    }
}

// ---------------------------------------------------------------- schema

fn parse_fields(owner: &str, value: Option<&Value>) -> Result<Vec<Field>, String> {
    let map = match value {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(Value::Object(map)) => map,
        Some(_) => return Err(format!("collection {owner}: fields must be an object")),
    };
    let mut fields = Vec::new();
    for (name, spec) in map.iter() {
        let spec = spec
            .as_str()
            .ok_or_else(|| format!("collection {owner}: field {name} must name a type"))?;
        let (base, optional) = match spec.strip_suffix('?') {
            Some(base) => (base, true),
            None => (spec, false),
        };
        let kind = match base {
            "string" => FieldType::String,
            "number" => FieldType::Number,
            "bool" => FieldType::Bool,
            "array" => FieldType::Array,
            "object" => FieldType::Object,
            "any" => FieldType::Any,
            _ => {
                return Err(format!(
                    "collection {owner}: field {name} has unknown type {spec}"
                ))
            }
        };
        fields.push(Field {
            name: name.to_string(),
            kind,
            optional,
        });
    }
    Ok(fields)
}

fn parse_migrations(
    owner: &str,
    version: i64,
    value: Option<&Value>,
) -> Result<Vec<Migration>, String> {
    let list = match value {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(Value::Array(list)) => list,
        Some(_) => return Err(format!("collection {owner}: migrations must be an array")),
    };
    let mut migrations = Vec::new();
    for item in list {
        let map = item
            .as_object()
            .ok_or_else(|| format!("collection {owner}: a migration must be an object"))?;
        for key in map.keys() {
            if !matches!(key, "to" | "rename" | "set" | "drop") {
                return Err(format!("collection {owner}: unknown migration key {key}"));
            }
        }
        let to = match map.get("to").and_then(Value::as_i64) {
            Some(to) if to >= 2 && to <= version => to,
            Some(to) => {
                return Err(format!("collection {owner}: migration to {to} is outside 2..={version} (the collection version)"))
            }
            None => return Err(format!("collection {owner}: a migration needs an integer \"to\"")),
        };
        let mut migration = Migration {
            to,
            rename: Vec::new(),
            set: Vec::new(),
            drop: Vec::new(),
        };
        match map.get("rename") {
            None | Some(Value::Null) => {}
            Some(Value::Object(pairs)) => {
                for (old, new) in pairs.iter() {
                    let new = new.as_str().ok_or_else(|| {
                        format!("collection {owner}: migration rename of {old} must name a key")
                    })?;
                    migration.rename.push((old.to_string(), new.to_string()));
                }
            }
            Some(_) => {
                return Err(format!(
                    "collection {owner}: migration rename must be an object"
                ))
            }
        }
        match map.get("set") {
            None | Some(Value::Null) => {}
            Some(Value::Object(pairs)) => {
                migration.set = pairs
                    .iter()
                    .map(|(k, v)| (k.to_string(), v.clone()))
                    .collect();
            }
            Some(_) => {
                return Err(format!(
                    "collection {owner}: migration set must be an object"
                ))
            }
        }
        match map.get("drop") {
            None | Some(Value::Null) => {}
            Some(Value::Array(keys)) => {
                for key in keys {
                    let key = key.as_str().ok_or_else(|| {
                        format!("collection {owner}: migration drop must be an array of strings")
                    })?;
                    migration.drop.push(key.to_string());
                }
            }
            Some(_) => {
                return Err(format!(
                    "collection {owner}: migration drop must be an array of strings"
                ))
            }
        }
        migrations.push(migration);
    }
    migrations.sort_by_key(|m| m.to);
    Ok(migrations)
}

fn check_relative_dir(owner: &str, dir: &str) -> Result<(), String> {
    let path = Path::new(dir);
    let safe = !dir.is_empty()
        && !dir.starts_with(['/', '\\'])
        && !dir.split(['/', '\\']).any(|segment| segment == "..")
        && path.components().all(|c| matches!(c, Component::Normal(_)));
    if safe {
        Ok(())
    } else {
        Err(format!(
            "collection {owner}: dir {dir:?} must be a relative path without '..'"
        ))
    }
}

fn parse_collection(spec: &Value, roots: &Map, endpoints: &[Endpoint]) -> Result<Collection, String> {
    let map = spec.as_object().ok_or("a collection must be an object")?;
    let name = match map.get("name") {
        Some(Value::Str(name)) if !name.is_empty() => name.clone(),
        _ => return Err("a collection needs a non-empty string name".to_string()),
    };
    let optional_text = |key: &str| -> Result<Option<&str>, String> {
        match map.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Str(s)) => Ok(Some(s.as_str())),
            Some(_) => Err(format!("collection {name}: {key} must be a string")),
        }
    };
    let kind = match optional_text("kind")? {
        Some("docs") => Kind::Docs,
        Some("log") => Kind::Log,
        Some("native") => Kind::Native,
        Some(other) => return Err(format!("collection {name}: unknown kind {other}")),
        None => return Err(format!("collection {name}: missing kind")),
    };
    let version = match map.get("version") {
        None | Some(Value::Null) => 1,
        Some(v) => match v.as_i64() {
            Some(n) if n >= 1 => n,
            _ => {
                return Err(format!(
                    "collection {name}: version must be an integer of 1 or more"
                ))
            }
        },
    };
    let access = match optional_text("access")? {
        None => "read",
        Some(access @ ("none" | "read" | "write")) => access,
        Some(other) => return Err(format!("collection {name}: unknown access {other}")),
    }
    .to_string();
    let fields = parse_fields(&name, map.get("fields"))?;
    let migrations = parse_migrations(&name, version, map.get("migrations"))?;

    let send = Rule::parse(&name, map.get("send"), endpoints)?;
    if send.is_some() && kind != Kind::Docs {
        return Err(format!("collection {name}: only a docs collection can be sent"));
    }

    let (dir, ext) = if kind == Kind::Native {
        (PathBuf::new(), String::new())
    } else {
        let root_name = optional_text("root")?.unwrap_or("support");
        let root = match roots.get(root_name) {
            Some(Value::Str(root)) => root,
            _ => return Err(format!("collection {name}: unknown root {root_name}")),
        };
        let dir = optional_text("dir")?.unwrap_or(&name);
        check_relative_dir(&name, dir)?;
        let ext = optional_text("ext")?.unwrap_or(if kind == Kind::Log { "jsonl" } else { "json" });
        let ext_ok = !ext.is_empty()
            && !ext.starts_with('.')
            && ext
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'));
        if !ext_ok {
            return Err(format!(
                "collection {name}: ext {ext:?} must be letters, digits, '.', '_' or '-'"
            ));
        }
        (Path::new(root).join(dir), ext.to_string())
    };
    Ok(Collection {
        name,
        kind,
        dir,
        ext,
        version,
        access,
        fields,
        migrations,
        send,
        rev: 0,
        cache: HashMap::new(),
        indexed: false,
        answers: (kind == Kind::Docs && map.get("cacheQueries").and_then(Value::as_bool) == Some(true))
            .then(Vec::new),
        parses: 0,
    })
}

/// A bundle's collection as a schema entry: its records are the bundle's own, in a place the
/// bundle does not choose.
fn bundle_spec(bundle: &str, spec: &Value) -> Result<(String, Value), String> {
    let map = spec.as_object().ok_or("a collection must be an object")?;
    if let Some(key) = map.keys().find(|k| !matches!(*k, "name" | "version" | "fields" | "migrations" | "send")) {
        return Err(format!("a bundle's collection cannot set {key}"));
    }
    let name = map.get("name").and_then(Value::as_str).ok_or("a collection needs a string name")?;
    let own = name.strip_prefix(bundle).and_then(|rest| rest.strip_prefix('.')).is_some_and(|rest| {
        !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
    });
    if !own {
        return Err(format!("collection {name}: a bundle's collection is named {bundle}.<a-z0-9_>"));
    }
    let mut full = map.clone();
    full.insert("kind", "docs");
    full.insert("access", "write");
    full.insert("root", "support");
    full.insert("dir", format!("{BUNDLE_DIR}/{name}"));
    Ok((name.to_string(), Value::Object(full)))
}

// ---------------------------------------------------------------- files

/// Writes `bytes` to `target` through a temporary file in the same directory and a rename.
fn atomic_write(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("invalid file name")?;
    let mut attempt = 0;
    let (tmp, mut file) = loop {
        let counter = TMP_COUNTER.fetch_add(1, AtomicOrdering::Relaxed);
        let tmp =
            target.with_file_name(format!("{file_name}.tmp-{}-{counter}", std::process::id()));
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
        {
            Ok(file) => break (tmp, file),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && attempt < 100 => attempt += 1,
            Err(e) => return Err(io_error("create", &tmp, e)),
        }
    };
    let written = file
        .write_all(bytes)
        .and_then(|_| file.flush())
        .and_then(|_| file.sync_all());
    drop(file);
    let done = match written {
        Ok(()) => fs::rename(&tmp, target).map_err(|e| io_error("replace", target, e)),
        Err(e) => Err(io_error("write", &tmp, e)),
    };
    if done.is_err() {
        // The write already failed and that failure is what gets reported.
        let _ = fs::remove_file(&tmp);
    }
    done
}

fn settled(stamp: &Stamp, read_at: SystemTime) -> bool {
    match stamp.0 {
        Some(modified) => read_at
            .duration_since(modified)
            .is_ok_and(|age| age >= SETTLE),
        None => false,
    }
}

impl Collection {
    fn require(&self, op: &str, kind: Kind) -> Result<(), String> {
        if self.kind == kind {
            Ok(())
        } else {
            Err(format!(
                "{op} is not supported on a {} collection",
                self.kind.name()
            ))
        }
    }

    fn file_path(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{}.{}", encode_id(id), self.ext))
    }

    fn bump(&mut self) -> u64 {
        if let Some(answers) = &mut self.answers {
            answers.clear();
        }
        self.rev += 1;
        self.rev
    }

    /// The ids of the record files in the directory, sorted.
    fn list_ids(&self) -> Result<Vec<String>, String> {
        let entries = match fs::read_dir(&self.dir) {
            Ok(entries) => entries,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(io_error("list", &self.dir, e)),
        };
        let suffix = format!(".{}", self.ext);
        let mut ids = Vec::new();
        for entry in entries {
            let entry = entry.map_err(|e| io_error("list", &self.dir, e))?;
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            if name.starts_with('.') {
                continue;
            }
            let Some(id) = name.strip_suffix(&suffix).and_then(decode_name) else {
                continue;
            };
            if entry.file_type().is_ok_and(|t| t.is_dir()) {
                continue;
            }
            ids.push(id);
        }
        ids.sort();
        Ok(ids)
    }

    /// Moves an unparsable file to `.quarantine/`, never over an earlier one.
    fn quarantine(&self, path: &Path) -> Result<(), String> {
        let dir = self.dir.join(".quarantine");
        fs::create_dir_all(&dir).map_err(|e| io_error("create", &dir, e))?;
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or("invalid file name")?;
        let mut dest = dir.join(name);
        let mut n = 1;
        while fs::symlink_metadata(&dest).is_ok() {
            if n > 100_000 {
                return Err(format!(
                    "cannot quarantine {}: too many earlier copies",
                    path.display()
                ));
            }
            dest = dir.join(format!("{name}.{n}"));
            n += 1;
        }
        fs::rename(path, &dest).map_err(|e| io_error("quarantine", path, e))
    }

    /// Bytes of a record file -> the record as callers see it (migrated, with its id).
    fn decode(&self, id: &str, bytes: &[u8]) -> Result<Value, String> {
        let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
        let text = std::str::from_utf8(bytes).map_err(|e| format!("not UTF-8: {e}"))?;
        let mut doc = json::parse(text)?;
        let map = doc.as_object_mut().ok_or("not a JSON object")?;
        let stored = match map.get("_v") {
            None => 1,
            Some(v) => match v.as_i64() {
                Some(n) if n >= 1 => n,
                _ => return Err("_v is not a positive integer".to_string()),
            },
        };
        if stored < self.version {
            for migration in self.migrations.iter().filter(|m| m.to > stored) {
                for (old, new) in &migration.rename {
                    if map.contains_key(old) && !map.contains_key(new) {
                        if let Some(value) = map.remove(old) {
                            map.insert(new.as_str(), value);
                        }
                    }
                }
                for (key, value) in &migration.set {
                    if !map.contains_key(key) {
                        map.insert(key.as_str(), value.clone());
                    }
                }
                for key in &migration.drop {
                    map.remove(key);
                }
            }
            map.insert("_v", self.version);
        }
        map.insert("id", id);
        Ok(doc)
    }

    /// Reads one record, through the cache when the file's (mtime, length) still match.
    fn load(&mut self, id: &str) -> Result<Loaded, String> {
        // Single-writer collections evict changed records in write/delete/apply.
        if self.answers.is_some() {
            if let Some(cached) = self.cache.get(id) {
                return Ok(Loaded::Doc(cached.doc.clone()));
            }
        }
        let path = self.file_path(id);
        let mut attempt = 0;
        loop {
            let meta = match fs::metadata(&path) {
                Ok(meta) if meta.is_file() => meta,
                Ok(_) => {
                    self.cache.remove(id);
                    return Ok(Loaded::Missing);
                }
                Err(e) if e.kind() == io::ErrorKind::NotFound => {
                    self.cache.remove(id);
                    return Ok(Loaded::Missing);
                }
                Err(e) => return Err(io_error("read", &path, e)),
            };
            // The stamp is taken before the read: a write in between only makes the cached
            // copy look stale next time, never fresh.
            let stamp: Stamp = (meta.modified().ok(), meta.len());
            if let Some(cached) = self.cache.get(id) {
                if cached.stamp == stamp && settled(&stamp, cached.read_at) {
                    return Ok(Loaded::Doc(cached.doc.clone()));
                }
            }
            let read_at = SystemTime::now();
            let bytes = match fs::read(&path) {
                Ok(bytes) => bytes,
                Err(e) if e.kind() == io::ErrorKind::NotFound => {
                    self.cache.remove(id);
                    return Ok(Loaded::Missing);
                }
                Err(e) => return Err(io_error("read", &path, e)),
            };
            self.parses += 1;
            match self.decode(id, &bytes) {
                Ok(doc) => {
                    self.cache.insert(
                        id.to_string(),
                        Cached {
                            stamp,
                            read_at,
                            doc: doc.clone(),
                        },
                    );
                    return Ok(Loaded::Doc(doc));
                }
                Err(_) => {
                    self.cache.remove(id);
                    // Another writer may have been half-way through: if the file changed
                    // while it was read, read it again before judging it.
                    let now = fs::metadata(&path)
                        .ok()
                        .map(|m| (m.modified().ok(), m.len()));
                    if now != Some(stamp) && attempt < 3 {
                        attempt += 1;
                        continue;
                    }
                    self.quarantine(&path)?;
                    return Ok(Loaded::Quarantined);
                }
            }
        }
    }

    fn validate(&self, doc: &Map) -> Result<(), String> {
        for field in &self.fields {
            let value = match doc.get(&field.name) {
                None | Some(Value::Null) if field.optional => continue,
                None | Some(Value::Null) => {
                    return Err(format!("missing required field {}", field.name))
                }
                Some(value) => value,
            };
            let (ok, wanted) = match field.kind {
                FieldType::String => (value.as_str().is_some(), "string"),
                FieldType::Number => (value.is_number(), "number"),
                FieldType::Bool => (value.as_bool().is_some(), "bool"),
                FieldType::Array => (value.as_array().is_some(), "array"),
                FieldType::Object => (value.as_object().is_some(), "object"),
                FieldType::Any => (true, "any"),
            };
            if !ok {
                return Err(format!(
                    "field {} must be a {wanted}, got {}",
                    field.name,
                    value.type_name()
                ));
            }
        }
        Ok(())
    }

    /// Stamps `id` and `_v` (a higher `_v`, from a newer app, is kept) and validates.
    fn stamped(&self, id: &str, mut doc: Map) -> Result<Map, String> {
        doc.insert("id", id);
        let newer = doc
            .get("_v")
            .and_then(Value::as_i64)
            .is_some_and(|v| v > self.version);
        if !newer {
            doc.insert("_v", self.version);
        }
        self.validate(&doc)?;
        Ok(doc)
    }

    fn write(&mut self, id: &str, doc: Map) -> Result<(), String> {
        fs::create_dir_all(&self.dir).map_err(|e| io_error("create", &self.dir, e))?;
        let path = self.file_path(id);
        let doc = Value::Object(doc);
        atomic_write(&path, doc.to_json().as_bytes())?;
        self.cache.remove(id);
        if self.answers.is_some() {
            self.cache.insert(id.to_owned(), Cached {
                stamp: (None, 0),
                read_at: SystemTime::now(),
                doc,
            });
        }
        Ok(())
    }

    /// A record someone changed, with its sending state; the caller's own `_send` never counts.
    fn queued(&mut self, id: &str, mut doc: Map, ctx: &Context) -> Result<Map, String> {
        if self.send.is_none() {
            return Ok(doc);
        }
        let old = match self.load(id)? {
            Loaded::Doc(old) => old.get(outbox::STATE).and_then(Value::as_object).cloned(),
            Loaded::Missing | Loaded::Quarantined => None,
        };
        if let Some(rule) = &self.send {
            outbox::changed(rule, &mut doc, old, ctx);
        }
        Ok(doc)
    }

    /// Stamps, validates, writes.
    fn save(&mut self, id: &str, doc: Map) -> Result<u64, String> {
        let doc = self.stamped(id, doc)?;
        self.write(id, doc)?;
        Ok(self.bump())
    }

    /// Many puts and deletes as one change: every record is checked before any file is
    /// written, so an invalid one writes nothing, and the revision goes up once (one redraw for a
    /// whole sync, not one per record). A put replaces the record, like `put`.
    fn apply(&mut self, puts: &[Value], deletes: &[Value], ctx: &Context) -> Reply {
        let mut checked = Vec::with_capacity(puts.len());
        for doc in puts {
            let doc = doc.as_object().ok_or_else(|| "every put must be an object".to_string())?;
            let id = doc
                .get("id")
                .and_then(Value::as_str)
                .ok_or_else(|| "every put needs a string id".to_string())?
                .to_string();
            check_id(&id)?;
            let doc = self.queued(&id, doc.clone(), ctx)?;
            let stamped = self.stamped(&id, doc).map_err(|e| format!("{id}: {e}"))?;
            checked.push((id, stamped));
        }
        let mut gone = Vec::with_capacity(deletes.len());
        for id in deletes {
            let id = id.as_str().ok_or_else(|| "every delete must be an id".to_string())?;
            check_id(id)?;
            gone.push(id.to_string());
        }
        // A disk error part way leaves what was written before it; the revision still goes up
        // then, so screens show those records.
        let (mut written, mut deleted) = (0u64, 0u64);
        let mut failed = None;
        for (id, doc) in checked {
            match self.write(&id, doc) {
                Ok(()) => written += 1,
                Err(e) => {
                    failed = Some(e);
                    break;
                }
            }
        }
        if failed.is_none() {
            for id in gone {
                let path = self.file_path(&id);
                match fs::remove_file(&path) {
                    Ok(()) => deleted += 1,
                    Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                    Err(e) => {
                        failed = Some(io_error("delete", &path, e));
                        break;
                    }
                }
                self.cache.remove(&id);
            }
        }
        if let Some(e) = failed {
            if written + deleted > 0 {
                self.bump();
            }
            return Err(e.into());
        }
        let mut out = body("rev", self.bump());
        out.insert("put", written);
        out.insert("deleted", deleted);
        Ok(out)
    }

    fn get(&mut self, id: &str, query: Option<&Query>) -> Reply {
        let mut out = Map::new();
        match self.load(id)? {
            Loaded::Missing => out.insert("doc", Value::Null),
            Loaded::Doc(doc) => {
                out.insert("doc", query.map_or(doc.clone(), |q| q.project(doc.clone())))
            }
            Loaded::Quarantined => {
                out.insert("doc", Value::Null);
                out.insert("quarantined", id_list(vec![id.to_string()]))
            }
        };
        Ok(out)
    }

    // Only store-managed collections can keep a complete index until touch.
    // Cold reads use at most three workers. Retry exceptional files through
    // load so quarantine, missing files and IO errors keep their usual semantics.
    fn index_docs(&mut self) -> Result<Vec<String>, String> {
        let ids = self.list_ids()?;
        let mut bad = Vec::new();
        let missing: Vec<_> = ids.iter().filter(|id| !self.cache.contains_key(*id)).collect();
        let workers = if missing.len() >= 128 { 3 } else { 1 };
        let read = |chunk: &[&String]| {
            chunk.iter().filter_map(|id| {
                let bytes = fs::read(self.file_path(id)).ok()?;
                let doc = self.decode(id, &bytes).ok()?;
                Some((id.to_string(), Cached { stamp: (None, 0), read_at: SystemTime::now(), doc }))
            }).collect::<Vec<_>>()
        };
        let batches = if workers == 1 {
            vec![read(&missing)]
        } else {
            std::thread::scope(|scope| {
                let tasks: Vec<_> = missing.chunks(missing.len().div_ceil(workers))
                    .filter_map(|chunk| std::thread::Builder::new()
                        .spawn_scoped(scope, || read(chunk)).ok()).collect();
                // A missing worker leaves its files for the serial pass below.
                tasks.into_iter().filter_map(|task| task.join().ok()).collect()
            })
        };
        for batch in batches {
            self.parses += batch.len() as u64;
            self.cache.extend(batch);
        }
        for id in missing {
            if !self.cache.contains_key(id) && matches!(self.load(id)?, Loaded::Quarantined) {
                bad.push(id.clone());
            }
        }
        self.indexed = true;
        Ok(bad)
    }

    fn query(&mut self, q: Option<&Value>) -> Reply {
        let query = Query::parse(q)?;
        if let Some(id) = query.id.clone() {
            check_id(&id)?;
            return self.get(&id, Some(&query));
        }
        if self.answers.is_some() {
            let bad = if self.indexed { Vec::new() } else { self.index_docs()? };
            let rows = query.cached_rows(self.cache.values().map(|v| &v.doc));
            let mut out = body("rows", rows);
            if !bad.is_empty() { out.insert("quarantined", id_list(bad)); }
            return Ok(out);
        }
        let ids = self.list_ids()?;
        let mut rows = Vec::new();
        let mut quarantined = Vec::new();
        for id in &ids {
            match self.load(id)? {
                Loaded::Missing => {}
                Loaded::Doc(doc) => rows.push(doc),
                Loaded::Quarantined => quarantined.push(id.clone()),
            }
        }
        // Forget records whose files are gone.
        if self.cache.len() > ids.len() {
            let present: std::collections::HashSet<&str> = ids.iter().map(String::as_str).collect();
            self.cache.retain(|id, _| present.contains(id.as_str()));
        }
        let mut out = body("rows", query.rows(rows));
        if !quarantined.is_empty() {
            out.insert("quarantined", id_list(quarantined));
        }
        Ok(out)
    }

    fn patch(&mut self, id: &str, changes: &Map, ctx: &Context) -> Reply {
        let mut doc =
            match self.load(id)? {
                Loaded::Missing => Map::new(),
                Loaded::Doc(Value::Object(map)) => map,
                Loaded::Doc(_) => Map::new(),
                Loaded::Quarantined => return Err(Fail {
                    message: format!(
                        "record {id} could not be parsed and was quarantined; nothing was written"
                    ),
                    quarantined: vec![id.to_string()],
                }),
            };
        for (key, value) in changes.iter() {
            if key == "id" || key == "_v" {
                continue;
            }
            if value.is_null() {
                doc.remove(key);
            } else {
                doc.insert(key, value.clone());
            }
        }
        let doc = self.queued(id, doc, ctx)?;
        Ok(body("rev", self.save(id, doc)?))
    }

    fn delete(&mut self, id: &str) -> Reply {
        let path = self.file_path(id);
        let existed = match fs::remove_file(&path) {
            Ok(()) => true,
            Err(e) if e.kind() == io::ErrorKind::NotFound => false,
            Err(e) => return Err(io_error("delete", &path, e).into()),
        };
        let mut out = body("rev", self.bump());
        self.cache.remove(id);
        out.insert("existed", existed);
        Ok(out)
    }

    fn append(&mut self, id: &str, line: &Value) -> Reply {
        fs::create_dir_all(&self.dir).map_err(|e| io_error("create", &self.dir, e))?;
        let path = self.file_path(id);
        let fail = |e| io_error("append to", &path, e);
        let mut file = fs::OpenOptions::new()
            .read(true)
            .append(true)
            .create(true)
            .open(&path)
            .map_err(fail)?;
        let mut bytes = Vec::new();
        // A torn last line (a writer that died mid-line) must not swallow this one.
        if file.metadata().map_err(fail)?.len() > 0 {
            let mut last = [0u8; 1];
            file.seek(SeekFrom::End(-1)).map_err(fail)?;
            file.read_exact(&mut last).map_err(fail)?;
            if last[0] != b'\n' {
                bytes.push(b'\n');
            }
        }
        bytes.extend_from_slice(line.to_json().as_bytes());
        bytes.push(b'\n');
        file.write_all(&bytes)
            .and_then(|_| file.flush())
            .map_err(fail)?;
        Ok(body("rev", self.bump()))
    }

    fn lines(&self, id: &str, from: usize, limit: Option<usize>) -> Reply {
        let path = self.file_path(id);
        let mut lines = Vec::new();
        let mut bad = 0u64;
        let mut index = 0usize;
        match fs::File::open(&path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(io_error("read", &path, e).into()),
            Ok(file) => {
                let mut reader = BufReader::new(file);
                let mut buf = Vec::new();
                while limit.is_none_or(|limit| lines.len() < limit) {
                    buf.clear();
                    let n = reader
                        .read_until(b'\n', &mut buf)
                        .map_err(|e| io_error("read", &path, e))?;
                    // No newline: the end of the file, or a line still being written.
                    if n == 0 || buf.last() != Some(&b'\n') {
                        break;
                    }
                    if index >= from {
                        match std::str::from_utf8(&buf)
                            .ok()
                            .and_then(|line| json::parse(line).ok())
                        {
                            Some(line) => lines.push(line),
                            None => bad += 1,
                        }
                    }
                    index += 1;
                }
            }
        }
        let mut out = body("lines", lines);
        // Stopped by the limit: the index after the last line returned. Otherwise: the number
        // of complete lines in the file.
        out.insert("next", if limit == Some(0) { from } else { index });
        out.insert("bad", bad);
        Ok(out)
    }
}

// ---------------------------------------------------------------- store

impl Store {
    /// Builds a store from the `roots` and `schema` of an `open` request. Touches no file.
    pub fn open(roots: &Value, schema: &Value) -> Result<Store, String> {
        let roots = roots.as_object().ok_or("roots must be an object")?;
        for (name, path) in roots.iter() {
            match path.as_str() {
                Some(path) if Path::new(path).is_absolute() => {}
                Some(path) => {
                    return Err(format!(
                        "root {name} must be an absolute path, got {path:?}"
                    ))
                }
                None => return Err(format!("root {name} must be a string")),
            }
        }
        let specs = match schema.get("collections") {
            Some(Value::Array(specs)) => specs,
            _ => return Err("schema.collections must be an array".to_string()),
        };
        let endpoints = outbox::parse_endpoints(schema.get("endpoints"))?;
        let mut collections: Vec<Collection> = Vec::new();
        for spec in specs {
            let collection = parse_collection(spec, roots, &endpoints)?;
            if collections.iter().any(|c| c.name == collection.name) {
                return Err(format!("duplicate collection {}", collection.name));
            }
            collections.push(collection);
        }
        let mut store = Store {
            collections,
            roots: roots.clone(),
            endpoints,
            declared: Map::new(),
            skipped: Map::new(),
            context: Context::default(),
            flying: Vec::new(),
        };
        store.reopen_declared();
        Ok(store)
    }

    fn declared_path(&self) -> Option<PathBuf> {
        let root = self.roots.get("support")?.as_str()?;
        Some(Path::new(root).join(BUNDLE_DIR).join("declared.json"))
    }

    /// The collections bundles declared in earlier runs, so what waits is sent before any screen
    /// opens, and also when the bundle that declared it is gone. Nothing here stops the store from
    /// opening: what cannot be used is kept on disk and reported.
    fn reopen_declared(&mut self) {
        let Some(path) = self.declared_path() else { return };
        let bytes = match fs::read(&path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return,
            Err(e) => {
                self.skipped.insert("*", io_error("read", &path, e));
                return;
            }
        };
        let parsed = std::str::from_utf8(&bytes).map_err(|e| e.to_string()).and_then(json::parse);
        let held = match parsed {
            Ok(Value::Object(held)) => held,
            Ok(_) | Err(_) => {
                // The next declare writes a new list; the bad one stays for whoever looks.
                let moved = fs::rename(&path, path.with_extension("bad"));
                let note = if moved.is_ok() { "set aside" } else { "could not be set aside" };
                self.skipped.insert("*", format!("{} is not readable; {note}", path.display()));
                return;
            }
        };
        for (name, entry) in held.iter() {
            let spec = entry.get("spec").cloned().unwrap_or(Value::Null);
            let taken = self.collections.iter().any(|c| c.name == name);
            match parse_collection(&spec, &self.roots, &self.endpoints) {
                Ok(c) if !taken && c.name == name => self.collections.push(c),
                Ok(_) => {
                    self.skipped.insert(name, "the app has a collection of that name");
                }
                Err(why) => {
                    self.skipped.insert(name, why);
                }
            }
        }
        self.declared = held;
    }

    /// `{"op":"declare","bundle":B,"stamp":N,"collections":[…]}`. All of them or none. The newest
    /// build's word counts: an older bundle (the copy in the app, after a pushed one) changes nothing.
    fn declare(&mut self, req: &Value) -> Reply {
        let bundle = text(req, "bundle")?;
        if bundle.is_empty() {
            return Err("bundle must be a name".to_string().into());
        }
        let stamp = count(req, "stamp")?.unwrap_or(0) as i64;
        let Some(Value::Array(specs)) = req.get("collections") else {
            return Err("collections must be an array".to_string().into());
        };
        let mut declared = self.declared.clone();
        let mut fresh = Vec::new();
        for spec in specs {
            let (name, full) = bundle_spec(bundle, spec)?;
            if fresh.iter().any(|c: &Collection| c.name == name) {
                return Err(format!("duplicate collection {name}").into());
            }
            let held = self.declared.get(&name);
            let held_stamp = held.and_then(|h| h.get("stamp")).and_then(Value::as_i64).unwrap_or(-1);
            let open = self.collections.iter().any(|c| c.name == name);
            if open && held.is_none() {
                return Err(format!("the app has a collection {name}").into());
            }
            if open && (stamp < held_stamp || held.and_then(|h| h.get("spec")) == Some(&full)) {
                continue;
            }
            let c = parse_collection(&full, &self.roots, &self.endpoints)?;
            if let Some(now) = self.collections.iter().find(|c| c.name == name) {
                if c.version < now.version {
                    return Err(format!("collection {name}: version {} is below {}", c.version, now.version).into());
                }
            }
            let mut entry = Map::new();
            entry.insert("stamp", stamp);
            entry.insert("spec", full);
            declared.insert(name, entry);
            fresh.push(c);
        }
        if !fresh.is_empty() {
            let path = self.declared_path().ok_or_else(|| "no support root".to_string())?;
            let dir = path.parent().unwrap_or(&path);
            fs::create_dir_all(dir).map_err(|e| io_error("create", dir, e))?;
            atomic_write(&path, Value::Object(declared.clone()).to_json().as_bytes())?;
            self.declared = declared;
            for mut c in fresh {
                self.skipped.remove(&c.name);
                match self.collections.iter_mut().find(|now| now.name == c.name) {
                    Some(now) => {
                        c.rev = now.rev + 1;
                        *now = c;
                    }
                    None => self.collections.push(c),
                }
            }
        }
        Ok(body("collections", self.held()))
    }

    /// `{"op":"due","now":ms,"kick":bool}`: the requests to make now, and when to ask again.
    fn due(&mut self, req: &Value) -> Reply {
        let now = clock(req)?;
        let kick = req.get("kick").and_then(Value::as_bool) == Some(true);
        self.flying.retain(|f| f.3 > now && f.3 <= now + outbox::LEASE_MS);
        let mut sends = Vec::new();
        let mut changed = Vec::new();
        let mut failed = Vec::new();
        let mut next: Option<i64> = None;
        let mut wake = |at: i64| next = Some(next.map_or(at, |n| n.min(at)));
        for c in self.collections.iter_mut().filter(|c| c.send.is_some()) {
            // One collection that cannot be read must not hold up the others.
            let rows = match c.query(None) {
                Ok(mut out) => out.remove("rows"),
                Err(e) => {
                    failed.push(Value::Str(format!("{}: {}", c.name, e.message)));
                    continue;
                }
            };
            let Some(Value::Array(rows)) = rows else { continue };
            for row in rows {
                let (Some(rule), Some(doc)) = (&c.send, row.as_object()) else { continue };
                let Some(id) = doc.get("id").and_then(Value::as_str) else { continue };
                let gen = outbox::generation(doc);
                if let Some(f) = self.flying.iter().find(|f| f.0 == c.name && f.1 == id) {
                    // A change made while the last one is on its way goes out right after it.
                    wake(f.3);
                    continue;
                }
                match outbox::due(rule, doc, &self.context, now, kick) {
                    Due::Never => {}
                    Due::At(at) => wake(at),
                    Due::Send(_) if sends.len() >= SENDS => wake(now),
                    Due::Send(mut send) => {
                        send.insert("c", c.name.as_str());
                        send.insert("id", id);
                        sends.push(Value::Object(send));
                        let lost = now + outbox::LEASE_MS;
                        self.flying.push((c.name.clone(), id.to_string(), gen, lost));
                        wake(lost);
                    }
                    Due::Stop(doc) => {
                        let id = id.to_string();
                        match c.save(&id, doc) {
                            Ok(_) => changed.push(c.name.clone()),
                            Err(e) => failed.push(Value::Str(format!("{} {id}: {e}", c.name))),
                        }
                    }
                }
            }
        }
        changed.dedup();
        let mut out = body("sends", sends);
        out.insert("next", next.map_or(Value::Null, Value::from));
        out.insert("changed", id_list(changed));
        if !failed.is_empty() {
            out.insert("failed", Value::Array(failed));
        }
        Ok(out)
    }

    /// `{"op":"sent","c":C,"id":ID,"gen":G,"now":ms,"status":S,"answer":{…}}`: how a request ended.
    fn sent(&mut self, req: &Value) -> Reply {
        let now = clock(req)?;
        let id = record_id(req)?.to_string();
        let gen = req.get("gen").and_then(Value::as_i64).ok_or_else(|| "missing gen".to_string())?;
        let status = req.get("status").and_then(Value::as_i64).ok_or_else(|| "missing status".to_string())?;
        let name = text(req, "c")?.to_string();
        let landed = |flying: &mut Vec<(String, String, i64, i64)>| flying.retain(|f| !(f.0 == name && f.1 == id && f.2 == gen));
        let c = self.collection(req)?;
        // Deleted, or set aside as unreadable, while the request was out.
        let Loaded::Doc(Value::Object(doc)) = c.load(&id)? else {
            landed(&mut self.flying);
            return Ok(body("state", Value::Null));
        };
        let rule = c.send.as_ref().ok_or_else(|| format!("{name} is not sent"))?;
        let mut next = outbox::sent(rule, &doc, gen, now, status, req.get("answer"));
        if c.validate(&next).is_err() {
            // An answer of the wrong shape is not stored; that it arrived still is.
            next = outbox::sent(rule, &doc, gen, now, status, None);
        }
        let state = next.get(outbox::STATE).and_then(|s| s.get("state")).cloned();
        // Not landed before it is written: on a full disk the record waits out its lease instead of
        // being sent over and over.
        let mut out = body("rev", c.save(&id, next)?);
        landed(&mut self.flying);
        out.insert("state", state.unwrap_or(Value::Null));
        Ok(out)
    }

    /// Builds a store from a whole `open` request.
    pub fn open_request(req: &Value) -> Result<Store, String> {
        let roots = req.get("roots").ok_or("missing roots")?;
        let schema = req.get("schema").ok_or("missing schema")?;
        Store::open(roots, schema)
    }

    /// The `open` response: every collection's version, kind and access.
    pub fn describe(&self) -> Value {
        let mut out = body("collections", self.held());
        if !self.skipped.is_empty() {
            out.insert("skipped", self.skipped.clone());
        }
        respond(Ok(out))
    }

    fn held(&self) -> Map {
        let mut collections = Map::new();
        for c in &self.collections {
            let mut info = Map::new();
            info.insert("version", c.version);
            info.insert("kind", c.kind.name());
            info.insert("access", c.access.as_str());
            if c.send.is_some() {
                info.insert("sends", true);
            }
            collections.insert(c.name.as_str(), info);
        }
        collections
    }

    /// Runs one request and returns its response. `open` replaces this store when it succeeds.
    pub fn handle(&mut self, req: &Value) -> Value {
        if req.get("op").and_then(Value::as_str) == Some("open") {
            return match Store::open_request(req) {
                Ok(store) => {
                    *self = store;
                    self.describe()
                }
                Err(message) => error_response(&message),
            };
        }
        respond(self.run(req))
    }

    /// Reuse the encoded response, including ordering and projection. Bound memory
    /// per collection and never replay a quarantine notification.
    pub(crate) fn query_json(&mut self, req: &Value) -> String {
        let q = req.get("q");
        let binding = req.get("op").and_then(Value::as_str) == Some("binding");
        let Ok(c) = self.collection(req) else { return self.handle(req).to_json() };
        if binding && c.access == "none" {
            return error_response("collection is not readable by bundles").to_json();
        }
        if c.kind != Kind::Docs || q.and_then(|v| v.get("id")).is_some() {
            return self.handle(req).to_json();
        }
        // A bundle needs the JSON array directly. Keep one copy for both
        // callers, including native queries which also need the envelope.
        let encode = |rows: &str| if binding {
            rows.to_owned()
        } else {
            format!(r#"{{"ok":true,"rows":{rows}}}"#)
        };
        let key = q.map(Value::to_json).unwrap_or_default();
        if let Some((_, rows)) = c.answers.iter().flatten().find(|(k, _)| *k == key) {
            return encode(rows);
        }
        let reply = c.query(q);
        // Errors and quarantine notices use the regular response format.
        let Some(rows) = reply.as_ref().ok().filter(|body| body.len() == 1).and_then(|body| body.get("rows")) else {
            return respond(reply).to_json();
        };
        let rows = rows.to_json();
        let answer = encode(&rows);
        if let Some(entries) = &mut c.answers {
            if key.len() <= 4096 && rows.len() <= 2 * 1024 * 1024 {
                if entries.len() == 2 { entries.remove(0); }
                entries.push((key, rows));
            }
        }
        answer
    }

    fn collection(&mut self, req: &Value) -> Result<&mut Collection, String> {
        let name = text(req, "c")?;
        self.collections
            .iter_mut()
            .find(|c| c.name == name)
            .ok_or_else(|| format!("unknown collection {name}"))
    }

    fn run(&mut self, req: &Value) -> Reply {
        if req.as_object().is_none() {
            return Err("the request must be a JSON object".to_string().into());
        }
        let op = text(req, "op")?;
        match op {
            "eval" => Ok(query::eval(req)?),
            "declare" => self.declare(req),
            "context" => {
                self.context.account = account(req)?;
                self.context.facts = match req.get("facts") {
                    None | Some(Value::Null) => Map::new(),
                    Some(Value::Object(facts)) => facts.clone(),
                    Some(_) => return Err("facts must be an object".to_string().into()),
                };
                Ok(Map::new())
            }
            "due" => self.due(req),
            "sent" => self.sent(req),
            "revs" => {
                let mut revs = Map::new();
                for c in &self.collections {
                    revs.insert(c.name.as_str(), c.rev);
                }
                Ok(body("revs", revs))
            }
            "touch" => {
                let c = self.collection(req)?;
                c.cache.clear();
                c.indexed = false;
                Ok(body("rev", c.bump()))
            }
            "get" | "put" | "patch" | "delete" | "ids" | "query" | "apply" => {
                let name = text(req, "c")?;
                // Whose record this is, said with the write itself: `due` may not have run since they signed in.
                if req.get("account").is_some() {
                    self.context.account = account(req)?;
                }
                let ctx = &self.context;
                let c = self
                    .collections
                    .iter_mut()
                    .find(|c| c.name == name)
                    .ok_or_else(|| format!("unknown collection {name}"))?;
                c.require(op, Kind::Docs)?;
                match op {
                    "apply" => {
                        let list = |key: &str| match req.get(key) {
                            None | Some(Value::Null) => Ok(Vec::new()),
                            Some(Value::Array(items)) => Ok(items.clone()),
                            Some(_) => Err(format!("{key} must be an array")),
                        };
                        c.apply(&list("put")?, &list("delete")?, ctx)
                    }
                    "ids" => Ok(body("ids", id_list(c.list_ids()?))),
                    "query" => c.query(req.get("q")),
                    "get" => c.get(record_id(req)?, None),
                    "delete" => c.delete(record_id(req)?),
                    _ => {
                        let id = record_id(req)?;
                        let doc = match req.get("doc") {
                            Some(Value::Object(doc)) => doc,
                            _ => return Err("doc must be an object".to_string().into()),
                        };
                        if op == "put" {
                            let doc = c.queued(id, doc.clone(), ctx)?;
                            Ok(body("rev", c.save(id, doc)?))
                        } else {
                            c.patch(id, doc, ctx)
                        }
                    }
                }
            }
            "append" | "lines" => {
                let c = self.collection(req)?;
                c.require(op, Kind::Log)?;
                let id = record_id(req)?;
                if op == "append" {
                    let line = req.get("line").ok_or_else(|| "missing line".to_string())?;
                    c.append(id, line)
                } else {
                    c.lines(id, count(req, "from")?.unwrap_or(0), count(req, "limit")?)
                }
            }
            other => Err(format!("unknown op {other}").into()),
        }
    }

    #[cfg(test)]
    pub(crate) fn parses(&self, collection: &str) -> u64 {
        self.collections
            .iter()
            .find(|c| c.name == collection)
            .map_or(0, |c| c.parses)
    }
}
