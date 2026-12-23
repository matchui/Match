use crate::json::Value;
use crate::tests::{j, Tmp};
use crate::Store;

const SCHEMA: &str = r#"{
  "endpoints":[
    {"to":"POST /api/alerts/{id}","facts":["fix","battery"]},
    {"to":"POST /api/open","auth":false},
    {"to":"POST /api/features/*"}
  ],
  "collections":[{"name":"notes","kind":"docs","access":"write"}]
}"#;

const ALERTS: &str = r#"{"name":"help.alerts","version":1,
  "fields":{"target":"string","atMs":"number","seenAtMs":"number?","closedAtMs":"number?"},
  "send":{"to":"POST /api/alerts/{target}",
    "body":{"id":"$doc.id","atMs":"$doc.atMs","cancelled":"$doc.cancelled","fix":"$fact.fix","battery":"$fact.battery","kind":"help"},
    "take":["seenAtMs","closedAtMs"],"retrySec":15,"retryMaxSec":60,"againSec":30,"until":{"closedAtMs":{"exists":true}},"forSec":86400}}"#;

const T0: i64 = 1_800_000_000_000;

fn open(tmp: &Tmp) -> Store {
    Store::open(&tmp.roots(), &j(SCHEMA)).unwrap()
}

fn ask(store: &mut Store, req: &str) -> Value {
    store.handle(&j(req))
}

fn ok(store: &mut Store, req: &str) -> Value {
    let res = ask(store, req);
    assert_eq!(res.get("ok"), Some(&Value::Bool(true)), "{req}\n{}", res.to_json());
    res
}

fn error(store: &mut Store, req: &str) -> String {
    let res = ask(store, req);
    assert_eq!(res.get("ok"), Some(&Value::Bool(false)), "{req}\n{}", res.to_json());
    res.get("error").and_then(Value::as_str).unwrap().to_string()
}

