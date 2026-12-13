//! Session dispatch, revision tracking and fallback for Match hosts.

use alloc::boxed::Box;
use alloc::format;
use alloc::string::String;

/// Config key every Match JSX bundle takes: the app language, as the host's
/// language code, which picks the template a packed string carries (`d`).
pub const LOCALE_CONFIG: &str = "locale";

/// Config keys the host sends every screen, whatever its own `CONFIG` lists:
/// the language, the environment (`env`, older `viewport`), `host` (the
/// app-wide verbs this app performs and what the screen is showing) and `data`
/// (the stored data the bundle asked for, Match Data). Only a JS bundle reads
/// them; a compiled Rust core never sees them.
pub const HOST_WIDE_CONFIG: &[&str] = &[LOCALE_CONFIG, "env", "viewport", "host", "data"];

/// Uniform interface implemented by every Match feature core.
pub trait MatchScreenCore {
    fn update(&mut self, facts_json: &str) -> Result<(), String>;
    fn tap(&mut self, action: &str, arg: &str) -> bool;
    fn screen_json(&self, part: &str) -> String;
    fn commands_json(&self) -> String;
    fn clear_commands(&mut self);

    fn set_config(&mut self, key: &str, _json: &str) -> Result<(), String> {
        Err(format!("unknown config key {key}"))
    }
    /// A core that can no longer produce a valid answer (a faulted JS bundle)
    /// reports it here, once, permanently; compiled Rust cores never do.
    fn faulted(&self) -> bool {
        false
    }
    fn event(&mut self, _json: &str) -> Result<(), String> {
        Err(String::from("events not supported"))
    }
    fn restore(&mut self, _state_json: &str) -> Result<(), String> {
        Err(String::from("restore not supported"))
    }
    fn state_json(&self) -> String {
        String::new()
    }
}

/// The host provides the generated allowlists and any compiled screen factories.
pub trait Registry {
    const SCREEN_IDS: &'static [&'static str];
    const JSX_SCREEN_IDS: &'static [&'static str];
    const RULES_JSX_SCREEN_IDS: &'static [&'static str] = &[];

    fn config(id: &str) -> &'static [&'static str];
    fn construct(_id: &str) -> Option<Box<dyn MatchScreenCore>> { None }
}

/// Boxed Match screen session exposed over the generic FFI and JNI ABI.
pub struct MatchSession<R: Registry> {
    registry: core::marker::PhantomData<R>,
    inner: Box<dyn MatchScreenCore>,
    screen_id: String,
    config: &'static [&'static str],
    rev: u64,
    facts: Option<String>,
    configs: alloc::vec::Vec<(String, String)>,
    fell_back: bool,
}

