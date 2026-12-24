//! A small model checker for protocols that random tests keep missing: an upload queue, a sync, a handshake.
//!
//! Describe the protocol as a [`Model`]: its first states, what may happen in a state, and what that does.
//! [`explore`] then visits EVERY state that can be reached, breadth first, and gives back
//!
//! - the shortest list of steps to a state that breaks a rule ([`Model::check`]);
//! - a failure when there are more states than the limit you gave: a search that was cut short never passes;
//! - a [`Graph`], which answers two more questions:
//!   [`Graph::always_reaches`]: from every state, can `goal` still be reached with `helpful` steps only?
//!   [`Graph::cover`]: a small set of traces that together contain every kind of step, to replay on the real code.
//!
//! ```
//! use match_check::{explore, Model};
//!
//! /// A counter two people add to, up to three.
//! struct Counter;
//! impl Model for Counter {
//!     type State = u8;
//!     type Action = &'static str;
//!     fn initial(&self) -> Vec<u8> { vec![0] }
//!     fn actions(&self, s: &u8, out: &mut Vec<&'static str>) { if *s < 3 { out.push("add") } }
//!     fn next(&self, s: &u8, _: &&'static str) -> u8 { s + 1 }
//!     fn check(&self, s: &u8) -> Result<(), String> {
//!         if *s <= 3 { Ok(()) } else { Err("the counter stops at three".into()) }
//!     }
//!     fn goal(&self, s: &u8) -> bool { *s == 3 }
//! }
//! let graph = explore(&Counter, 100).unwrap();
//! assert_eq!(graph.states(), 4);
//! graph.always_reaches().unwrap();
//! ```
//!
//! Use it from a test, as a dev-dependency. A proof is only about the model: replay the traces of
//! `cover` on the real code, or the two drift apart. And see each rule fail once: switch a protection
//! off in the model and check that `explore` finds the hole.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fmt::{self, Debug, Display};
use std::hash::{Hash, Hasher};

pub trait Model {
    type State: Clone + Eq + Hash + Debug;
    type Action: Clone + Debug;

    fn initial(&self) -> Vec<Self::State>;
    /// Everything that may happen in `state`. Bounds (at most two crashes) belong in the state.
    fn actions(&self, state: &Self::State, out: &mut Vec<Self::Action>);
    /// What `action` does. Must give the same answer every time.
    fn next(&self, state: &Self::State, action: &Self::Action) -> Self::State;
    /// The rules every reachable state keeps; `Err` names the broken one.
    fn check(&self, state: &Self::State) -> Result<(), String>;
    /// Where the protocol should be able to end, for [`Graph::always_reaches`].
    fn goal(&self, _state: &Self::State) -> bool {
        true
    }
    /// Whether `action` may be counted on to happen. A crash or a lost reply may not, or liveness would
    /// be proven with the help of a failure.
    fn helpful(&self, _state: &Self::State, _action: &Self::Action) -> bool {
        true
    }
    /// The name of this kind of step, for [`Graph::cover`]: steps with one name count as the same.
    fn kind(&self, _state: &Self::State, action: &Self::Action) -> String {
        format!("{action:?}")
    }
}

/// Steps from an initial state, each with the state it led to.
pub struct Trace<M: Model> {
    pub start: M::State,
    pub steps: Vec<(M::Action, M::State)>,
}

impl<M: Model> Trace<M> {
    pub fn last(&self) -> &M::State {
        self.steps.last().map_or(&self.start, |(_, state)| state)
    }
}

impl<M: Model> Display for Trace<M> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        for (i, (action, _)) in self.steps.iter().enumerate() {
            writeln!(f, "  {:>2}. {action:?}", i + 1)?;
        }
        write!(f, "  then: {:?}", self.last())
    }
}

pub enum Failure<M: Model> {
    /// A rule is broken; no shorter trace breaks any rule.
    Broken { rule: String, trace: Trace<M>, states: usize },
    /// From the end of the trace the goal cannot be reached with helpful steps any more.
    Stuck { trace: Trace<M>, stuck: usize, states: usize },
    /// More states than the limit: nothing is proven.
    TooBig { limit: usize },
}

impl<M: Model> Display for Failure<M> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Failure::Broken { rule, trace, states } => {
                write!(f, "broken: {rule}\n{} steps, the fewest that do it ({states} states seen):\n{trace}", trace.steps.len())
            }
            Failure::Stuck { trace, stuck, states } => {
                write!(f, "stuck: the goal is out of reach from {stuck} of {states} states, first after:\n{trace}")
            }
            Failure::TooBig { limit } => write!(f, "too big: more than {limit} states, so nothing is proven. Lower the model's bounds or raise the limit"),
        }
    }
}

impl<M: Model> Debug for Failure<M> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{self}")
    }
}

/// Every reachable state of a model that kept its rules.
pub struct Graph<'m, M: Model> {
    model: &'m M,
    states: Vec<M::State>,
    /// The state each one was first reached from; an initial state is its own.
    parent: Vec<u32>,
    transitions: usize,
}

