//! Sending records: a collection may say where its records go (`send`), and the store works out
//! what to send when. The store never talks to the network: the host asks `due`, makes the
//! requests, and reports each with `sent`. Everything that must survive a restart is in the
//! record itself (`_send`), written in the same atomic write as the change it belongs to.

use crate::json::{Map, Value};
use crate::query::{lookup, Query};

/// The record field holding a record's sending state. Bundles read it and cannot write it.
pub const STATE: &str = "_send";

const MIN_RETRY: i64 = 5;
const MIN_AGAIN: i64 = 10;
const DAY: i64 = 86_400;
/// A refused record is tried again this slowly at least: a server that was briefly wrong must not
/// lose it, and one that is right must not be hammered.
const REFUSED_WAIT_MS: i64 = 300_000;
/// How long a request handed out by `due` is left alone before it counts as lost.
pub const LEASE_MS: i64 = 60_000;
/// A `_send.at` further away than any wait means the clock was moved back: due now.
const MAX_WAIT_MS: i64 = DAY * 1000;

/// Where records may be sent: declared by the app's own schema, never by a bundle.
pub struct Endpoint {
    method: String,
    path: Vec<String>,
    pub auth: bool,
    facts: Vec<String>,
}

enum Part {
    Literal(String),
    Field(String),
}

/// A collection's `send`.
pub struct Rule {
    method: String,
    path: Vec<Part>,
    pub auth: bool,
    body: Map,
    take: Vec<String>,
    retry: i64,
    retry_max: i64,
    again: Option<i64>,
    until: Option<Query>,
    lasts: i64,
}

fn only_keys(what: &str, map: &Map, known: &[&str]) -> Result<(), String> {
    match map.keys().find(|k| !known.contains(k)) {
        Some(key) => Err(format!("{what}: unknown key {key}")),
        None => Ok(()),
    }
}

fn strings(what: &str, value: Option<&Value>) -> Result<Vec<String>, String> {
    let bad = || format!("{what} must be an array of strings");
    match value {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(Value::Array(items)) => items
            .iter()
            .map(|v| v.as_str().map(str::to_string).ok_or_else(bad))
            .collect(),
        Some(_) => Err(bad()),
    }
}

/// `"POST /api/x/y"` -> the method and the path's segments.
fn method_and_path(what: &str, text: &str) -> Result<(String, Vec<String>), String> {
    let (method, path) = text
        .split_once(' ')
        .ok_or_else(|| format!("{what} must be like \"POST /api/things\""))?;
    if !matches!(method, "POST" | "PUT" | "PATCH" | "DELETE") {
        return Err(format!("{what}: unknown method {method}"));
    }
    let path = path
        .strip_prefix('/')
        .ok_or_else(|| format!("{what}: a path starts with / (a host cannot be named)"))?;
    let segments: Vec<String> = path.split('/').map(str::to_string).collect();
    for s in &segments {
        let inner = s.strip_prefix('{').and_then(|s| s.strip_suffix('}')).unwrap_or(s);
        let plain = !inner.is_empty()
            && inner.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
            && !inner.bytes().all(|b| b == b'.');
        if !plain && s != "*" {
            return Err(format!("{what}: bad path segment {s:?}"));
        }
    }
    Ok((method.to_string(), segments))
}

fn is_param(segment: &str) -> bool {
    segment.starts_with('{')
}

/// The app's `endpoints`.
pub fn parse_endpoints(value: Option<&Value>) -> Result<Vec<Endpoint>, String> {
    let list = match value {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(Value::Array(list)) => list,
        Some(_) => return Err("schema.endpoints must be an array".to_string()),
    };
    list.iter()
        .map(|item| {
            let map = item.as_object().ok_or("an endpoint must be an object")?;
            only_keys("endpoint", map, &["to", "auth", "facts"])?;
            let to = map.get("to").and_then(Value::as_str).ok_or("an endpoint needs a string \"to\"")?;
            let (method, path) = method_and_path("endpoint", to)?;
            if path.iter().rev().skip(1).any(|s| s == "*") {
                return Err(format!("endpoint {to}: * may only be the last segment"));
            }
            let auth = match map.get("auth") {
                None => true,
                Some(Value::Bool(auth)) => *auth,
                Some(_) => return Err(format!("endpoint {to}: auth must be a bool")),
            };
            Ok(Endpoint { method, path, auth, facts: strings("endpoint facts", map.get("facts"))? })
        })
        .collect()
}

