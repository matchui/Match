#!/usr/bin/env node
// Builds MatchUIKit as its own module and a small client that uses only its public API the way an embedding
// app does (own theme, own words, own slot view, a type named like an engine type). Exits 1 if the client
// stops compiling, prints the wrong labels, or the module links SwiftUI.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const ios = path.resolve(here, '../../ios')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'match-module-check-'))
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', cwd: work, ...opts })
const sdk = sh('xcrun', ['--sdk', 'macosx', '--show-sdk-path']).stdout.trim()
const flags = ['-target', 'arm64-apple-ios26.0-macabi', '-sdk', sdk, '-Fsystem', sdk + '/System/iOSSupport/System/Library/Frameworks', '-swift-version', '5']
const sources = [
  ...fs.readdirSync(path.join(ios, 'MatchUIKit')).filter((f) => f.endsWith('.swift')).map((f) => path.join(ios, 'MatchUIKit', f)),
  ...['MatchWire', 'MatchRuntime', 'MatchBundleStore', 'MatchPatchStore', 'MatchIconMap'].map((n) => path.join(ios, 'MatchUI', n + '.swift')),
]
const fail = (what, r) => { console.error(what + '\n' + (r ? r.stdout + r.stderr : '')); process.exit(1) }
let r = sh('xcrun', ['swiftc', '-O', '-wmo', '-parse-as-library', '-emit-module', '-emit-library', '-module-name', 'MatchUIKit', ...flags, ...sources, '-o', 'libMatchUIKit.dylib'])
if (r.status !== 0) fail('module does not build', r)
if (/swiftui/i.test(sh('otool', ['-L', 'libMatchUIKit.dylib']).stdout)) fail('module links SwiftUI')
// Apple asks every app whose code names one of these to explain it (NS…UsageDescription), used or not: they live in
// targets an app adds when it needs them (MatchCamera), never in the engine.
const asks = sh('nm', ['-u', 'libMatchUIKit.dylib']).stdout.match(/AVCapture\w*|AVAudioRecorder|CLLocationManager|PHPhotoLibrary|PHAsset|UIImagePickerController|CNContactStore|EKEventStore|SFSpeech\w*|CMMotion\w*|LAContext|CBCentralManager|ATTrackingManager/g)
if (asks) fail('the engine names what an app must ask people for: ' + [...new Set(asks)].join(', '))
r = sh('xcrun', ['swiftc', '-parse-as-library', '-emit-module', '-emit-library', '-module-name', 'MatchCamera', ...flags, path.join(ios, 'MatchCamera/MatchCamera.swift'), '-o', 'libMatchCamera.dylib'])
if (r.status !== 0) fail('MatchCamera does not build', r)
fs.writeFileSync(path.join(work, 'camera.swift'), 'import MatchCamera\nimport MatchUIKit\n@MainActor func install() { MUCamera.view = MatchCamera.view }\n')
r = sh('xcrun', ['swiftc', '-parse-as-library', '-typecheck', ...flags, '-I', '.', 'camera.swift'])
if (r.status !== 0) fail('MatchCamera does not fit MUCamera.view', r)
r = sh('xcrun', ['swiftc', ...flags, '-I', '.', '-L', '.', '-lMatchUIKit', path.join(here, 'module-check/main.swift'), '-o', 'client'])
if (r.status !== 0) fail('client does not compile against the public API', r)
r = sh('./client', [], { env: { ...process.env, DYLD_LIBRARY_PATH: work } })
const want = ['tr(hello.key)', '[1.0, 2.5, 1.0, 0.0]', 'tr(go.key)']
if (r.status !== 0 || !want.every((w) => r.stdout.includes(w))) fail('client output is wrong', r)
// The SwiftUI bridge is its own module on top of the public API.
const swiftuiSrcs = fs.readdirSync(path.join(ios, 'MatchUIKitSwiftUI')).filter((f) => f.endsWith('.swift')).map((f) => path.join(ios, 'MatchUIKitSwiftUI', f))
r = sh('xcrun', ['swiftc', '-parse-as-library', '-typecheck', '-module-name', 'MatchUIKitSwiftUI', ...flags, '-I', '.', ...swiftuiSrcs])
if (r.status !== 0) fail('MatchUIKitSwiftUI does not compile against the public API', r)
console.log('module ok: public API compiles from another module, resolver and theme reach the labels, no SwiftUI linked, nothing to ask people for; the SwiftUI bridge compiles on top')
fs.rmSync(work, { recursive: true, force: true })
