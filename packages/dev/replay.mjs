#!/usr/bin/env node
// Runs what a feedback report recorded (docs/REPLAY.md) on the bundle built here.
//
//   match replay <replay.json | report.json>    say what each step did, and where it throws
//   match replay <file> --write <case>          keep it as a fixture case, when a case can say the same
//                                               (--with-state: also when it holds somebody's real values)
//
// A replay is somebody else's data: it is only ever handed to the bundle as JSON, in crates/match-js's own process.

import fs from 'node:fs';
import path from 'node:path';
import { isMain, loadMatchConfig } from '../config/index.mjs';
import { evalBundle, execute } from './bundle-eval.mjs';

const ENV = { w: 390, h: 844, scheme: 'light', locale: 'en', dynamicType: 'large', sizeClass: 'compact' };

/** The replay in a file: itself, or the `matchReplay` of a report. */
export function readReplay(text) {
  let r = JSON.parse(text);
  if (typeof r?.matchReplay === 'string') r = JSON.parse(r.matchReplay);
  if (r?.v !== 1 || !/^[A-Za-z0-9_-]+$/.test(r.screen ?? '') || !Array.isArray(r.steps)) throw new Error('not a replay (expected {"v":1,"screen":…,"steps":[…]})');
  return r;
}

/**
 * `{screen, steps: [{step, ok, why?}], failed}`: the last screen it drew, and the number of the step that threw, or -1.
 * A tap nothing handles is no failure: people tap where nothing is.
 */
export async function runReplay(code, replay) {
  // match-eval has no `advance`; the session has.
  const source = `${code}\n;(function(b){var make=b.createSession;b.id="__eval";b.createSession=function(){var s=make.call(b),ev=s.event;`
    + `s.event=function(j){var e=JSON.parse(j);return e&&e.__advance!==undefined?(s.advance&&s.advance(e.__advance),true):ev?ev.call(s,j):false};return s}})(globalThis.__matchBundle);`;
  const part = replay.part || '';
  const ops = [['boot', '__eval', source]];
  const mine = [0]; // which step each operation belongs to
  const push = (i, op) => { ops.push(op); mine.push(i); };
  if (!replay.steps.some((s) => s[0] === 'config' && s[1] === 'env')) push(0, ['config', 'env', JSON.stringify(ENV)]);
  replay.steps.forEach((s, i) => {
    if (s[0] === 'config') return push(i, ['config', s[1], JSON.stringify(s[2])]);
    if (s[0] === 'facts') push(i, ['update', JSON.stringify(s[1])]);
    else if (s[0] === 'tap') push(i, ['tap', s[1], s[2] || '']);
    else if (s[0] === 'event') push(i, ['event', JSON.stringify(s[1])]);
    else if (s[0] === 'advance') push(i, ['event', JSON.stringify({ __advance: s[1] })]);
    else return;
    push(i, ['commands']);
    push(i, ['screen', part]); // as a phone does, and so that what can be tapped next is there
  });
  const answers = await execute(ops);
  if (!answers[0]?.ok) throw new Error(answers[0]?.text || 'the bundle did not start');
  const steps = replay.steps.map((step) => ({ step, ok: true }));
  let failed = -1, screen = null;
  answers.forEach((a, n) => {
    if (n === 0 || failed >= 0) return;
    const [op] = ops[n];
    if (a.ok && op === 'screen' && a.text && a.text !== 'null') screen = JSON.parse(a.text);
    if (a.ok || !steps[mine[n]]) return;
    if (a.text === 'not handled') { steps[mine[n]].ok = false; steps[mine[n]].why = 'nothing here handles it'; return; }
    if (op === 'config') { steps[mine[n]].ok = false; steps[mine[n]].why = 'refused'; if (!/threw/.test(a.text)) return; }
    steps[mine[n]].ok = false;
    steps[mine[n]].why = a.text;
    failed = mine[n];
  });
  return { screen, steps, failed };
}

/** The fixture case that says the same, or null: a case has one set of facts and all its taps before its events. */
export function asCase(replay, name) {
  /** @type {Record<string, any>} */
  const c = { name, ...(replay.part ? { part: replay.part } : {}), config: {}, facts: {}, taps: [] };
  const events = [];
  for (const [kind, a, b] of replay.steps) {
    if (kind === 'config') { if (a !== 'env' && a !== 'viewport') c.config[a] = b; }
    else if (kind === 'facts') c.facts = a;
    else if (kind === 'tap') c.taps.push([a, b || '']);
    else if (kind === 'event') events.push(a);
  }
  if (events.length) c.events = events;
  return c;
}

