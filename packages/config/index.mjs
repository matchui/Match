// Discovers and loads the adopting app's `match.config.json`.
//
// Search order:
//   1. `MATCH_APP_ROOT` env var (directory containing `match.config.json`)
//   2. Walk upward from `startDir` (defaults to `process.cwd()`)
//
// Works identically whether Match is linked via symlink (`app/match -> ../Match`),
// git submodule, workspace package, or `node_modules/@matchui/*`.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MATCH_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Whether a module is the script node was started with. Through a symlinked `match/` (docs/ADOPTION.md, Option A)
 * argv holds the link's path and import.meta.url the real one, so the two are compared resolved.
 */
export function isMain(importMetaUrl) {
  try { return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(importMetaUrl)); } catch { return false; }
}

export function findConfigFile(startDir = process.cwd()) {
  if (process.env.MATCH_APP_ROOT) {
    const explicit = path.resolve(process.env.MATCH_APP_ROOT, 'match.config.json');
    if (fs.existsSync(explicit)) return explicit;
    throw new Error(`MATCH_APP_ROOT=${process.env.MATCH_APP_ROOT} does not contain match.config.json`);
  }

  let dir = path.resolve(startDir);
  while (true) {
    const candidate = path.join(dir, 'match.config.json');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function loadMatchConfig({ startDir = process.cwd(), required = true } = {}) {
  const configPath = findConfigFile(startDir);
  if (!configPath) {
    if (required) {
      throw new Error(
        `Could not find match.config.json (searched upward from ${path.resolve(startDir)}). ` +
        `Run from your app root or set MATCH_APP_ROOT.`
      );
    }
    return null;
  }

  const appRoot = path.dirname(configPath);
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const res = (rel, fallback) => {
    const v = rel ?? fallback;
    return v ? path.resolve(appRoot, v) : null;
  };

  const i18n = raw.i18n ?? {};
  const codegen = raw.codegen ?? {};
  const rust = raw.rust ?? {};

  return {
    name: raw.name ?? path.basename(appRoot),
    schemaVersion: raw.schemaVersion ?? 1,
    appRoot,
    configPath,
    matchRoot: MATCH_REPO_ROOT,
    schema: res(raw.schema, 'Shared/match-ui-schema.json'),
    screens: res(raw.screens, 'match-screens/screens'),
    bundlesOut: res(raw.bundlesOut, 'Shared/match-bundles'),
    fixtures: res(raw.fixtures, 'Tests/match-fixtures'),
    vectorBaseline: res(raw.vectorBaseline, 'match-vectors.baseline.json'),
    bundlePins: res(raw.bundlePins, 'Shared/match-bundle-pins'),
    bundleRollouts: res(raw.bundleRollouts, 'Shared/match-bundle-rollouts.json'),
    vectors: res(raw.vectors, 'Tests/match-ui-vectors'),
    i18n: {
      catalog: res(i18n.catalog, 'Shared/i18n/catalog.json'),
      locales: res(i18n.locales, 'Shared/i18n/locales.json'),
      baseline: res(i18n.baseline, 'Shared/i18n/match-baseline.json'),
    },
    codegen: {
      swift: res(codegen.swift, 'MatchUI/Generated/MatchSchema.swift'),
      kotlin: res(codegen.kotlin, 'android/match-schema/src/main/java/com/matchui/generated/MatchSchema.kt'),
      kotlinIcons: res(codegen.kotlinIcons, 'android/app/src/main/java/com/matchui/generated/MatchIconVectors.kt'),
      kotlinPackage: codegen.kotlinPackage ?? 'com.onlytrails.ui.match',
      factsTypes: res(codegen.factsTypes, 'match-screens/generated/facts.d.ts'),
      extraFacts: codegen.extraFacts ?? [],
      catalogTypes: res(codegen.catalogTypes, 'match-screens/generated/catalog.d.ts'),
    },
    rust: {
      workspace: res(rust.workspace, 'rust/Cargo.toml'),
      corePackage: rust.corePackage ?? 'nav-core',
    },
    esbuildSearchDirs: [
      ...(raw.esbuildSearchDirs ?? []).map((d) => path.resolve(appRoot, d)),
      path.join(appRoot, '.match-tools'),
      MATCH_REPO_ROOT,
      appRoot,
      path.join(appRoot, 'web'),
    ],
    raw,
  };
}
