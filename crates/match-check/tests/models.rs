//! The checker on small models with a known answer: the ones that must pass, and the ones that must fail.

use match_check::{explore, Failure, Model};

/// Two people press "+1" on a shared counter: each reads it, then writes what they read plus one.
struct Presses {
    /// One press at a time.
    lock: bool,
}

#[derive(Clone, PartialEq, Eq, Hash, Debug)]
struct Counter {
    value: u8,
    read: [Option<u8>; 2],
    done: [bool; 2],
}

#[derive(Clone, Debug)]
enum Press {
    Read(usize),
    Write(usize),
}

impl Model for Presses {
    type State = Counter;
    type Action = Press;
    fn initial(&self) -> Vec<Counter> {
        vec![Counter { value: 0, read: [None; 2], done: [false; 2] }]
    }
    fn actions(&self, s: &Counter, out: &mut Vec<Press>) {
        for who in 0..2 {
            let locked = self.lock && s.read[1 - who].is_some();
            if !s.done[who] && s.read[who].is_none() && !locked {
                out.push(Press::Read(who));
            }
            if s.read[who].is_some() {
                out.push(Press::Write(who));
            }
        }
    }
    fn next(&self, s: &Counter, a: &Press) -> Counter {
        let mut s = s.clone();
        match *a {
            Press::Read(who) => s.read[who] = Some(s.value),
            Press::Write(who) => {
                s.value = s.read[who].take().unwrap() + 1;
                s.done[who] = true;
            }
        }
        s
    }
    fn check(&self, s: &Counter) -> Result<(), String> {
        if s.done == [true; 2] && s.value != 2 {
            return Err("two presses count two".into());
        }
        Ok(())
    }
    fn goal(&self, s: &Counter) -> bool {
        s.done == [true; 2]
    }
    fn kind(&self, _: &Counter, a: &Press) -> String {
        match a {
            Press::Read(_) => "read".into(),
            Press::Write(_) => "write".into(),
        }
    }
}

#[test]
fn a_lost_update_is_found_with_the_shortest_trace() {
    let Err(Failure::Broken { rule, trace, .. }) = explore(&Presses { lock: false }, 1000) else { panic!("missed it") };
    assert_eq!(rule, "two presses count two");
    let steps: Vec<String> = trace.steps.iter().map(|(a, _)| format!("{a:?}")).collect();
    assert_eq!(steps, ["Read(0)", "Read(1)", "Write(0)", "Write(1)"]);
    assert_eq!(trace.last().value, 1);
}

#[test]
fn with_a_lock_every_state_keeps_the_rule_and_reaches_the_end() {
    let model = Presses { lock: true };
    let graph = explore(&model, 1000).unwrap();
    // Start; one read; one done; the other reads; both done: 1 + 2 + 2 + 2 + 1.
    assert_eq!((graph.states(), graph.transitions()), (8, 8));
    graph.always_reaches().unwrap();
}

/// A walk along a line of `len` places; `trap` can be entered and never left. Slips are not helpful.
struct Line {
    len: u32,
    trap: Option<u32>,
    only_by_slip: bool,
    breaks_at: u32,
}

#[derive(Clone, Debug, PartialEq)]
enum Step {
    On,
    Back,
    Slip,
}

impl Model for Line {
    type State = u32;
    type Action = Step;
    fn initial(&self) -> Vec<u32> {
        vec![0]
    }
    fn actions(&self, s: &u32, out: &mut Vec<Step>) {
        if Some(*s) == self.trap {
            return;
        }
        if *s + 1 < self.len {
            out.push(if self.only_by_slip { Step::Slip } else { Step::On });
        }
        if *s > 0 {
            out.push(Step::Back);
        }
    }
    fn next(&self, s: &u32, a: &Step) -> u32 {
        if *a == Step::Back { s - 1 } else { s + 1 }
    }
    fn check(&self, s: &u32) -> Result<(), String> {
        if *s == self.breaks_at { Err("off the edge".into()) } else { Ok(()) }
    }
    fn goal(&self, s: &u32) -> bool {
        *s + 1 == self.len
    }
    fn helpful(&self, _: &u32, a: &Step) -> bool {
        *a != Step::Slip
    }
}

const LINE: Line = Line { len: 5000, trap: None, only_by_slip: false, breaks_at: u32::MAX };

#[test]
fn every_state_is_visited_once_however_many_there_are() {
    let graph = explore(&LINE, 5000).unwrap();
    assert_eq!(graph.states(), 5000);
    graph.always_reaches().unwrap();
}

#[test]
fn a_search_that_hits_its_limit_fails() {
    assert!(matches!(explore(&LINE, 4999), Err(Failure::TooBig { limit: 4999 })));
    // And a broken rule beyond the limit is not reported as a pass either.
    assert!(matches!(explore(&Line { breaks_at: 4000, ..LINE }, 100), Err(Failure::TooBig { .. })));
}

#[test]
fn a_broken_first_state_has_an_empty_trace() {
    let Err(Failure::Broken { trace, .. }) = explore(&Line { breaks_at: 0, ..LINE }, 10) else { panic!() };
    assert!(trace.steps.is_empty());
}

#[test]
fn a_dead_end_is_reported_with_the_way_into_it() {
    let model = Line { len: 9, trap: Some(3), ..LINE };
    let graph = explore(&model, 100).unwrap();
    let Err(Failure::Stuck { stuck, states, .. }) = graph.always_reaches() else { panic!("missed it") };
    assert_eq!((stuck, states), (4, 4));
}

#[test]
fn a_goal_reached_only_by_an_accident_does_not_count() {
    let model = Line { len: 3, only_by_slip: true, ..LINE };
    let graph = explore(&model, 100).unwrap();
    let Err(Failure::Stuck { trace, stuck, .. }) = graph.always_reaches() else { panic!("missed it") };
    assert_eq!((trace.steps.len(), stuck), (0, 2));
}

#[test]
fn the_cover_holds_every_kind_and_ends_at_the_goal() {
    let model = Presses { lock: true };
    let graph = explore(&model, 1000).unwrap();
    let traces = graph.cover();
    assert_eq!(graph.kinds(), ["read", "write"]);
    assert_eq!(traces.len(), 1, "one full run has both kinds");
    assert_eq!(traces[0].steps.len(), 4);
    assert!(model.goal(traces[0].last()));

    let line = Line { len: 4, ..LINE };
    let graph = explore(&line, 100).unwrap();
    let traces = graph.cover();
    let used: Vec<String> = traces.iter().flat_map(|t| t.steps.iter().map(|(a, _)| format!("{a:?}"))).collect();
    assert!(used.contains(&"On".into()) && used.contains(&"Back".into()));
    assert!(traces.iter().all(|t| line.goal(t.last())));
}