/// Visits every state reachable from the initial ones, breadth first, so the first broken rule comes
/// with a shortest trace. At most `limit` states: one more is a failure, never a pass.
pub fn explore<M: Model>(model: &M, limit: usize) -> Result<Graph<'_, M>, Failure<M>> {
    let mut graph = Graph { model, states: Vec::new(), parent: Vec::new(), transitions: 0 };
    let mut index = Index::new();
    for state in model.initial() {
        graph.add(&mut index, state, None, limit)?;
    }
    let (mut at, mut actions) = (0, Vec::new());
    while at < graph.states.len() {
        actions.clear();
        model.actions(&graph.states[at], &mut actions);
        for action in &actions {
            graph.transitions += 1;
            let next = model.next(&graph.states[at], action);
            graph.add(&mut index, next, Some(at), limit)?;
        }
        at += 1;
    }
    Ok(graph)
}

impl<'m, M: Model> Graph<'m, M> {
    pub fn states(&self) -> usize {
        self.states.len()
    }

    pub fn transitions(&self) -> usize {
        self.transitions
    }

    /// From every state, `goal` can be reached by `helpful` steps alone. `Err` is a shortest trace to a
    /// state from which it cannot.
    pub fn always_reaches(&self) -> Result<(), Failure<M>> {
        let near = self.steps_to_goal();
        let stuck = near.iter().filter(|n| n.is_none()).count();
        match near.iter().position(|n| n.is_none()) {
            None => Ok(()),
            // States are in breadth-first order: the first one has a shortest trace.
            Some(at) => Err(Failure::Stuck { trace: self.trace(at), stuck, states: self.states.len() }),
        }
    }

    /// Traces that together contain every kind of step ([`Model::kind`]), each led on to the goal by
    /// helpful steps when it can be reached. Shortest ways first found, no trace that adds nothing.
    /// The same model gives the same traces.
    pub fn cover(&self) -> Vec<Trace<M>> {
        let mut first: HashMap<String, usize> = HashMap::new();
        let mut found: Vec<(usize, M::Action)> = Vec::new();
        self.each_edge(|from, action, _| {
            first.entry(self.model.kind(&self.states[from], action)).or_insert_with(|| {
                found.push((from, action.clone()));
                found.len() - 1
            });
        });
        let near = self.steps_to_goal();
        let index = self.index();
        let mut traces: Vec<(Trace<M>, HashSet<String>)> = found
            .into_iter()
            .map(|(from, action)| {
                let mut trace = self.trace(from);
                let state = self.model.next(&self.states[from], &action);
                trace.steps.push((action, state));
                self.lead_to_goal(&mut trace, &near, &index);
                let mut kinds = HashSet::new();
                let mut before = &trace.start;
                for (action, after) in &trace.steps {
                    kinds.insert(self.model.kind(before, action));
                    before = after;
                }
                (trace, kinds)
            })
            .collect();
        // The traces that hold the most kinds first, so the short ones mostly add nothing.
        traces.sort_by_key(|(_, kinds)| std::cmp::Reverse(kinds.len()));
        let mut covered = HashSet::new();
        traces.retain(|(_, kinds)| {
            let adds = kinds.iter().any(|k| !covered.contains(k));
            covered.extend(kinds.iter().cloned());
            adds
        });
        traces.into_iter().map(|(trace, _)| trace).collect()
    }

    /// Every kind of step the model can take, sorted.
    pub fn kinds(&self) -> Vec<String> {
        let mut kinds = HashSet::new();
        self.each_edge(|from, action, _| {
            kinds.insert(self.model.kind(&self.states[from], action));
        });
        let mut kinds: Vec<String> = kinds.into_iter().collect();
        kinds.sort();
        kinds
    }

    fn add(&mut self, index: &mut Index, state: M::State, parent: Option<usize>, limit: usize) -> Result<(), Failure<M>> {
        let hash = hash_of(&state);
        if index.find(hash, |i| self.states[i] == state).is_some() {
            return Ok(());
        }
        let at = self.states.len();
        if at == limit {
            return Err(Failure::TooBig { limit });
        }
        let checked = self.model.check(&state);
        self.states.push(state);
        self.parent.push(parent.unwrap_or(at) as u32);
        index.insert(hash, at);
        checked.map_err(|rule| Failure::Broken { rule, trace: self.trace(at), states: self.states.len() })
    }

    fn trace(&self, at: usize) -> Trace<M> {
        let mut path = vec![at];
        while self.parent[path[path.len() - 1]] as usize != path[path.len() - 1] {
            path.push(self.parent[path[path.len() - 1]] as usize);
        }
        path.reverse();
        let mut actions = Vec::new();
        let steps = path
            .windows(2)
            .map(|w| {
                actions.clear();
                self.model.actions(&self.states[w[0]], &mut actions);
                let action = actions.iter().find(|a| self.model.next(&self.states[w[0]], a) == self.states[w[1]]);
                (action.expect("next must give the same answer every time").clone(), self.states[w[1]].clone())
            })
            .collect();
        Trace { start: self.states[path[0]].clone(), steps }
    }

