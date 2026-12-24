//! Match's platform-independent contract. Applications supply a registry and icon names.
#![no_std]
#![forbid(unsafe_code)]

extern crate alloc;

pub mod json;
pub mod schema;
pub mod session;
pub mod stored;
pub mod ui;