impl Endpoint {
    /// Whether requests built from `path` can only ever be this endpoint's. A parameter never
    /// stands for a literal segment: its value could be another one.
    fn allows(&self, method: &str, path: &[String]) -> bool {
        if self.method != method {
            return false;
        }
        let open = self.path.last().is_some_and(|s| s == "*");
        let fixed = if open { &self.path[..self.path.len() - 1] } else { &self.path[..] };
        if (open && path.len() <= fixed.len()) || (!open && path.len() != fixed.len()) {
            return false;
        }
        fixed.iter().zip(path).all(|(mine, theirs)| is_param(mine) || mine == theirs)
    }
}

/// Every `$fact.<name>` a body names (by its first segment).
fn facts_in(value: &Value, out: &mut Vec<String>) {
    match value {
        Value::Str(s) => {
            if let Some(path) = s.strip_prefix("$fact.") {
                out.push(path.split('.').next().unwrap_or(path).to_string());
            }
        }
        Value::Array(items) => items.iter().for_each(|v| facts_in(v, out)),
        Value::Object(map) => map.iter().for_each(|(_, v)| facts_in(v, out)),
        _ => {}
    }
}

/// A body template filled in: `$doc.<field>` from the record, `$fact.<name>` from the host. A
/// member whose value is missing is left out, so the server never reads a made-up one.
fn fill(value: &Value, doc: &Map, facts: &Map) -> Option<Value> {
    match value {
        Value::Str(s) => {
            let found = if let Some(path) = s.strip_prefix("$doc.") {
                lookup(doc, path)
            } else if let Some(path) = s.strip_prefix("$fact.") {
                lookup(facts, path)
            } else {
                return Some(value.clone());
            };
            found.filter(|v| !v.is_null()).cloned()
        }
        Value::Array(items) => Some(Value::Array(items.iter().filter_map(|v| fill(v, doc, facts)).collect())),
        Value::Object(map) => Some(Value::Object(fill_map(map, doc, facts))),
        other => Some(other.clone()),
    }
}

fn fill_map(map: &Map, doc: &Map, facts: &Map) -> Map {
    let mut out = Map::new();
    for (key, value) in map.iter() {
        if let Some(value) = fill(value, doc, facts) {
            out.insert(key, value);
        }
    }
    out
}

fn percent_encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for b in text.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

