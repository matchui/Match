//! QuickJS-ng-backed Match screen core: boots a compiled Match JSX bundle
//! into a memory/stack/time-guarded JS runtime (32 MB heap, 256 KB stack,
//! 250 ms per-call interrupt) and drives its session lifecycle.
//!
//! One JS runtime per `JsCore`; deliberately not Send/Sync (a QuickJS context
//! is single-threaded).

use std::ffi::{c_char, c_int};
use std::fmt;

enum QjsOpaque {}

const M_UPDATE: c_int = 0;
const M_TAP: c_int = 1;
const M_SCREEN_JSON: c_int = 2;
const M_COMMANDS_JSON: c_int = 3;
const M_SET_CONFIG: c_int = 4;
const M_CLEAR_COMMANDS: c_int = 5;
const M_EVENT: c_int = 6;
const M_RESTORE: c_int = 7;
const M_STATE_JSON: c_int = 8;

extern "C" {
    fn qjs_boot(
        code: *const c_char,
        code_len: usize,
        expected_id: *const c_char,
        expected_id_len: usize,
    ) -> *mut QjsOpaque;
    fn qjs_destroy(q: *mut QjsOpaque);
    fn qjs_call_bool_id(
        q: *mut QjsOpaque,
        method_id: c_int,
        a1: *const c_char,
        a1_len: usize,
        a2: *const c_char,
        a2_len: usize,
        nargs: c_int,
        boolean_out: *mut c_int,
        missing: *mut c_int,
    ) -> c_int;
    fn qjs_call_string_id(
        q: *mut QjsOpaque,
        method_id: c_int,
        a1: *const c_char,
        a1_len: usize,
        nargs: c_int,
        len_out: *mut usize,
        missing: *mut c_int,
    ) -> *mut c_char;
    fn qjs_free_string(s: *mut c_char);
    fn qjs_faulted(q: *mut QjsOpaque) -> c_int;
    fn qjs_has_method_id(q: *mut QjsOpaque, method_id: c_int) -> c_int;
}

/// A booted Match JSX bundle session. `None` from [`JsCore::new`] means the
/// bundle did not smoke-render; a sticky fault later (JS exception, non-string
/// result, interrupt) is reported by [`JsCore::faulted`] and never clears.
pub struct JsCore {
    q: *mut QjsOpaque,
}

impl fmt::Debug for JsCore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("JsCore").field("faulted", &self.faulted()).finish()
    }
}

impl JsCore {
    /// Evaluates `code` in a fresh runtime, requires
    /// `globalThis.__matchBundle.id == expected_id`, creates a session and
    /// smoke-renders one screen. Any failure returns `None`.
    pub fn new(code: &str, expected_id: &str) -> Option<JsCore> {
        // QuickJS's JS_Eval requires a NUL terminator at `code[code_len]`.
        let mut buf = Vec::with_capacity(code.len() + 1);
        buf.extend_from_slice(code.as_bytes());
        buf.push(0);
        let q = unsafe {
            qjs_boot(
                buf.as_ptr() as *const c_char,
                code.len(),
                expected_id.as_ptr() as *const c_char,
                expected_id.len(),
            )
        };
        if q.is_null() {
            return None;
        }
        let core = JsCore { q };
        if core.faulted() {
            return None;
        }
        Some(core)
    }

    fn call_bool(&mut self, method_id: c_int, a1: &str, a2: &str, nargs: c_int) -> Result<bool, bool> {
        let mut out: c_int = 0;
        let mut missing: c_int = 0;
        let r = unsafe {
            qjs_call_bool_id(
                self.q,
                method_id,
                a1.as_ptr() as *const c_char,
                a1.len(),
                a2.as_ptr() as *const c_char,
                a2.len(),
                nargs,
                &mut out,
                &mut missing,
            )
        };
        if r != 0 {
            return Err(missing != 0);
        }
        Ok(out != 0)
    }

    fn call_string(&self, method_id: c_int, a1: &str, nargs: c_int) -> Option<String> {
        let mut len: usize = 0;
        let mut missing: c_int = 0;
        let p = unsafe {
            qjs_call_string_id(
                self.q,
                method_id,
                a1.as_ptr() as *const c_char,
                a1.len(),
                nargs,
                &mut len,
                &mut missing,
            )
        };
        if p.is_null() {
            return None;
        }
        let bytes = unsafe { std::slice::from_raw_parts(p as *const u8, len) };
        let s = match std::str::from_utf8(bytes) {
            Ok(valid) => valid.to_owned(),
            Err(_) => String::from_utf8_lossy(bytes).into_owned(),
        };
        unsafe { qjs_free_string(p) };
        Some(s)
    }

    fn has_method(&self, method_id: c_int) -> bool {
        unsafe { qjs_has_method_id(self.q, method_id) != 0 }
    }

    pub fn update(&mut self, facts_json: &str) -> Result<(), String> {
        match self.call_bool(M_UPDATE, facts_json, "", 1) {
            Ok(true) => Ok(()),
            Ok(false) => Err(String::from("js bundle refused the facts")),
            Err(_) => Err(String::from("js bundle faulted")),
        }
    }

    pub fn tap(&mut self, action: &str, arg: &str) -> bool {
        self.call_bool(M_TAP, action, arg, 2).unwrap_or(false)
    }

    pub fn screen_json(&self, part: &str) -> String {
        self.call_string(M_SCREEN_JSON, part, 1)
            .unwrap_or_else(|| String::from("null"))
    }

    pub fn commands_json(&self) -> String {
        self.call_string(M_COMMANDS_JSON, "", 0)
            .unwrap_or_else(|| String::from("[]"))
    }

    pub fn clear_commands(&mut self) {
        if self.has_method(M_CLEAR_COMMANDS) {
            let _ = self.call_bool(M_CLEAR_COMMANDS, "", "", 0);
        }
    }

    pub fn set_config(&mut self, key: &str, json: &str) -> Result<(), String> {
        match self.call_bool(M_SET_CONFIG, key, json, 2) {
            Ok(true) => Ok(()),
            Ok(false) => Err(format!("js bundle refused config key {key}")),
            Err(_) => Err(String::from("js bundle faulted")),
        }
    }

    pub fn event(&mut self, json: &str) -> Result<(), String> {
        match self.call_bool(M_EVENT, json, "", 1) {
            Ok(true) => Ok(()),
            Ok(false) => Err(String::from("js bundle refused the event")),
            Err(true) => Err(String::from("events not supported")),
            Err(false) => Err(String::from("js bundle faulted")),
        }
    }

    pub fn restore(&mut self, state_json: &str) -> Result<(), String> {
        match self.call_bool(M_RESTORE, state_json, "", 1) {
            Ok(true) => Ok(()),
            Ok(false) => Err(String::from("js bundle refused state restore")),
            Err(true) => Err(String::from("restore not supported")),
            Err(false) => Err(String::from("js bundle faulted")),
        }
    }

    pub fn state_json(&self) -> String {
        self.call_string(M_STATE_JSON, "", 0).unwrap_or_default()
    }

    pub fn faulted(&self) -> bool {
        unsafe { qjs_faulted(self.q) != 0 }
    }
}

impl Drop for JsCore {
    fn drop(&mut self) {
        unsafe { qjs_destroy(self.q) };
    }
}
