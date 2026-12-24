// Match wire checks shared by every app that hosts Match JSX bundles.
//
// - runScreens(): loads each compiled bundle and renders it with default facts across its parts,
//   and with every case of <fixturesDir>/<id>.json (config, facts, the case's part, then its taps,
//   as jsx-dump.mjs replays them), calling onScreen for every rendered screen.
// - parseMatchSchema() / makeDecoder(): read the Swift file codegen/build.mjs generates
//   (MatchSchema.swift) - enums, structs, CodingKeys and the hand-written init(from:) decoders -
//   and decode a screen exactly as Swift's JSONDecoder would, so a check built on it cannot drift
//   from the iOS decoder. A decode failure there is a blank screen on device.
// - validateBundles(): both together; returns [{ rule, where, message }].
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const MAX_ERRORS_PER_SCREEN = 20;

export class SchemaError extends Error {}

function parseCodingKeys(body) {
  // enum Keys: String, CodingKey { case a, b = "x" }  (one line or several)
  const out = new Map();
  for (const m of body.matchAll(/enum\s+(\w+)\s*:\s*String,\s*CodingKey\s*\{([^}]*)\}/g)) {
    const keys = new Map();
    for (const line of m[2].split('\n')) {
      const c = line.match(/^\s*case\s+(.+?)\s*$/);
      if (!c) continue;
      for (const item of c[1].split(',')) {
        const k = item.trim().match(/^`?(\w+)`?(?:\s*=\s*"([^"]*)")?$/);
        if (!k) throw new SchemaError(`cannot read coding key "${item.trim()}"`);
        keys.set(k[1], k[2] ?? k[1]);
      }
    }
    out.set(m[1], keys);
  }
  return out;
}