fn declare(stamp: i64, spec: &str) -> String {
    format!(r#"{{"op":"declare","bundle":"help","stamp":{stamp},"collections":[{spec}]}}"#)
}

fn signed_in(store: &mut Store, account: &str) {
    ok(store, &format!(r#"{{"op":"context","account":"{account}","facts":{{"fix":{{"lat":18.8,"lon":98.9}},"battery":54}}}}"#));
}

/// A store with the alerts collection, signed in, and one alert put.
fn with_alert(tmp: &Tmp) -> Store {
    let mut store = open(tmp);
    ok(&mut store, &declare(1, ALERTS));
    signed_in(&mut store, "u1");
    ok(&mut store, r#"{"op":"put","c":"help.alerts","id":"a1","doc":{"target":"entry 7/x","atMs":5}}"#);
    store
}

fn due(store: &mut Store, now: i64, kick: bool) -> (Vec<Value>, Option<i64>) {
    let res = ok(store, &format!(r#"{{"op":"due","now":{now},"kick":{kick}}}"#));
    (res.get("sends").unwrap().as_array().unwrap().clone(), res.get("next").and_then(Value::as_i64))
}

fn report(store: &mut Store, send: &Value, now: i64, status: i64, answer: &str) -> String {
    let gen = send.get("gen").unwrap().as_i64().unwrap();
    let (c, id) = (send.get("c").unwrap().as_str().unwrap(), send.get("id").unwrap().as_str().unwrap());
    let res = ok(store, &format!(r#"{{"op":"sent","c":"{c}","id":"{id}","gen":{gen},"now":{now},"status":{status},"answer":{answer}}}"#));
    res.get("state").unwrap().as_str().unwrap_or("none").to_string()
}

fn alert(store: &mut Store) -> Value {
    ok(store, r#"{"op":"get","c":"help.alerts","id":"a1"}"#).get("doc").unwrap().clone()
}

fn state(store: &mut Store) -> String {
    alert(store).get("_send").unwrap().get("state").unwrap().as_str().unwrap().to_string()
}

#[test]
fn a_record_is_sent_with_its_fields_and_the_facts_of_the_moment() {
    let tmp = Tmp::new();
    let mut store = with_alert(&tmp);
    let (sends, _) = due(&mut store, T0, false);
    assert_eq!(sends.len(), 1);
    let s = &sends[0];
    assert_eq!(s.get("method").unwrap().as_str(), Some("POST"));
    assert_eq!(s.get("path").unwrap().as_str(), Some("/api/alerts/entry%207%2Fx"));
    assert_eq!(s.get("auth"), Some(&Value::Bool(true)));
    // `cancelled` is not in the record: left out, not sent as null.
    assert_eq!(s.get("body").unwrap(), &j(r#"{"id":"a1","atMs":5,"fix":{"lat":18.8,"lon":98.9},"battery":54,"kind":"help"}"#));
}

#[test]
fn no_signal_backs_off_to_its_ceiling_and_signal_coming_back_sends_at_once() {
    let tmp = Tmp::new();
    let mut store = with_alert(&tmp);
    let mut now = T0;
    for wait in [15_000, 30_000, 60_000, 60_000] {
        let (sends, _) = due(&mut store, now, false);
        assert_eq!(sends.len(), 1, "at {now}");
        assert_eq!(report(&mut store, &sends[0], now, 0, "null"), "waiting");
        let (none, next) = due(&mut store, now + wait - 1, false);
        assert!(none.is_empty());
        assert_eq!(next, Some(now + wait));
        now += wait;
    }
    let (sends, _) = due(&mut store, now, false);
    report(&mut store, &sends[0], now, 503, "null");
    assert!(due(&mut store, now + 1, false).0.is_empty());
    assert_eq!(due(&mut store, now + 1, true).0.len(), 1, "kick");
}

#[test]
fn answers_land_in_the_record_and_it_asks_again_until_closed() {
    let tmp = Tmp::new();
    let mut store = with_alert(&tmp);
    let (s, _) = due(&mut store, T0, false);
    assert_eq!(report(&mut store, &s[0], T0, 200, r#"{"seenAtMs":null,"target":"hijack"}"#), "sent");
    assert_eq!(alert(&mut store).get("target").unwrap().as_str(), Some("entry 7/x"), "only `take` is taken");
    // What was received is not sent early, even when signal comes back.
    assert!(due(&mut store, T0 + 29_999, true).0.is_empty());
    let (s, _) = due(&mut store, T0 + 30_000, false);
    assert_eq!(report(&mut store, &s[0], T0 + 30_000, 200, r#"{"seenAtMs":77}"#), "sent");
    assert_eq!(alert(&mut store).get("seenAtMs").unwrap().as_i64(), Some(77));
    let (s, _) = due(&mut store, T0 + 60_000, false);
    assert_eq!(report(&mut store, &s[0], T0 + 60_000, 200, r#"{"seenAtMs":77,"closedAtMs":99}"#), "done");
    assert_eq!(due(&mut store, T0 + 10_000_000, true), (vec![], None));
}

#[test]
fn a_change_while_a_request_is_out_is_sent_after_it() {
    let tmp = Tmp::new();
    let mut store = with_alert(&tmp);
    let (first, _) = due(&mut store, T0, false);
    ok(&mut store, r#"{"op":"patch","c":"help.alerts","id":"a1","doc":{"cancelled":true}}"#);
    assert!(due(&mut store, T0 + 10, true).0.is_empty(), "one request per record at a time");
    // Even an answer that would end it does not swallow the change.
    assert_eq!(report(&mut store, &first[0], T0 + 20, 200, r#"{"closedAtMs":1}"#), "waiting");
    let (second, _) = due(&mut store, T0 + 20, false);
    assert_eq!(second[0].get("body").unwrap().get("cancelled"), Some(&Value::Bool(true)));
    assert_eq!(report(&mut store, &second[0], T0 + 30, 200, "{}"), "done");
}

#[test]
fn what_waits_survives_a_restart_without_its_bundle() {
    let tmp = Tmp::new();
    let mut store = with_alert(&tmp);
    let (s, _) = due(&mut store, T0, false);
    report(&mut store, &s[0], T0, 0, "null");
    due(&mut store, T0 + 15_000, false); // killed with this one on its way
    drop(store);

    let mut store = open(&tmp); // no declare: the bundle may be revoked
    assert!(due(&mut store, T0 + 15_001, true).0.is_empty(), "nobody is signed in yet");
    signed_in(&mut store, "u1");
    assert_eq!(due(&mut store, T0 + 15_001, true).0.len(), 1);
}

#[test]
fn a_request_nobody_reports_is_made_again() {
    let tmp = Tmp::new();
    let mut store = with_alert(&tmp);
    let (_, next) = due(&mut store, T0, false);
    assert_eq!(next, Some(T0 + 60_000));
    assert!(due(&mut store, T0 + 59_999, true).0.is_empty());
    assert_eq!(due(&mut store, T0 + 60_000, false).0.len(), 1);
}

#[test]
fn only_the_account_that_made_a_record_sends_it() {
    let tmp = Tmp::new();
    let mut store = with_alert(&tmp);
    signed_in(&mut store, "u2");
    // Not even when the other person changes it.
    ok(&mut store, r#"{"op":"patch","c":"help.alerts","id":"a1","doc":{"atMs":6}}"#);
    assert!(due(&mut store, T0, true).0.is_empty());
    signed_in(&mut store, "u1");
    assert_eq!(due(&mut store, T0, false).0.len(), 1);

    ok(&mut store, r#"{"op":"context","account":null}"#);
    ok(&mut store, r#"{"op":"put","c":"help.alerts","id":"a2","doc":{"target":"t","atMs":1}}"#);
    let doc = ok(&mut store, r#"{"op":"get","c":"help.alerts","id":"a2"}"#);
    assert_eq!(doc.get("doc").unwrap().get("_send").unwrap().get("state").unwrap().as_str(), Some("signin"), "stored, and says what it needs");
    signed_in(&mut store, "u3");
    assert!(due(&mut store, T0, true).0.is_empty(), "signing in does not adopt it");
    ok(&mut store, r#"{"op":"patch","c":"help.alerts","id":"a2","doc":{}}"#);
    assert_eq!(due(&mut store, T0, false).0.len(), 1, "writing it again does");
}

#[test]
fn a_write_says_whose_it_is() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    ok(&mut store, &declare(1, ALERTS));
    // Straight after signing in: `context` was never said.
    ok(&mut store, r#"{"op":"put","c":"help.alerts","id":"a1","account":"u1","doc":{"target":"t","atMs":5}}"#);
    assert_eq!(state(&mut store), "waiting");
    signed_in(&mut store, "u1");
    assert_eq!(due(&mut store, T0, false).0.len(), 1);
}

#[test]
fn a_refusal_shows_and_is_tried_again_slowly_and_gone_ends_it() {
    let tmp = Tmp::new();
    let mut store = with_alert(&tmp);
    let (s, _) = due(&mut store, T0, false);
    assert_eq!(report(&mut store, &s[0], T0, 404, "null"), "refused");
    assert_eq!(due(&mut store, T0 + 299_999, false).0.len(), 0);
    let (s, _) = due(&mut store, T0 + 300_000, false);
    assert_eq!(report(&mut store, &s[0], T0 + 300_000, 410, "null"), "expired");
    assert_eq!(due(&mut store, T0 + 9_000_000, true), (vec![], None));
}

#[test]
fn it_gives_up_after_its_time_and_a_change_starts_it_again() {
    let tmp = Tmp::new();
    let mut store = with_alert(&tmp);
    let (s, _) = due(&mut store, T0, false);
    report(&mut store, &s[0], T0, 0, "null");
    let late = T0 + 86_400_001;
    assert!(due(&mut store, late, true).0.is_empty());
    assert_eq!(state(&mut store), "expired");
    ok(&mut store, r#"{"op":"patch","c":"help.alerts","id":"a1","doc":{"atMs":9}}"#);
    assert_eq!(due(&mut store, late, false).0.len(), 1);
}

#[test]
fn a_clock_moved_back_does_not_hold_a_record() {
    let tmp = Tmp::new();
    let mut store = with_alert(&tmp);
    let (s, _) = due(&mut store, T0, false);
    report(&mut store, &s[0], T0, 0, "null");
    assert_eq!(due(&mut store, T0 - 90_000_000, false).0.len(), 1);
}

#[test]
fn a_bundle_cannot_fake_the_state_and_a_wrong_answer_is_not_stored() {
    let tmp = Tmp::new();
    let mut store = with_alert(&tmp);
    ok(&mut store, r#"{"op":"patch","c":"help.alerts","id":"a1","doc":{"_send":{"state":"done","account":"u9"}}}"#);
    assert_eq!(state(&mut store), "waiting");
    let (s, _) = due(&mut store, T0, false);
    assert_eq!(report(&mut store, &s[0], T0, 200, r#"{"closedAtMs":"soon"}"#), "sent");
    assert_eq!(alert(&mut store).get("closedAtMs"), None);
}

#[test]
fn a_bundle_sends_only_where_and_what_the_app_allows() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    let send = |send: &str| declare(1, &format!(r#"{{"name":"help.x","send":{send}}}"#));
    for (rule, why) in [
        (r#"{"to":"POST /api/other"}"#, "does not allow"),
        (r#"{"to":"PUT /api/open"}"#, "does not allow"),
        (r#"{"to":"POST /api/{what}"}"#, "does not allow"),
        (r#"{"to":"POST https://evil.example/x"}"#, "host"),
        (r#"{"to":"POST //evil.example/x"}"#, "bad path"),
        (r#"{"to":"POST /api/alerts/.."}"#, "bad path"),
        (r#"{"to":"POST /api/features"}"#, "does not allow"),
        (r#"{"to":"POST /api/features/*"}"#, "only the app"),
        (r#"{"to":"POST /api/open","body":{"at":{"p":["$fact.fix.lat"]}}}"#, "fact fix"),
        (r#"{"to":"POST /api/open","take":["_send"]}"#, "take"),
        (r#"{"to":"POST /api/open","retrySec":1}"#, "retrySec"),
        (r#"{"to":"POST /api/open","againSec":30}"#, "go together"),
        (r#"{"to":"POST /api/open","every":3}"#, "unknown key"),
    ] {
        let message = error(&mut store, &send(rule));
        assert!(message.contains(why), "{rule}: {message}");
    }
    ok(&mut store, &send(r#"{"to":"POST /api/features/a/{b}/c"}"#));
    // A value cannot walk out of its segment.
    signed_in(&mut store, "u1");
    ok(&mut store, r#"{"op":"put","c":"help.x","id":"1","doc":{"b":".."}}"#);
    ok(&mut store, r#"{"op":"put","c":"help.x","id":"2","doc":{"b":"../../admin?x=1"}}"#);
    let (sends, _) = due(&mut store, T0, false);
    assert_eq!(sends.len(), 1);
    assert_eq!(sends[0].get("path").unwrap().as_str(), Some("/api/features/a/..%2F..%2Fadmin%3Fx%3D1/c"));
}

#[test]
fn a_bundles_collections_are_its_own() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    for (spec, why) in [
        (r#"{"name":"notes"}"#, "named help."),
        (r#"{"name":"helper.x"}"#, "named help."),
        (r#"{"name":"help.../x"}"#, "named help."),
        (r#"{"name":"help.x","dir":"notes"}"#, "cannot set dir"),
        (r#"{"name":"help.x","root":"documents"}"#, "cannot set root"),
    ] {
        let message = error(&mut store, &declare(1, spec));
        assert!(message.contains(why), "{spec}: {message}");
    }
    // One bad collection and none is taken.
    error(&mut store, &declare(1, r#"{"name":"help.good"},{"name":"bad"}"#));
    assert!(error(&mut store, r#"{"op":"ids","c":"help.good"}"#).contains("unknown collection"));
    let res = ok(&mut store, &declare(1, r#"{"name":"help.good"}"#));
    assert_eq!(res.get("collections").unwrap().get("help.good").unwrap(), &j(r#"{"version":1,"kind":"docs","access":"write"}"#));
}

#[test]
fn the_newest_build_decides_and_records_outlive_every_version() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    let v2 = r#"{"name":"help.x","version":2,"fields":{"title":"string"},"migrations":[{"to":2,"rename":{"name":"title"}}]}"#;
    let v1 = r#"{"name":"help.x","version":1,"fields":{"name":"string"}}"#;
    let version = |res: &Value| res.get("collections").unwrap().get("help.x").unwrap().get("version").unwrap().as_i64();
    ok(&mut store, &declare(10, v1));
    ok(&mut store, r#"{"op":"put","c":"help.x","id":"1","doc":{"name":"n"}}"#);
    assert_eq!(version(&ok(&mut store, &declare(20, v2))), Some(2));
    assert_eq!(ok(&mut store, r#"{"op":"get","c":"help.x","id":"1"}"#).get("doc").unwrap().get("title").unwrap().as_str(), Some("n"));
    // The pushed build is gone and the copy in the app runs again: nothing moves back.
    assert_eq!(version(&ok(&mut store, &declare(10, v1))), Some(2));
    assert!(error(&mut store, &declare(30, v1)).contains("below"));
    drop(store);
    assert_eq!(version(&open(&tmp).describe()), Some(2));
}

#[test]
fn a_stored_declaration_the_app_cannot_use_never_stops_the_store() {
    let tmp = Tmp::new();
    with_alert(&tmp);
    // An update of the app that no longer allows the endpoint: reported, records untouched.
    let store = Store::open(&tmp.roots(), &j(r#"{"collections":[{"name":"notes","kind":"docs"}]}"#)).unwrap();
    assert!(store.describe().get("skipped").unwrap().get("help.alerts").is_some());
    assert!(tmp.path("support/bundle-data/help.alerts/a1.json").exists());
    // And one that allows it again picks up where it was.
    let mut store = open(&tmp);
    signed_in(&mut store, "u1");
    assert_eq!(due(&mut store, T0, false).0.len(), 1);

    tmp.write("support/bundle-data/declared.json", "{half");
    let mut store = open(&tmp);
    assert!(store.describe().get("skipped").unwrap().get("*").is_some());
    assert!(tmp.path("support/bundle-data/declared.bad").exists());
    ok(&mut store, &declare(1, ALERTS));
    signed_in(&mut store, "u1");
    assert_eq!(due(&mut store, T0, false).0.len(), 1, "the bundle declares it again and it is sent");
}

#[test]
fn records_from_before_a_rule_are_not_sent() {
    let tmp = Tmp::new();
    let mut store = open(&tmp);
    signed_in(&mut store, "u1");
    ok(&mut store, &declare(1, r#"{"name":"help.x"}"#));
    ok(&mut store, r#"{"op":"put","c":"help.x","id":"old","doc":{}}"#);
    ok(&mut store, &declare(2, r#"{"name":"help.x","send":{"to":"POST /api/open"}}"#));
    ok(&mut store, r#"{"op":"apply","c":"help.x","put":[{"id":"new"}]}"#);
    let (sends, _) = due(&mut store, T0, true);
    assert_eq!(sends.len(), 1);
    assert_eq!(sends[0].get("id").unwrap().as_str(), Some("new"));
    // No `until`: once is enough.
    assert_eq!(report(&mut store, &sends[0], T0, 204, "null"), "done");
}
