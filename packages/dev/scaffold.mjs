// Batch scaffolder for Match UI screens (`match-dev.mjs batch-new`).
// Generates a Match JSX screen (<screens>/<id>/index.tsx), its self-registering
// schema rust/nav-core/src/<id>.rs (rust/nav-core/build.rs discovers
// crate::match_jsx_screen!) and Tests/match-fixtures/<id>.json, with zero
// central files to edit.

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

  const needsString = facts.some((f) => !['flag', 'num', 'count'].includes(f.type))

  return `//! ${spec.doc || `${pascal}: schema for the Match JSX screen \`${id}\`.`}

${needsString ? 'use alloc::string::String;\n\n' : ''}use crate::schema::{Fact, FactSet, Name};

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

crate::match_jsx_screen! {
    id: "${id}",
}
`
}

function jsxTemplate(spec) {
  const id = sanitizeId(spec.id)
  const pascal = toPascal(id)
  const titleKey = spec.titleKey || 'common.title'
  const tap = spec.taps && spec.taps.length ? spec.taps[0].name : `${id}_primary`
  const cmd = spec.commands && spec.commands.length ? spec.commands[0].name : `${id}_done`
  return `// Match JSX bundle for \`${id}\`; its schema is rust/nav-core/src/${id}.rs.

import { createMatchBundle, emitCommand, keyText, useAction } from 'match-jsx';
import { Button, Card, Screen, Text } from 'match-jsx/components';

export interface ${pascal}Facts {
  ready?: boolean;
  title?: string;
}

function ${pascal}({ facts }: { facts: ${pascal}Facts }) {
  useAction('${tap}', () => emitCommand('${cmd}'));
  if (!facts.ready) {
    return (
      <Screen>
        <Text k="${titleKey}" style="title" />
        <Text k="common.loading" style="sub" tone="dim" />
      </Screen>
    );
  }
  return (
    <Screen foot={[<Button action="${tap}" style="primary" fill label={keyText('common.continue_button', 'button')} />]}>
      <Text k="${titleKey}" style="title" />
      <Card id="main">
        <Text k="${titleKey}" style="body" />
      </Card>
    </Screen>
  );
}

export default createMatchBundle<${pascal}Facts>({
  id: '${id}',
  version: '1.0.0',
  render: ({ facts }) => <${pascal} facts={facts} />,
});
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
 * screensDir: where the JSX screens live (match.config.json "screens").
 */
export function scaffoldBatch(root, specs, { force = false, screensDir = path.join(root, 'match-screens/screens') } = {}) {
  const created = []
  const skipped = []
  for (const raw of specs) {
    const spec = typeof raw === 'string' ? { id: raw } : raw
    const id = sanitizeId(spec.id)
    const flatRsPath = path.join(root, 'rust/nav-core/src', `${id}.rs`)
    const dirRsPath = path.join(root, 'rust/nav-core/src', id, 'mod.rs')
    const rsPath = fs.existsSync(dirRsPath) ? dirRsPath : flatRsPath
    const fxPath = path.join(root, 'Tests/match-fixtures', `${id}.json`)
    const jsxPath = path.join(screensDir, id, 'index.tsx')

    if (!force && fs.existsSync(jsxPath)) {
      skipped.push(path.relative(root, jsxPath))
    } else {
      fs.mkdirSync(path.dirname(jsxPath), { recursive: true })
      fs.writeFileSync(jsxPath, jsxTemplate(spec))
      created.push(path.relative(root, jsxPath))
    }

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