function parseEnumCases(name, body, raw) {
  const values = new Set();
  let next = 0;
  for (const line of body.split('\n')) {
    // Only the enum's own cases (4-space indent); not "case .km:" inside a switch.
    const c = line.match(/^ {4}case\s+(.+?)\s*$/);
    if (!c) continue;
    for (const item of c[1].split(',')) {
      const m = item.trim().match(/^`?(\w+)`?(?:\s*=\s*(?:"([^"]*)"|(-?\d+)))?$/);
      if (!m) throw new SchemaError(`enum ${name}: cannot read case "${item.trim()}"`);
      if (raw === 'Int') {
        const v = m[3] !== undefined ? Number(m[3]) : next;
        values.add(v);
        next = v + 1;
      } else {
        values.add(m[2] ?? m[1]);
      }
    }
  }
  if (!values.size) throw new SchemaError(`enum ${name}: no cases found`);
  return values;
}

// A hand-written init(from decoder:) turned into steps this file can run.
function parseCustomDecoder(name, body) {
  const init = body.match(/init\(from decoder: Decoder\) throws \{([\s\S]*?)\n {4}\}/);
  if (!init) throw new SchemaError(`${name}: cannot find the body of init(from:)`);
  const src = init[1];
  const total = (src.match(/\bc\.decode(?:IfPresent)?\(/g) || []).length;
  let seen = 0;

  if (/decoder\.unkeyedContainer\(\)/.test(src)) {
    const elems = [];
    const byVar = new Map();
    for (const line of src.split('\n')) {
      const m = line.match(/(?:let\s+)?(\w+)\s*=\s*(?:Int\()?try c\.decode\((\w+)\.self\)/);
      if (m) {
        seen++;
        const e = { type: m[2], toInt: /=\s*Int\(/.test(line), guardEnum: null };
        elems.push(e);
        byVar.set(m[1], e);
        continue;
      }
      const g = line.match(/guard let \w+ = (\w+)\(rawValue: (\w+)\)/);
      if (g) {
        const e = byVar.get(g[2]);
        if (!e) throw new SchemaError(`${name}: guard on unknown element ${g[2]}`);
        e.guardEnum = g[1];
      }
    }
    if (seen !== total) throw new SchemaError(`${name}: unrecognised unkeyed decode statement`);
    return { kind: 'unkeyed', elems };
  }

  const cm = src.match(/let c = try decoder\.container\(keyedBy: (\w+)\.self\)/);
  if (!cm) throw new SchemaError(`${name}: decoder uses neither a keyed nor an unkeyed container`);
  const keys = parseCodingKeys(body).get(cm[1]);
  if (!keys) throw new SchemaError(`${name}: cannot find coding keys ${cm[1]}`);
  const wire = (k) => {
    if (!keys.has(k)) throw new SchemaError(`${name}: unknown coding key .${k}`);
    return keys.get(k);
  };
  const steps = [];
  const chain = { members: [], throwIfNone: false };
  const vars = new Map();
  let dispatch = null;
  for (const line of src.split('\n')) {
    let m = line.match(/^\s*(?:\}\s*else\s+)?if let \w+ = try c\.decodeIfPresent\((\w+)\.self, forKey: \.(\w+)\)/);
    if (m) { seen++; chain.members.push({ type: m[1], key: wire(m[2]) }); continue; }
    if (chain.members.length && /^\s*\}\s*else\s*\{/.test(line)) { chain.throwIfNone = true; continue; }
    m = line.match(/try\? c\.decodeIfPresent\((\w+)\.self, forKey: \.(\w+)\)/);
    if (m) { seen++; steps.push({ type: m[1], key: wire(m[2]), mode: 'lenient' }); continue; }
    m = line.match(/(?:let\s+)?(\w+)\s*=\s*try c\.decode(IfPresent)?\((\w+)\.self, forKey: \.(\w+)\)/);
    if (m) {
      seen++;
      const step = { type: m[3], key: wire(m[4]), mode: m[2] ? 'optional' : 'required' };
      steps.push(step);
      vars.set(m[1], step);
      // a lenient decode later on the same line (tap's "x")
      const lenient = line.match(/try\? c\.decodeIfPresent\((\w+)\.self, forKey: \.(\w+)\)/);
      if (lenient) { seen++; steps.push({ type: lenient[1], key: wire(lenient[2]), mode: 'lenient' }); }
      continue;
    }
    m = line.match(/^\s*switch (\w+) \{/);
    if (m) {
      const on = vars.get(m[1]);
      if (!on) throw new SchemaError(`${name}: switch on unknown value ${m[1]}`);
      dispatch = { key: on.key, cases: new Map(), hasDefault: false };
      continue;
    }
    m = line.match(/^\s*case "([^"]+)":.*try (\w+)\(from: decoder\)/);
    if (m && dispatch) { dispatch.cases.set(m[1], m[2]); continue; }
    if (dispatch && /^\s*default:/.test(line)) { dispatch.hasDefault = true; continue; }
  }
  if (seen !== total) throw new SchemaError(`${name}: unrecognised keyed decode statement (${seen}/${total} read)`);
  if (chain.members.length && !chain.throwIfNone) throw new SchemaError(`${name}: if-let chain without a throwing else`);
  return { kind: 'keyed', steps, chain: chain.members.length ? chain : null, dispatch };
}

export function parseMatchSchema(src) {
  const enums = new Map();
  const types = new Map();
  const re = /^(?:indirect\s+)?(enum|struct)\s+(\w+)\s*:\s*([^{\n]+)\{([\s\S]*?)^\}/gm;
  for (const m of src.matchAll(re)) {
    const [, what, name, confText, body] = m;
    const conf = confText.split(',').map((s) => s.trim());
    if (!conf.includes('Decodable')) continue;
    const custom = /init\(from decoder: Decoder\)/.test(body);
    if (what === 'enum' && (conf[0] === 'String' || conf[0] === 'Int') && !custom) {
      enums.set(name, { raw: conf[0], values: parseEnumCases(name, body, conf[0]) });
      continue;
    }
    if (custom) {
      types.set(name, { name, custom: parseCustomDecoder(name, body) });
      continue;
    }
    if (what !== 'struct') throw new SchemaError(`${name}: a Decodable enum without a raw type or init(from:)`);
    const ck = parseCodingKeys(body).get('CodingKeys');
    const fields = [];
    for (const f of body.matchAll(/^ {4}let (\w+): (.+?)\s*$/gm)) {
      const optional = f[2].endsWith('?');
      const key = ck ? ck.get(f[1]) : f[1];
      if (key === undefined) throw new SchemaError(`${name}.${f[1]}: not in CodingKeys`);
      fields.push({ prop: f[1], key, type: optional ? f[2].slice(0, -1) : f[2], optional });
    }
    types.set(name, { name, fields });
  }
  // Each screen's parts: enum <Prefix>Part, where <Prefix>Spec has `static let id = "<id>"`.
  const specIds = new Map();
  for (const m of src.matchAll(/^enum (\w+)Spec: MatchScreenSpec \{[\s\S]*?static let id = "([^"]+)"/gm)) specIds.set(m[2], m[1]);
  const parts = new Map();
  for (const m of src.matchAll(/^enum (\w+)Part: String\b[^{\n]*\{([\s\S]*?)^\}/gm)) {
    parts.set(m[1], [...parseEnumCases(`${m[1]}Part`, m[2], 'String')]);
  }
  const partsOf = (id) => {
    const prefix = specIds.get(id) ?? id.replace(/(^|_)(\w)/g, (_, __, c) => c.toUpperCase());
    return parts.get(prefix) ?? null;
  };
  if (!types.has('MatchScreen')) throw new SchemaError('no Decodable MatchScreen');
  if (!enums.has('MatchIcon')) throw new SchemaError('no Decodable MatchIcon');
  return { enums, types, partsOf };
}

// ---------------------------------------------------------------------------
// Decoding a JSON value the way Swift's JSONDecoder would

const show = (v) => {
  const s = JSON.stringify(v);
  return s && s.length > 60 ? s.slice(0, 57) + '...' : s;
};

export function makeDecoder(schema) {
  const { enums, types } = schema;
  let errs;
  const fail = (where, msg) => { errs.push(`${where || '(root)'}: ${msg}`); };
  const at = (where, key) => (where ? `${where}.${key}` : key);

  function decode(v, type, where) {
    if (errs.length >= MAX_ERRORS_PER_SCREEN) return;
    let m;
    if ((m = type.match(/^\[(\w+):\s*(.+)\]$/))) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return fail(where, `expected ${type}, got ${show(v)}`);
      for (const [k, x] of Object.entries(v)) decode(x, m[2], `${where}[${JSON.stringify(k)}]`);
      return;
    }
    if ((m = type.match(/^\[(.+)\]$/))) {
      if (!Array.isArray(v)) return fail(where, `expected ${type}, got ${show(v)}`);
      v.forEach((x, i) => decode(x, m[1], `${where}[${i}]`));
      return;
    }
    if (type.endsWith('?')) { if (v !== null) decode(v, type.slice(0, -1), where); return; }
    switch (type) {
      case 'String': if (typeof v !== 'string') fail(where, `expected String, got ${show(v)}`); return;
      case 'Bool': if (typeof v !== 'boolean') fail(where, `expected Bool, got ${show(v)}`); return;
      case 'Double': if (typeof v !== 'number') fail(where, `expected Double, got ${show(v)}`); return;
      case 'Int': if (!Number.isSafeInteger(v)) fail(where, `expected Int, got ${show(v)}`); return;
    }
    const e = enums.get(type);
    if (e) {
      const ok = e.raw === 'Int' ? Number.isSafeInteger(v) : typeof v === 'string';
      if (!ok) return fail(where, `expected ${type} (${e.raw}), got ${show(v)}`);
      if (!e.values.has(v)) fail(where, `${show(v)} is not a ${type}`);
      return;
    }
    const t = types.get(type);
    if (!t) return fail(where, `validator cannot decode Swift type ${type}`);
    if (t.custom?.kind === 'unkeyed') return decodeUnkeyed(v, t, where);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return fail(where, `expected ${type} object, got ${show(v)}`);
    if (t.custom) return decodeKeyed(v, t, where);
    for (const f of t.fields) {
      const has = Object.hasOwn(v, f.key);
      if (f.optional) { if (has && v[f.key] !== null) decode(v[f.key], f.type, at(where, f.key)); continue; }
      if (!has) fail(where, `${type} needs "${f.key}" (keyNotFound)`);
      else if (v[f.key] === null) fail(at(where, f.key), `${type}.${f.prop} is null (valueNotFound)`);
      else decode(v[f.key], f.type, at(where, f.key));
    }
  }

  function decodeUnkeyed(v, t, where) {
    if (!Array.isArray(v)) return fail(where, `expected ${t.name} array, got ${show(v)}`);
    const { elems } = t.custom;
    if (v.length < elems.length) return fail(where, `${t.name} needs ${elems.length} elements, got ${show(v)}`);
    elems.forEach((e, i) => {
      const before = errs.length;
      decode(v[i], e.type, `${where}[${i}]`);
      if (errs.length !== before || !e.guardEnum) return;
      const x = e.toInt ? Math.trunc(v[i]) : v[i];
      if (!enums.get(e.guardEnum)?.values.has(x)) fail(`${where}[${i}]`, `${show(v[i])} is not a ${e.guardEnum}`);
    });
  }

  function decodeKeyed(v, t, where) {
    const { steps, chain, dispatch } = t.custom;
    for (const s of steps) {
      if (s.mode === 'lenient') continue;
      const has = Object.hasOwn(v, s.key) && v[s.key] !== null;
      if (!has) {
        if (s.mode === 'required') fail(where, `${t.name} needs "${s.key}"`);
        continue;
      }
      decode(v[s.key], s.type, at(where, s.key));
    }
    if (chain) {
      const first = chain.members.find((c) => Object.hasOwn(v, c.key) && v[c.key] !== null);
      if (!first) fail(where, `${t.name} needs one of ${chain.members.map((c) => c.key).join('/')}, got ${show(v)}`);
      else decode(v[first.key], first.type, at(where, first.key));
    }
    if (dispatch) {
      const tag = v[dispatch.key];
      const target = dispatch.cases.get(tag);
      if (target) decode(v, target, where);
      else if (typeof tag === 'string') fail(where, `unknown ${t.name} type "${tag}" (debug asserts, release draws nothing)`);
    }
  }

  return (value, type) => { errs = []; decode(value, type, ''); return errs; };
}

// ---------------------------------------------------------------------------
// Bundles x fixtures

export function loadBundle(file) {
  const ctx = vm.createContext({});
  ctx.globalThis = ctx;
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx);
  const bundle = ctx.__matchBundle;
  if (!bundle || typeof bundle.createSession !== 'function') throw new Error('missing __matchBundle.createSession');
  return bundle;
}

function readFixtureCases(fixPath, rel, issue) {
  let fix;
  try {
    fix = JSON.parse(fs.readFileSync(fixPath, 'utf8'));
  } catch (e) {
    issue(rel, `Malformed fixture: ${e.message}`);
    return [];
  }
  const list = Array.isArray(fix.cases) ? fix.cases : Object.values(fix.cases || {});
  const cases = [];
  list.forEach((c, i) => {
    if (!c || typeof c !== 'object' || Array.isArray(c)) return issue(`${rel} cases[${i}]`, 'Fixture case is not an object');
    cases.push({
      name: typeof c.name === 'string' ? c.name : `case${i}`,
      facts: c.facts || {},
      config: c.config && typeof c.config === 'object' && !Array.isArray(c.config) ? c.config : null,
      part: typeof c.part === 'string' ? c.part : '', // as jsx-dump.mjs
      taps: Array.isArray(c.taps) ? c.taps : [],
    });
  });
  return cases;
}

/**
 * Render every bundle in bundlesDir: default facts, then each fixture case.
 * parts(id) lists the parts to render for every case (the case's own part is always added).
 * onScreen({ id, caseName, part, screen }) gets each parsed screen (null for a "null" screen);
 * issue(where, message) gets load, fixture and session failures.
 */
export function runScreens({ bundlesDir, fixturesDir, parts = (_id) => [''], ids = null, maxCases = Infinity, onScreen, issue }) {
  if (!fs.existsSync(bundlesDir)) return;
  const files = fs.readdirSync(bundlesDir).filter((f) => f.endsWith('.js')).sort();
  const all = new Set(files.map((f) => f.replace(/\.js$/, '')));
  if (fixturesDir && fs.existsSync(fixturesDir) && !ids) {
    for (const f of fs.readdirSync(fixturesDir)) {
      if (!f.endsWith('.json') || f.includes('.parity-allow.')) continue;
      const id = f.replace(/\.json$/, '');
      if (!all.has(id)) issue(path.join(path.basename(fixturesDir), f), `No bundle ${id}.js for this fixture`);
    }
  }
  for (const file of files) {
    const id = file.replace(/\.js$/, '');
    if (ids && !ids.includes(id)) continue;
    let bundle;
    try {
      bundle = loadBundle(path.join(bundlesDir, file));
    } catch (e) {
      issue(file, `Bundle load error: ${e.message}`);
      continue;
    }
    const cases = [{ name: 'default', facts: {}, config: null, part: null, taps: [] }];
    const fixPath = fixturesDir ? path.join(fixturesDir, `${id}.json`) : null;
    if (fixPath && fs.existsSync(fixPath)) {
      cases.push(...readFixtureCases(fixPath, path.join(path.basename(fixturesDir), `${id}.json`), issue).slice(0, maxCases));
    }
    for (const tc of cases) {
      const where = (part) => `${id}(${tc.name}${part === undefined ? '' : `, part="${part}"`})`;
      let session;
      try {
        session = bundle.createSession({});
        for (const [k, v] of Object.entries(tc.config || {})) {
          if (session.setConfig(k, typeof v === 'string' ? v : JSON.stringify(v)) === false) issue(where(), `Config ${k} refused`);
        }
        session.update(JSON.stringify(tc.facts));
        if (tc.taps.length) {
          // JSX closure actions are registered while rendering, so render the case's part first.
          session.screenJson(tc.part ?? '');
          for (const pair of tc.taps) {
            if (!Array.isArray(pair)) throw new Error(`tap ${JSON.stringify(pair)} is not [action, arg]`);
            session.tap(typeof pair[0] === 'string' ? pair[0] : '', typeof pair[1] === 'string' ? pair[1] : '');
            session.commandsJson();
          }
        }
      } catch (e) {
        issue(where(), `Session threw: ${e.message}`);
        continue;
      }
      for (const part of new Set([...(tc.part === null ? [] : [tc.part]), ...parts(id)])) {
        let raw;
        try {
          raw = session.screenJson(part);
        } catch (e) {
          issue(where(part), `screenJson threw: ${e.message}`);
          continue;
        }
        let screen;
        try {
          screen = JSON.parse(raw);
        } catch (e) {
          issue(where(part), `Invalid JSON: ${e.message}`);
          continue;
        }
        onScreen({ id, caseName: tc.name, part, screen });
      }
    }
  }
}

/**
 * Decode every rendered screen as the Swift MatchScreen.
 * allowEmpty: screen ids that may render "null"; extraParts: { id: [part, ...] } beyond the
 * <Screen>Part enums; regenerate: the command that writes swiftSchema, for the error message.
 */
export function validateBundles({ bundlesDir, fixturesDir, swiftSchema, allowEmpty = [], extraParts = {}, regenerate = 'node match/packages/codegen/build.mjs' }) {
  const violations = [];
  if (!fs.existsSync(bundlesDir)) return violations;
  let schema, decodeAs;
  try {
    schema = parseMatchSchema(fs.readFileSync(swiftSchema, 'utf8'));
    decodeAs = makeDecoder(schema);
  } catch (e) {
    violations.push({
      rule: 'match-bundle-wire-schema',
      where: path.basename(swiftSchema),
      message: e instanceof SchemaError ? `Cannot read the Swift decoder (update Match packages/dev/wire-check.mjs): ${e.message}` : `${e.message} (it is generated: ${regenerate})`,
    });
    return violations;
  }
  const empty = new Set(allowEmpty);
  runScreens({
    bundlesDir,
    fixturesDir,
    parts: (id) => [...(schema.partsOf(id) ?? ['']), ...(extraParts[id] ?? [])],
    issue: (where, message) => violations.push({ rule: 'match-bundle-valid', where, message }),
    onScreen: ({ id, caseName, part, screen }) => {
      if (screen === null && empty.has(id)) return;
      for (const message of decodeAs(screen, 'MatchScreen')) {
        violations.push({ rule: 'match-bundle-wire-schema', where: `${id}[${caseName}:${part || 'default'}]`, message });
      }
    },
  });
  return violations;
}
