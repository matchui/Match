#!/usr/bin/env node
// Unified Match CLI.
//
//   match jsx [--check|--rebaseline|--types]     Compile Match JSX screens
//   match codegen [check|list|emit ...]          Generate Swift/Kotlin types from schema
//   match regen [--stage]                        Regenerate schema + platform types
//   match dev <fast|verify|web|shot|dump|...>    Fast render loop & studio
//   match live [--port 4590]                    Live reload on phones + feedback inbox
//   match prove [--fast]                        Screens, core and apps agree on what they send
//   match break [--only <text>]                 Wrong changes, each of which a check must notice
//   match dump <ids|--all> [--check|--write]     Dump/verify JSX golden vectors

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [cmd, ...rest] = process.argv.slice(2);

const routes = {
  jsx: path.join(root, 'packages/jsx/build.mjs'),
  build: path.join(root, 'packages/jsx/build.mjs'),
  codegen: path.join(root, 'packages/codegen/build.mjs'),
  schema: path.join(root, 'packages/codegen/build.mjs'),
  regen: path.join(root, 'packages/codegen/regen.mjs'),
  dev: path.join(root, 'packages/dev/match-dev.mjs'),
  live: path.join(root, 'packages/dev/live.mjs'),
  facts: path.join(root, 'packages/codegen/generate-facts.mjs'),
  'lint-vectors': path.join(root, 'packages/dev/lint-vectors.mjs'),
  prove: path.join(root, 'packages/dev/prove.mjs'),
  break: path.join(root, 'packages/dev/break.mjs'),
  'ux-audit': path.join(root, 'packages/dev/ux-audit.mjs'),
  'render-service': path.join(root, 'packages/dev/render-service.mjs'),
  'export-icons': path.join(root, 'packages/dev/export-icons.mjs'),
  setup: path.join(root, 'packages/dev/setup.mjs'),
  sign: path.join(root, 'packages/server/sign.mjs'),
  rollout: path.join(root, 'packages/server/rollout.mjs'),
  replay: path.join(root, 'packages/dev/replay.mjs'),
  dump: path.join(root, 'packages/dev/jsx-dump.mjs'),
};

if (!cmd || cmd === '-h' || cmd === '--help' || !routes[cmd]) {
  console.log(`match <command> [args...]

Commands:
  jsx, build   Compile Match JSX screens into OTA bundles (packages/jsx/build.mjs)
  codegen      Emit Swift/Kotlin schema types (packages/codegen/build.mjs)
  regen        Regenerate schema from Rust core + platform types (packages/codegen/regen.mjs)
  dev          Fast render loop, studio, parity diff (packages/dev/match-dev.mjs)
  live         Send every saved screen to the app's debug builds; their feedback and errors come here (docs/DEV_SERVER.md)
  facts        Generate JSX facts from the screen schema (--check for drift)
  lint-vectors   Validate saved wire trees and catalog use [screen ...] [--write-baseline]
  prove          Prove that screens, core and both apps agree on what they send each other (docs/CONTRACTS.md)
  break          Break the code on purpose and see that a check notices [--only text] [--list]
  ux-audit       Check exits, taps, layout shifts, live inputs and keyboard overlap [screen ...]
  render-service Start simulator-free Mac Catalyst + SF Symbols HTTP render service
  export-icons   Export real SF Symbol PNGs into Shared/match-icons/ for Linux/offline preview
  setup          Standardized bootstrap (fetches Match, installs esbuild/tsc, builds & audits)
  sign           Sign the built bundles so apps can tell they are yours [--new-key <file>] (docs/PUSH_SAFETY.md)
  rollout        Offer a new build to some phones first: <screen> <percent> (docs/PUSH_SAFETY.md)
  replay         Run what a feedback report recorded on the bundle built here <replay.json> [--write <case>] (docs/REPLAY.md)
  dump           Dump or check JSX golden vectors (packages/dev/jsx-dump.mjs)
`);
  process.exit(cmd && cmd !== '-h' && cmd !== '--help' ? 1 : 0);
}

const r = spawnSync(process.execPath, [routes[cmd], ...rest], {
  stdio: 'inherit',
  cwd: process.cwd(),
  env: process.env,
});
process.exit(r.status ?? 1);
