use match_contract::session::{MatchScreenCore, MatchSession, Registry};

struct Screens;

impl Registry for Screens {
    const SCREEN_IDS: &'static [&'static str] = &["native", "jsx"];
    const JSX_SCREEN_IDS: &'static [&'static str] = &["jsx"];
    const RULES_JSX_SCREEN_IDS: &'static [&'static str] = &["custom"];

    fn config(_: &str) -> &'static [&'static str] {
        &["items"]
    }

    fn construct(id: &str) -> Option<Box<dyn MatchScreenCore>> {
        (id == "native").then(|| Box::<Core>::default() as Box<dyn MatchScreenCore>)
    }
}

#[derive(Default)]
struct Core {
    config: String,
    facts: String,
    faulted: bool,
}

impl MatchScreenCore for Core {
    fn update(&mut self, facts: &str) -> Result<(), String> {
        self.facts = facts.into();
        Ok(())
    }

    fn set_config(&mut self, key: &str, value: &str) -> Result<(), String> {
        assert_eq!(key, "items");
        self.config = value.into();
        Ok(())
    }

    fn tap(&mut self, action: &str, _: &str) -> bool {
        self.faulted = action == "fault";
        false
    }

    fn faulted(&self) -> bool { self.faulted }
    fn screen_json(&self, _: &str) -> String { format!("[{},{}]", self.config, self.facts) }
    fn commands_json(&self) -> String { "[]".into() }
    fn clear_commands(&mut self) {}
}

type Session = MatchSession<Screens>;

#[test]
fn registry_controls_factories_and_js_only_failures() {
    assert!(Session::new("jsx").is_none());
    assert!(Session::new("native").is_some());
    assert!(Session::with_primary("unknown", Box::<Core>::default()).is_none());
    for id in ["jsx", "custom"] {
        let mut s = Session::with_primary(id, Box::<Core>::default()).unwrap();
        assert!(!s.tap("fault", ""));
        assert!(s.fell_back());
    }
}

#[test]
fn native_fallback_replays_latest_accepted_values() {
    let mut s = Session::with_primary("native", Box::<Core>::default()).unwrap();
    s.set_config("items", "[1]").unwrap();
    s.set_config("items", "[2]").unwrap();
    assert!(s.set_config("other", "[]").is_err());
    s.update("{}").unwrap();
    let rev = s.rev();
    assert!(!s.tap("fault", ""));
    assert!(s.fell_back());
    assert_eq!(s.rev(), rev);
    assert_eq!(s.screen_json(""), "[[2],{}]");
}
