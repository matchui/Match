// Batch scaffolder for Match UI screens (`match-dev.mjs batch-new`).
// Generates self-registering rust/nav-core/src/<id>.rs + Tests/match-fixtures/<id>.json
// with zero central files to edit (rust/nav-core/build.rs discovers crate::match_screen!).

import fs from 'node:fs'
import path from 'node:path'

function toPascal(id) {
  return id.split('_').filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join('')
}

function toCamel(id) {
  const p = toPascal(id)
  return p ? p[0].toLowerCase() + p.slice(1) : ''
}

function sanitizeId(id) {
  if (!/^[a-z][a-z0-9_]*$/.test(id)) {
    throw new Error(`Invalid screen id "${id}" (use lowercase snake_case: a-z, 0-9, _)`)
  }
  return id
}

function rustTemplate(spec) {
  const id = sanitizeId(spec.id)
  const pascal = toPascal(id)
  const session = `${pascal}Session`
  const titleKey = spec.titleKey || 'common.ok'
  const facts = spec.facts && spec.facts.length
    ? spec.facts
    : [
        { field: 'ready', key: 'ready', type: 'flag', doc: 'true when content is loaded' },
        { field: 'title', key: 'title', type: 'str', doc: 'optional display title' },
      ]
  const taps = spec.taps && spec.taps.length
    ? spec.taps
    : [{ name: `${id}_primary`, args: [], doc: 'primary action' }]
  const commands = spec.commands && spec.commands.length
    ? spec.commands
    : [{ name: `${id}_done`, fields: [], doc: 'complete flow' }]
  const slots = spec.slots || []

  const structFields = facts.map((f) => {
    const ty = f.type === 'flag' ? 'bool' : f.type === 'num' ? 'f64' : f.type === 'count' ? 'u32' : 'String'
    return `    pub ${f.field}: ${ty},`
  }).join('\n')

  const factEntries = facts.map((f) => {
    const key = f.key || toCamel(f.field)
    const setter = f.type === 'flag'
      ? `FactSet::Flag(|f, v| f.${f.field} = v)`
      : f.type === 'num'
        ? `FactSet::Num(|f, v| f.${f.field} = v)`
        : f.type === 'count'
          ? `FactSet::Count(|f, v| f.${f.field} = v)`
          : `FactSet::Text(|f, v| { f.${f.field} = v; Ok(()) })`
    return `    Fact { key: "${key}", set: ${setter}, doc: "${(f.doc || '').replace(/"/g, '\\"')}" },`
  }).join('\n')

  const tapEntries = taps.map((t) => {
    const args = (t.args || []).map((a) => `"${a}"`).join(', ')
    return `    Name::new("${t.name}", &[${args}], "${(t.doc || '').replace(/"/g, '\\"')}"),`
  }).join('\n')

  const cmdEntries = commands.map((c) => {
    const fields = (c.fields || []).map((a) => `"${a}"`).join(', ')
    return `    Name::new("${c.name}", &[${fields}], "${(c.doc || '').replace(/"/g, '\\"')}"),`
  }).join('\n')

  const slotEntries = slots.map((s) => `"${s}"`).join(', ')
  const primaryTap = taps[0].name
  const primaryCmd = commands[0].name
  const hasReady = facts.some((f) => f.field === 'ready' && f.type === 'flag')

  return `//! ${spec.doc || `${pascal} (Match core + UI).`}

use alloc::string::String;
use alloc::vec;
use alloc::vec::Vec;

use crate::schema::{read_facts, Fact, FactSet, Name};
use crate::ui::{Button, Cmd, Node, Screen, Text, Tone};

#[derive(Clone, Debug, Default)]
pub struct Facts {
${structFields}
}

pub const FACTS: &[Fact<Facts>] = &[
${factEntries}
];

pub const TAPS: &[Name] = &[
${tapEntries}
];

pub const COMMANDS: &[Name] = &[
${cmdEntries}
];

pub const SLOTS: &[&str] = &[${slotEntries}];

#[derive(Default)]
pub struct ${session} {
    pub facts: Facts,
    commands: Vec<Cmd>,
}

impl ${session} {
    pub fn new() -> Self { Self::default() }

    pub fn update(&mut self, facts_json: &str) -> Result<(), String> {
        self.facts = read_facts(FACTS, facts_json)?;
        Ok(())
    }

    pub fn tap(&mut self, action: &str, _arg: &str) -> bool {
        match action {
            "${primaryTap}" => {
                self.commands.push(Cmd { name: "${primaryCmd}", fields: vec![] });
                true
            }
            _ => false,
        }
    }

    pub fn commands_json(&self) -> String {
        crate::ui::commands_json(&self.commands)
    }

    pub fn clear_commands(&mut self) { self.commands.clear(); }

    pub fn screen(&self) -> Screen {
        let mut body = vec![
            Node::Text(Text::key("${titleKey}", "title")),
        ];
        ${hasReady ? `if !self.facts.ready {
            body.push(Node::Card {
                id: "empty",
                tone: None,
                action: None,
                c: vec![Node::Text(Text::key("common.loading", "sub").tone(Tone::Dim))],
            });
            return Screen { lead: None, peek: vec![], body, foot: vec![] };
        }` : ''}
        body.push(Node::Card {
            id: "main",
            tone: None,
            action: None,
            c: vec![
                Node::Text(Text::key("${titleKey}", "body")),
            ],
        });
        let primary = Button::new("${primaryTap}", "primary")
            .label(Text::key("common.continue", "button"));
        Screen { lead: None, peek: vec![], body, foot: vec![Node::Button(primary)] }
    }

    pub fn screen_json(&self) -> String { self.screen().to_json() }
}

// --- Match screen registration (rust/nav-core/build.rs finds the macro) ---

crate::match_screen! {
    id: "${id}",
    session: ${session},
    screen: screen_json,
}
`
}

function fixtureTemplate(spec) {
  const cases = spec.cases && spec.cases.length
    ? spec.cases
    : [
        { name: 'loading', facts: { ready: false, title: '' } },
        { name: 'ready', facts: { ready: true, title: toPascal(spec.id) } },
      ]
  return JSON.stringify({ cases }, null, 2) + '\n'
}

/**
 * Scaffold one or more Match UI screens in batch.
 * specs: [{ id, doc?, titleKey?, facts?, taps?, commands?, slots?, cases? }]
 */
export function scaffoldBatch(root, specs, { force = false } = {}) {
  const created = []
  const skipped = []
  for (const raw of specs) {
    const spec = typeof raw === 'string' ? { id: raw } : raw
    const id = sanitizeId(spec.id)
    const flatRsPath = path.join(root, 'rust/nav-core/src', `${id}.rs`)
    const dirRsPath = path.join(root, 'rust/nav-core/src', id, 'mod.rs')
    const rsPath = fs.existsSync(dirRsPath) ? dirRsPath : flatRsPath
    const fxPath = path.join(root, 'Tests/match-fixtures', `${id}.json`)

    if (!force && fs.existsSync(rsPath)) {
      skipped.push(path.relative(root, rsPath))
    } else {
      fs.writeFileSync(rsPath, rustTemplate(spec))
      created.push(path.relative(root, rsPath))
    }

    if (!force && fs.existsSync(fxPath)) {
      skipped.push(path.relative(root, fxPath))
    } else {
      fs.writeFileSync(fxPath, fixtureTemplate(spec))
      created.push(path.relative(root, fxPath))
    }
  }
  return { created, skipped }
}