impl Rule {
    pub fn parse(owner: &str, value: Option<&Value>, endpoints: &[Endpoint]) -> Result<Option<Rule>, String> {
        let what = format!("collection {owner}: send");
        let map = match value {
            None | Some(Value::Null) => return Ok(None),
            Some(Value::Object(map)) => map,
            Some(_) => return Err(format!("{what} must be an object")),
        };
        only_keys(
            &what,
            map,
            &["to", "body", "take", "retrySec", "retryMaxSec", "againSec", "until", "forSec"],
        )?;
        let to = map
            .get("to")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("{what} needs a string \"to\""))?;
        let (method, segments) = method_and_path(&what, to)?;
        if segments.iter().any(|s| s == "*") {
            return Err(format!("{what}: only the app's endpoints may use *"));
        }
        let endpoint = endpoints
            .iter()
            .find(|e| e.allows(&method, &segments))
            .ok_or_else(|| format!("{what}: this app does not allow {to}"))?;
        let body = match map.get("body") {
            None | Some(Value::Null) => Map::new(),
            Some(Value::Object(body)) => body.clone(),
            Some(_) => return Err(format!("{what}: body must be an object")),
        };
        let mut facts = Vec::new();
        body.iter().for_each(|(_, v)| facts_in(v, &mut facts));
        if let Some(fact) = facts.iter().find(|f| !endpoint.facts.contains(f)) {
            return Err(format!("{what}: this app does not allow the fact {fact} in {to}"));
        }
        let take = strings(&format!("{what}: take"), map.get("take"))?;
        if let Some(key) = take.iter().find(|k| k.starts_with('_') || *k == "id") {
            return Err(format!("{what}: take cannot name {key}"));
        }
        let secs = |key: &str, least: i64, most: i64| match map.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(v) => match v.as_i64() {
                Some(n) if (least..=most).contains(&n) => Ok(Some(n * 1000)),
                _ => Err(format!("{what}: {key} must be {least} to {most} whole seconds")),
            },
        };
        let retry = secs("retrySec", MIN_RETRY, 3600)?.unwrap_or(15_000);
        let retry_max = secs("retryMaxSec", MIN_RETRY, 6 * 3600)?.unwrap_or(900_000).max(retry);
        let again = secs("againSec", MIN_AGAIN, 6 * 3600)?;
        let lasts = secs("forSec", 60, 30 * DAY)?.unwrap_or(7 * DAY * 1000);
        let until = match map.get("until") {
            None | Some(Value::Null) => None,
            Some(cond) => {
                let mut q = Map::new();
                q.insert("where", cond.clone());
                Some(Query::parse(Some(&Value::Object(q))).map_err(|e| format!("{what}: until: {e}"))?)
            }
        };
        if again.is_some() != until.is_some() {
            return Err(format!("{what}: againSec and until go together"));
        }
        let path = segments
            .into_iter()
            .map(|s| match s.strip_prefix('{').and_then(|s| s.strip_suffix('}')) {
                Some(field) => Part::Field(field.to_string()),
                None => Part::Literal(s),
            })
            .collect();
        Ok(Some(Rule { method, path, auth: endpoint.auth, body, take, retry, retry_max, again, until, lasts }))
    }

    /// The path for one record; an error names the field that cannot be in a path.
    fn path_for(&self, doc: &Map) -> Result<String, String> {
        let mut out = String::new();
        for part in &self.path {
            out.push('/');
            match part {
                Part::Literal(s) => out.push_str(s),
                Part::Field(field) => {
                    let text = match lookup(doc, field) {
                        Some(Value::Str(s)) => s.clone(),
                        Some(Value::Int(n)) => n.to_string(),
                        _ => String::new(),
                    };
                    // "." and ".." would be another path; nothing else can leave its segment.
                    if text.bytes().all(|b| b == b'.') {
                        return Err(format!("no usable {field} for the path"));
                    }
                    out.push_str(&percent_encode(&text));
                }
            }
        }
        Ok(out)
    }
}

/// What the host said about now: who is signed in, and the facts it may send.
#[derive(Default)]
pub struct Context {
    pub account: Option<String>,
    pub facts: Map,
}

fn int(state: &Map, key: &str) -> Option<i64> {
    state.get(key).and_then(Value::as_i64)
}

pub fn generation(doc: &Map) -> i64 {
    doc.get(STATE).and_then(Value::as_object).and_then(|s| int(s, "gen")).unwrap_or(0)
}

/// The record as it is stored after someone changed it: due at once, whatever was waiting before.
/// `old` is the stored record's state; one in `doc` itself is ignored.
pub fn changed(rule: &Rule, doc: &mut Map, old: Option<Map>, ctx: &Context) {
    let mut state = Map::new();
    let old = old.unwrap_or_default();
    for key in ["sentAt", "account"] {
        if let Some(v) = old.get(key) {
            state.insert(key, v.clone());
        }
    }
    if !state.contains_key("account") {
        if let Some(account) = &ctx.account {
            state.insert("account", account.as_str());
        }
    }
    let blocked = rule.auth && !state.contains_key("account");
    state.insert("state", if blocked { "signin" } else { "waiting" });
    state.insert("gen", int(&old, "gen").unwrap_or(0) + 1);
    state.insert("at", 0i64);
    doc.insert(STATE, state);
}