impl<R: Registry> MatchSession<R> {
    /// All registered screen ids accepted by [`MatchSession::new`] or [`MatchSession::with_primary`], sorted.
    pub const SCREEN_IDS: &'static [&'static str] = R::SCREEN_IDS;

    /// Match JSX-only screen ids (no compiled Rust session; run via [`MatchSession::with_primary`]).
    pub const JSX_SCREEN_IDS: &'static [&'static str] = R::JSX_SCREEN_IDS;

    pub const RULES_JSX_SCREEN_IDS: &'static [&'static str] = R::RULES_JSX_SCREEN_IDS;

    /// Whether a host may open `screen_id` (a registered screen, or one of
    /// [`Self::RULES_JSX_SCREEN_IDS`]).
    pub fn is_registered(screen_id: &str) -> bool {
        Self::SCREEN_IDS.contains(&screen_id) || Self::RULES_JSX_SCREEN_IDS.contains(&screen_id)
    }

    pub fn new(screen_id: &str) -> Option<Self> {
        Some(Self::start(screen_id, R::construct(screen_id)?))
    }

    /// A session whose primary core is an OTA/bundled Match JSX bundle in a JS
    /// engine. `None` when `screen_id` is not a registered screen id. If the
    /// primary faults at runtime, a screen that still has a compiled Rust core
    /// transparently swaps to it and replays configs + facts; a JS-only screen
    /// marks `fell_back` so the host can quarantine any OTA cache and reload
    /// the compiled-in bundle.
    pub fn with_primary(screen_id: &str, primary: Box<dyn MatchScreenCore>) -> Option<Self> {
        if !Self::is_registered(screen_id) {
            return None;
        }
        Some(Self::start(screen_id, primary))
    }

    fn start(screen_id: &str, inner: Box<dyn MatchScreenCore>) -> Self {
        Self {
            registry: core::marker::PhantomData,
            inner,
            screen_id: String::from(screen_id),
            config: R::config(screen_id),
            rev: 1,
            facts: None,
            configs: alloc::vec::Vec::new(),
            fell_back: false,
        }
    }

    /// True once the primary core faulted (and swapped to Rust when one exists). Sticky.
    pub fn fell_back(&self) -> bool {
        self.fell_back
    }

    /// Swaps in the compiled Rust core (if one exists) with everything worth
    /// replaying. Always sets `fell_back = true` when the primary faulted.
    fn fall_back_to_rust(&mut self) {
        if self.fell_back || !self.inner.faulted() {
            return;
        }
        self.fell_back = true;
        let Some(mut rust) = R::construct(&self.screen_id) else { return };
        for (k, j) in &self.configs {
            let _ = rust.set_config(k, j);
        }
        if let Some(f) = &self.facts {
            let _ = rust.update(f);
        }
        self.inner = rust;
    }

    pub fn rev(&self) -> u64 {
        self.rev
    }

    /// A screen that declares config takes only the keys it lists (the
    /// generated `<Screen>Config` types send exactly those).
    pub fn set_config(&mut self, key: &str, json: &str) -> Result<(), String> {
        if HOST_WIDE_CONFIG.contains(&key) {
            // Only a JS bundle reads these (packed strings, layout, host verbs); a Rust core has its own.
            if !self.fell_back {
                let took = self.inner.set_config(key, json).is_ok();
                if self.inner.faulted() {
                    self.fall_back_to_rust();
                } else if took && key != LOCALE_CONFIG {
                    self.rev = self.rev.wrapping_add(1);
                }
            }
            return Ok(());
        }
        if !self.config.is_empty() && !self.config.contains(&key) {
            return Err(format!("unknown config key {key}"));
        }
        self.configs.retain(|(k, _)| k != key);
        self.configs.push((String::from(key), String::from(json)));
        let mut r = self.inner.set_config(key, json);
        if self.inner.faulted() {
            self.fall_back_to_rust();
            r = self.inner.set_config(key, json);
        }
        r?;
        self.rev = self.rev.wrapping_add(1);
        Ok(())
    }

    pub fn update(&mut self, facts_json: &str) -> Result<(), String> {
        self.facts = Some(String::from(facts_json));
        let mut r = self.inner.update(facts_json);
        if self.inner.faulted() {
            self.fall_back_to_rust();
            r = self.inner.update(facts_json);
        }
        r?;
        self.rev = self.rev.wrapping_add(1);
        Ok(())
    }

    pub fn event(&mut self, json: &str) -> Result<(), String> {
        let mut r = self.inner.event(json);
        if self.inner.faulted() {
            self.fall_back_to_rust();
            r = self.inner.event(json);
        }
        r?;
        self.rev = self.rev.wrapping_add(1);
        Ok(())
    }

    pub fn restore(&mut self, state_json: &str) -> Result<(), String> {
        let mut r = self.inner.restore(state_json);
        if self.inner.faulted() {
            self.fall_back_to_rust();
            r = self.inner.restore(state_json);
        }
        r?;
        self.rev = self.rev.wrapping_add(1);
        Ok(())
    }

    pub fn tap(&mut self, action: &str, arg: &str) -> bool {
        let mut handled = self.inner.tap(action, arg);
        if self.inner.faulted() {
            self.fall_back_to_rust();
            handled = self.inner.tap(action, arg);
        }
        if handled {
            self.rev = self.rev.wrapping_add(1);
        }
        handled
    }

    /// `&mut self` because reading the screen is exactly when a faulted
    /// primary is detected and swapped for the Rust core.
    pub fn screen_json(&mut self, part: &str) -> String {
        let mut out = self.inner.screen_json(part);
        if self.inner.faulted() {
            self.fall_back_to_rust();
            out = self.inner.screen_json(part);
        }
        out
    }

    pub fn commands_json(&mut self) -> String {
        let mut out = self.inner.commands_json();
        if self.inner.faulted() {
            self.fall_back_to_rust();
            out = self.inner.commands_json();
        }
        out
    }

    pub fn clear_commands(&mut self) {
        self.inner.clear_commands()
    }

    pub fn state_json(&mut self) -> String {
        let mut out = self.inner.state_json();
        if self.inner.faulted() {
            self.fall_back_to_rust();
            out = self.inner.state_json();
        }
        out
    }
}
