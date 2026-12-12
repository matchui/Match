// Scaffold a JSX screen, its shared schema declarations and render fixtures.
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
  if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(id)) {
    throw new Error(`Invalid screen id "${id}" (use lowercase snake_case: a-z, 0-9, _)`)
  }
  return id
}

function declareScreen(schema, spec) {
  const id = sanitizeId(spec.id)
  const prefix = toCamel(id)
  if (schema.screens.some(s => s.id === id)) return false
  if (schema[prefix + 'Facts'] || ['host', 'cockpit', 'radio'].includes(prefix)) {
    throw new Error('Reserved or duplicate screen prefix: ' + prefix)
  }
  const facts = spec.facts?.length ? spec.facts : [
    { key: 'ready', type: 'flag', doc: 'content is loaded' },
    { key: 'title', type: 'text', doc: 'optional display title' },
  ]
  const taps = spec.taps?.length ? spec.taps : [{ name: id + '_primary', doc: 'primary action' }]
  const commands = spec.commands?.length ? spec.commands : [{ name: id + '_done', doc: 'complete flow' }]
  schema.screens.push({ id, prefix })
  schema.screens.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  schema[prefix + 'Facts'] = facts.map(f => ({
    key: f.key || toCamel(f.field), type: f.type === 'str' ? 'text' : f.type, doc: f.doc || '',
  }))
  const actions = rows => rows.map(r => ({ name: r.name, fields: r.fields || r.args || [], doc: r.doc || '' }))
  schema[prefix + 'Taps'] = actions(taps)
  schema[prefix + 'Commands'] = actions(commands)
  schema[prefix + 'Slots'] = spec.slots || []
  return true
}

// Keep the native sections in place and the screen sections in registry order.
// The canonical format puts one declaration per line and nested records inline.
function formatSchema(schema) {
  const keys = schema.screens.flatMap(({ prefix }) =>
    ['Facts', 'Taps', 'Events', 'Commands', 'Parts', 'Slots', 'Config']
      .map(s => prefix + s).filter(k => Object.hasOwn(schema, k)))
  const screenKeys = new Set(keys)
  const order = [...Object.keys(schema).filter(k => !screenKeys.has(k)), ...keys]
  const lines = order.map(k => {
    const v = schema[k]
    const multi = Array.isArray(v) && !['args', 'common', 'choiceItem', 'sheet', 'dialog'].includes(k)
      && !k.endsWith('Parts') && !k.endsWith('Slots')
    const value = multi ? '[' + v.map(row => '\n  ' + JSON.stringify(row)).join(',') + '\n]' : JSON.stringify(v)
    return JSON.stringify(k) + ':' + value
  })
  return '{\n' + lines.join(',\n') + '\n}\n'
}

function jsxTemplate(spec) {
  const id = sanitizeId(spec.id)
  const pascal = toPascal(id)
  const titleKey = spec.titleKey || 'common.title'
  const tap = spec.taps && spec.taps.length ? spec.taps[0].name : `${id}_primary`
  const cmd = spec.commands && spec.commands.length ? spec.commands[0].name : `${id}_done`
  return `// Match JSX bundle for \`${id}\`; its contract lives in the shared Match schema.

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
export function scaffoldBatch(root, specs, { force = false, screensDir = path.join(root, 'match-screens/screens'), schemaPath = path.join(root, 'Shared/match-ui-schema.json') } = {}) {
  const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'))
  let changed = false
  const created = []
  const skipped = []
  for (const raw of specs) {
    const spec = typeof raw === 'string' ? { id: raw } : raw
    const id = sanitizeId(spec.id)
    if (declareScreen(schema, spec)) changed = true
    const fxPath = path.join(root, 'Tests/match-fixtures', `${id}.json`)
    const jsxPath = path.join(screensDir, id, 'index.tsx')

    if (!force && fs.existsSync(jsxPath)) {
      skipped.push(path.relative(root, jsxPath))
    } else {
      fs.mkdirSync(path.dirname(jsxPath), { recursive: true })
      fs.writeFileSync(jsxPath, jsxTemplate(spec))
      created.push(path.relative(root, jsxPath))
    }

    if (!force && fs.existsSync(fxPath)) {
      skipped.push(path.relative(root, fxPath))
    } else {
      fs.mkdirSync(path.dirname(fxPath), { recursive: true })
      fs.writeFileSync(fxPath, fixtureTemplate(spec))
      created.push(path.relative(root, fxPath))
    }
  }
  if (changed) {
    fs.writeFileSync(schemaPath, formatSchema(schema))
    created.push(path.relative(root, schemaPath))
  }
  return { created, skipped }
}
