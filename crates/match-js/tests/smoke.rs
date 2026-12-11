use match_js::JsCore;

const SAMPLE_BUNDLE: &str = r#"
globalThis.__matchBundle = {
  id: "counter",
  schemaVersion: 1,
  createSession: function () {
    var count = 0;
    var cmds = [];
    return {
      update: function (factsJson) {
        var f = JSON.parse(factsJson || "{}");
        if (typeof f.initial === "number") count = f.initial;
        return true;
      },
      tap: function (action, arg) {
        if (action === "inc") {
          count += 1;
          cmds.push({ name: "did_inc", count: count, arg: arg });
          return true;
        }
        return false;
      },
      screenJson: function (part) {
        return JSON.stringify({
          v: 1,
          part: part || "",
          body: [{ t: "text", lit: "count=" + count }]
        });
      },
      commandsJson: function () {
        var out = JSON.stringify(cmds);
        cmds = [];
        return out;
      },
      setConfig: function () { return true; }
    };
  }
};
"#;

#[test]
fn boots_updates_taps_and_drains_commands() {
    let mut core = JsCore::new(SAMPLE_BUNDLE, "counter").expect("bundle should boot");
    assert!(!core.faulted());
    assert!(core.screen_json("").contains("count=0"));

    core.update(r#"{"initial": 5}"#).expect("update should succeed");
    assert!(core.screen_json("").contains("count=5"));

    assert!(core.tap("inc", "1"));
    assert!(core.screen_json("").contains("count=6"));
    let cmds = core.commands_json();
    assert!(cmds.contains("did_inc"));
    assert_eq!(core.commands_json(), "[]");
}

#[test]
fn rejects_mismatched_bundle_id() {
    assert!(JsCore::new(SAMPLE_BUNDLE, "other").is_none());
}

const PROMISE_BUNDLE: &str = r#"
globalThis.__matchBundle = {
  id: "asks",
  schemaVersion: 1,
  createSession: function () {
    var state = "idle";
    var pending = null;
    return {
      update: function () { return true; },
      tap: function () {
        state = "asking";
        new Promise(function (resolve) { pending = resolve; }).then(function (v) { state = "got " + v; });
        return true;
      },
      event: function (json) {
        var e = JSON.parse(json);
        if (e.e === "@reply" && pending) { pending(e.data); pending = null; return true; }
        return false;
      },
      screenJson: function () { return JSON.stringify({ v: 1, body: [{ t: "text", lit: state }] }); },
      commandsJson: function () { return "[]"; },
      setConfig: function () { return true; }
    };
  }
};
"#;

#[test]
fn runs_promise_jobs_after_an_event() {
    let mut core = JsCore::new(PROMISE_BUNDLE, "asks").expect("bundle should boot");
    assert!(core.tap("ask", ""));
    assert!(core.screen_json("").contains("asking"));
    core.event(r#"{"e":"@reply","id":"r1","ok":true,"data":"yes"}"#).expect("event should be taken");
    assert!(core.screen_json("").contains("got yes"), "{}", core.screen_json(""));
}