/** A report is somebody else's text: nothing in it may steer the terminal. */
// eslint-disable-next-line no-control-regex
const clean = (text) => String(text).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
const say = (s) => {
  const text = s[0] === 'tap' ? `tap ${s[1]}${s[2] ? ` ${s[2]}` : ''}` : s[0] === 'config' ? `config ${s[1]}` : s[0] === 'facts' ? `facts ${JSON.stringify(s[1])}`
    : s[0] === 'event' ? `event ${JSON.stringify(s[1])}` : `${s[1]} ms go by`;
  return clean(text).slice(0, 140);
};

async function main() {
  const args = process.argv.slice(2);
  const state = args.includes('--with-state') && args.splice(args.indexOf('--with-state'), 1).length > 0;
  const at = args.indexOf('--write');
  const name = at >= 0 ? args.splice(at, 2)[1] : null;
  if (args.length !== 1 || (at >= 0 && !/^[a-z0-9_]+$/.test(name ?? ''))) throw new Error('usage: match replay <replay.json> [--write <case_name> [--with-state]]');
  const replay = readReplay(fs.readFileSync(args[0], 'utf8'));
  const cfg = loadMatchConfig();
  const file = path.join(cfg.bundlesOut, `${replay.screen}.js`);
  if (!fs.existsSync(file)) throw new Error(`no built bundle ${replay.screen}: run match jsx first`);
  const code = fs.readFileSync(file, 'utf8');
  const built = Number(/^\/\*match-built:(\d+)/.exec(code)?.[1] ?? 0);
  console.log(`${replay.screen}${replay.part ? `:${clean(replay.part)}` : ''}, ${replay.steps.length} steps${replay.cut ? ' (the first ones were too many to keep)' : ''}`);
  console.log(replay.masked === false ? 'with what the screen showed: somebody\'s real values, keep them to yourself' : 'every value is masked: it shows the steps, and repeats what does not depend on the values');
  if (built !== replay.built) console.log(`recorded on the build of ${new Date((Number(replay.built) || 0) * 1000).toISOString()}; the one here is of ${new Date(built * 1000).toISOString()}`);
  if (replay.error) console.log(`on the phone: ${say(['tap', replay.error]).slice(4)}`);
  const r = await runReplay(code, replay);
  r.steps.forEach((s, i) => { if (r.failed < 0 || i <= r.failed) console.log(`${i === r.failed ? 'FAILS ' : s.ok ? '      ' : '  ?   '}${i + 1}. ${say(s.step)}${s.why ? `: ${clean(s.why)}` : ''}`); });
  console.log(r.failed >= 0 ? `fails at step ${r.failed + 1}` : `runs to the end${!replay.error ? '' : replay.masked === false ? ': fixed here' : ': fixed here, or it needs a value that was masked'}`);

  if (name) {
    if (replay.masked === false && !state) throw new Error('it holds somebody\'s real values, and fixtures go into git. Replace them, or add --with-state if they are your own');
    if (r.failed >= 0) throw new Error('it still fails: fix the screen first, then keep it as a case');
    const c = asCase(replay, name);
    const [drawn] = await evalBundle(code, [c]).catch((e) => { throw new Error(`a fixture case cannot say this: ${e.message}`); });
    // A case is drawn on the usual phone, so the replay is too before the two are compared.
    const usual = await runReplay(code, { ...replay, steps: replay.steps.filter((s) => s[0] !== 'config' || (s[1] !== 'env' && s[1] !== 'viewport')) });
    if (JSON.stringify(drawn.screen) !== JSON.stringify(usual.screen)) throw new Error('a fixture case cannot say this: its steps end on another screen. Keep the replay file instead');
    const fixture = path.join(cfg.fixtures, `${replay.screen}.json`);
    const all = fs.existsSync(fixture) ? JSON.parse(fs.readFileSync(fixture, 'utf8')) : [];
    const cases = Array.isArray(all) ? all : all.cases;
    if (!Array.isArray(cases)) throw new Error(`${fixture} has no list of cases`);
    if (cases.some((x) => x.name === name)) throw new Error(`${fixture} already has a case ${name}`);
    cases.push(c);
    fs.mkdirSync(path.dirname(fixture), { recursive: true });
    fs.writeFileSync(fixture, JSON.stringify(all, null, 2) + '\n');
    console.log(`kept as case ${name} in ${path.relative(process.cwd(), fixture)}`);
  }
  if (r.failed >= 0) process.exitCode = 1;
}

if (isMain(import.meta.url)) main().catch((e) => { console.error(`match replay: ${e.message}`); process.exit(2); });
