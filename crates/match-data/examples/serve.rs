//! The store as a process: one JSON request per line in, one JSON answer per line out. For tests
//! that run a real bundle against the real store (`packages/jsx/test/outbox.test.mjs`).

use std::io::{self, BufRead, Write};

fn main() -> io::Result<()> {
    let mut out = io::stdout().lock();
    for line in io::stdin().lock().lines() {
        writeln!(out, "{}", match_data::call(&line?))?;
        out.flush()?;
    }
    Ok(())
}