    fn each_edge(&self, mut visit: impl FnMut(usize, &M::Action, M::State)) {
        let mut actions = Vec::new();
        for (from, state) in self.states.iter().enumerate() {
            actions.clear();
            self.model.actions(state, &mut actions);
            for action in &actions {
                visit(from, action, self.model.next(state, action));
            }
        }
    }

    fn index(&self) -> Index {
        let mut index = Index::new();
        for (at, state) in self.states.iter().enumerate() {
            index.insert(hash_of(state), at);
        }
        index
    }

    fn find(&self, index: &Index, state: &M::State) -> usize {
        index.find(hash_of(state), |i| self.states[i] == *state).expect("every next state was visited")
    }

    /// How many helpful steps each state is from the goal; None when it is out of reach.
    fn steps_to_goal(&self) -> Vec<Option<u32>> {
        let index = self.index();
        // The helpful edges, backwards: who leads here.
        let mut edges: Vec<(u32, u32)> = Vec::new();
        self.each_edge(|from, action, next| {
            if self.model.helpful(&self.states[from], action) {
                edges.push((self.find(&index, &next) as u32, from as u32));
            }
        });
        edges.sort_unstable();
        let mut near: Vec<Option<u32>> = self.states.iter().map(|s| self.model.goal(s).then_some(0)).collect();
        let mut queue: VecDeque<usize> = (0..near.len()).filter(|&i| near[i].is_some()).collect();
        while let Some(at) = queue.pop_front() {
            let from = edges.partition_point(|e| (e.0 as usize) < at);
            for &(_, before) in edges[from..].iter().take_while(|e| e.0 as usize == at) {
                if near[before as usize].is_none() {
                    near[before as usize] = near[at].map(|n| n + 1);
                    queue.push_back(before as usize);
                }
            }
        }
        near
    }

    fn lead_to_goal(&self, trace: &mut Trace<M>, near: &[Option<u32>], index: &Index) {
        let mut actions = Vec::new();
        while let Some(left) = near[self.find(index, trace.last())].filter(|n| *n > 0) {
            let state = trace.last().clone();
            actions.clear();
            self.model.actions(&state, &mut actions);
            let step = actions.drain(..).filter(|a| self.model.helpful(&state, a)).find_map(|a| {
                let next = self.model.next(&state, &a);
                (near[self.find(index, &next)] == Some(left - 1)).then_some((a, next))
            });
            trace.steps.push(step.expect("a state this near the goal has a step nearer"));
        }
    }
}

/// The states by hash, so each is kept once: open addressing over positions in `Graph::states`.
struct Index {
    slots: Vec<(u32, u32)>, // the high half of the hash, the position + 1; 0 is empty
    used: usize,
}

impl Index {
    fn new() -> Self {
        Index { slots: vec![(0, 0); 1 << 10], used: 0 }
    }

    fn find(&self, hash: u64, same: impl Fn(usize) -> bool) -> Option<usize> {
        let mask = self.slots.len() - 1;
        let mut slot = hash as usize & mask;
        while self.slots[slot].1 != 0 {
            let (tag, at) = self.slots[slot];
            if tag == (hash >> 32) as u32 && same(at as usize - 1) {
                return Some(at as usize - 1);
            }
            slot = (slot + 1) & mask;
        }
        None
    }

    fn insert(&mut self, hash: u64, at: usize) {
        // The low bits pick the slot and only the high half is kept, so growing works while a table has
        // at most 2^32 slots: the kept half goes into the slot number below.
        if (self.used + 1) * 2 > self.slots.len() {
            let old = std::mem::take(&mut self.slots);
            self.slots = vec![(0, 0); old.len() * 2];
            for entry in old.into_iter().filter(|e| e.1 != 0) {
                self.place(entry);
            }
        }
        self.place(((hash >> 32) as u32, at as u32 + 1));
        self.used += 1;
    }

    fn place(&mut self, entry: (u32, u32)) {
        let mask = self.slots.len() - 1;
        let mut slot = entry.0 as usize & mask;
        while self.slots[slot].1 != 0 {
            slot = (slot + 1) & mask;
        }
        self.slots[slot] = entry;
    }
}

fn hash_of<S: Hash>(state: &S) -> u64 {
    let mut hasher = Mixer(0);
    state.hash(&mut hasher);
    let h = hasher.0;
    // Both halves the same well-mixed value: Index keeps one of them.
    let h = (h ^ (h >> 32)).wrapping_mul(0x9e37_79b9_7f4a_7c15) >> 32;
    h << 32 | h
}

/// A fast hash (no attacker here): the standard one is most of the run time of a debug build.
struct Mixer(u64);

impl Hasher for Mixer {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for chunk in bytes.chunks(8) {
            let mut word = [0; 8];
            word[..chunk.len()].copy_from_slice(chunk);
            self.write_u64(u64::from_le_bytes(word));
        }
    }
    fn write_u8(&mut self, n: u8) {
        self.write_u64(n as u64);
    }
    fn write_u32(&mut self, n: u32) {
        self.write_u64(n as u64);
    }
    fn write_usize(&mut self, n: usize) {
        self.write_u64(n as u64);
    }
    fn write_u64(&mut self, n: u64) {
        self.0 = (self.0.rotate_left(5) ^ n).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
}