pub enum Due {
    /// Nothing to do for this record, now or later.
    Never,
    /// Not before this time.
    At(i64),
    Send(Map),
    /// It will not be sent: the record with its new state, to store.
    Stop(Map),
}

/// What to do with one record now. `kick`: signal came back or the app opened, so whatever failed
/// is tried again without waiting.
pub fn due(rule: &Rule, doc: &Map, ctx: &Context, now: i64, kick: bool) -> Due {
    // A record stored before the collection had a rule is not sent behind anyone's back.
    let Some(state) = doc.get(STATE).and_then(Value::as_object) else { return Due::Never };
    let name = state.get("state").and_then(Value::as_str).unwrap_or("");
    if matches!(name, "done" | "expired") {
        return Due::Never;
    }
    // Only as the account it was made with: another person on this phone never sends it.
    if rule.auth {
        let owner = state.get("account").and_then(Value::as_str);
        if owner.is_none() || owner != ctx.account.as_deref() {
            return Due::Never;
        }
    }
    let stop = |name: &str, why: Option<String>| {
        let mut state = state.clone();
        state.insert("state", name);
        if let Some(why) = why {
            state.insert("error", why);
        }
        let mut doc = doc.clone();
        doc.insert(STATE, state);
        Due::Stop(doc)
    };
    if int(state, "since").is_some_and(|since| now - since > rule.lasts) {
        return stop("expired", None);
    }
    let failing = name != "sent" || int(state, "tries").unwrap_or(0) > 0;
    let at = int(state, "at").unwrap_or(0);
    if at > now && at <= now + MAX_WAIT_MS && !(kick && failing) {
        return Due::At(at);
    }
    let path = match rule.path_for(doc) {
        Ok(path) => path,
        Err(why) => return stop("expired", Some(why)),
    };
    let mut send = Map::new();
    send.insert("gen", int(state, "gen").unwrap_or(0));
    send.insert("method", rule.method.as_str());
    send.insert("path", path);
    send.insert("auth", rule.auth);
    send.insert("body", fill_map(&rule.body, doc, &ctx.facts));
    Due::Send(send)
}

/// The record after a request came back. `status` 0 means it never reached the server; `gen` is
/// the one `due` gave out, so a change made meanwhile is still sent.
pub fn sent(rule: &Rule, doc: &Map, gen: i64, now: i64, status: i64, answer: Option<&Value>) -> Map {
    let mut doc = doc.clone();
    let mut state = doc.get(STATE).and_then(Value::as_object).cloned().unwrap_or_default();
    let current = int(&state, "gen").unwrap_or(0) == gen;
    let was_sent = state.get("state").and_then(Value::as_str) == Some("sent");
    state.insert("status", status);
    state.remove("error");
    if !state.contains_key("since") {
        state.insert("since", now);
    }
    if (200..300).contains(&status) {
        for key in &rule.take {
            if let Some(v) = answer.and_then(|a| a.get(key)).filter(|v| !v.is_null()) {
                doc.insert(key.as_str(), v.clone());
            }
        }
        state.insert("sentAt", now);
        state.insert("tries", 0i64);
        if current {
            let finished = rule.until.as_ref().is_none_or(|q| q.matches(&doc));
            state.insert("state", if finished { "done" } else { "sent" });
            state.insert("at", now + rule.again.unwrap_or(0));
        }
    } else if current {
        let tries = int(&state, "tries").unwrap_or(0) + 1;
        state.insert("tries", tries);
        let wait = rule
            .retry
            .saturating_mul(1 << (tries - 1).clamp(0, 20))
            .min(rule.retry_max);
        if status == 410 {
            state.insert("state", "expired");
        } else if matches!(status, 401 | 408 | 425 | 429) || !(400..500).contains(&status) {
            state.insert("state", if was_sent { "sent" } else { "waiting" });
            state.insert("at", now + wait);
        } else {
            state.insert("state", "refused");
            state.insert("at", now + wait.max(REFUSED_WAIT_MS));
        }
    }
    doc.insert(STATE, state);
    doc
}
