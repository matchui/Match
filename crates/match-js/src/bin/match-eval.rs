//! Runs compiled Match JSX bundles for tools (packages/dev/bundle-eval.mjs) in the engine Android ships, in a process of
//! its own: the code gets no file, network, process or host object, and JsCore's heap, stack and time limits hold.
//!
//! stdin is a list of operations, each a header line `<op> <len a> <len b>\n` followed by the two arguments' bytes:
//!   boot <id> <code>    a new session (replaces the last)     config <key> <json>    update <facts json> -
//!   tap <action> <arg>  screen <part> -                       event <json> -         commands - -
//! stdout answers each in order: `<1|0> <len>\n` and the bytes (the JSON, or why it was refused).

use match_js::JsCore;
use std::io::{self, BufRead, Read, Write};

fn argument(input: &mut impl Read, len: usize) -> io::Result<String> {
    let mut bytes = vec![0; len];
    input.read_exact(&mut bytes)?;
    String::from_utf8(bytes).map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "an argument is not UTF-8"))
}

fn run(core: &mut Option<JsCore>, op: &str, a: &str, b: &str) -> Result<String, String> {
    if op == "boot" {
        *core = JsCore::new(b, a);
        return if core.is_some() { Ok(String::new()) } else { Err("the bundle did not start (it threw, ran out of time or memory, or has another id)".into()) };
    }
    let core = core.as_mut().ok_or("no session")?;
    let answer = match op {
        "config" => core.set_config(a, b).map(|()| String::new()),
        "update" => core.update(a).map(|()| String::new()),
        "event" => core.event(a).map(|()| String::new()),
        "tap" => if core.tap(a, b) { Ok(String::new()) } else { Err("not handled".into()) },
        "screen" => Ok(core.screen_json(a)),
        "commands" => Ok(core.commands_json()),
        _ => Err(format!("unknown operation {op}")),
    };
    if core.faulted() { return Err("the bundle threw, or ran out of time or memory".into()); }
    answer
}

fn main() -> io::Result<()> {
    let mut input = io::stdin().lock();
    let mut out = io::BufWriter::new(io::stdout().lock());
    let mut core = None;
    let mut header = String::new();
    loop {
        header.clear();
        if input.read_line(&mut header)? == 0 { break; }
        let mut parts = header.split_whitespace();
        let op = parts.next().unwrap_or("").to_owned();
        let mut len = || parts.next().and_then(|n| n.parse::<usize>().ok()).filter(|n| *n <= 16 << 20)
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "bad header"));
        let (la, lb) = (len()?, len()?);
        let (a, b) = (argument(&mut input, la)?, argument(&mut input, lb)?);
        let (ok, text) = match run(&mut core, &op, &a, &b) { Ok(t) => (1, t), Err(t) => (0, t) };
        writeln!(out, "{ok} {}", text.len())?;
        out.write_all(text.as_bytes())?;
    }
    out.flush()
}
