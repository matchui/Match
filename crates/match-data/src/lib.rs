//! Match Data: one document store that the iOS and the Android app both link, so the storage
//! rules (file layout, atomic writes, schema checks, migrations, queries) are written once.
//!
//! The whole surface is [`call`]: a JSON request in, a JSON response out. See `README.md`.

#![forbid(unsafe_code)]

pub mod ids;
pub mod json;
mod outbox;
pub mod query;
mod store;

pub use json::{Map, Value};
pub use store::Store;

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::Mutex;

static STORE: Mutex<Option<Store>> = Mutex::new(None);

/// Runs one request (a JSON object) on the process-wide store and returns the JSON response.
pub fn call(request_json: &str) -> String {
    let req = match json::parse(request_json) {
        Ok(req) => req,
        Err(e) => return store::error_response(&format!("bad request: {e}")).to_json(),
    };
    let mut guard = STORE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    // Nothing here is meant to panic; if something does, it is still an error response.
    catch_unwind(AssertUnwindSafe(|| {
        if let (Some("query" | "binding"), Some(store)) = (req.get("op").and_then(Value::as_str), guard.as_mut()) {
            return store.query_json(&req);
        }
        dispatch(&mut guard, &req).to_json()
    }))
    .unwrap_or_else(|_| store::error_response("internal error (panic)").to_json())
}

fn dispatch(slot: &mut Option<Store>, req: &Value) -> Value {
    let op = req.get("op").and_then(Value::as_str);
    match (op, slot.as_mut()) {
        (Some("open"), _) => match Store::open_request(req) {
            Ok(store) => {
                let response = store.describe();
                *slot = Some(store);
                response
            }
            Err(message) => store::error_response(&message),
        },
        (_, Some(store)) => store.handle(req),
        (Some("eval"), None) => match query::eval(req) {
            Ok(body) => {
                let mut map = Map::new();
                map.insert("ok", true);
                for (key, value) in body.iter() {
                    map.insert(key, value.clone());
                }
                Value::Object(map)
            }
            Err(message) => store::error_response(&message),
        },
        (_, None) => store::error_response("not open"),
    }
}

#[cfg(test)]
pub(crate) fn reset_for_tests() {
    *STORE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
}

#[cfg(test)]
mod outbox_tests;
#[cfg(test)]
mod tests;
