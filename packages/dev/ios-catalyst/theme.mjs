// An app's look as data, for the Mac Catalyst renderer. It imports nothing but Node: hosts that draw for many apps run a
// copy of this file against each app's own checkout.

import fs from 'node:fs'
import path from 'node:path'

/** The SVG files of an app's image assets, by asset name. */
function assetFiles(dir, depth = 0, into = {}) {
  if (depth > 6) return into
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || /^(\.|node_modules$|build$|match$|Pods$|DerivedData$)/.test(e.name)) continue
    const p = path.join(dir, e.name)
    if (!e.name.endsWith('.imageset')) { assetFiles(p, depth + 1, into); continue }
    const svg = fs.readdirSync(p).find((f) => f.endsWith('.svg'))
    if (svg) into[e.name.slice(0, -'.imageset'.length)] = path.join(p, svg)
  }
  return into
}

/**
 * The app's look as data: the colours and type of the web renderer (web/theme.css), the schema's icon names, and the
 * drawings among them that are the app's own ("asset:<Name>", read from its image assets under `appRoot` and compiled with
 * `compileSvg`, packages/jsx/svg.mjs; without it they count as missing).
 */
export function themeOf(webDir, schema, appRoot, compileSvg) {
  const css = fs.readFileSync(path.join(webDir, 'theme.css'), 'utf8')
  const block = (selector) => {
    const at = css.indexOf('\n' + selector + ' {')
    return at < 0 ? '' : css.slice(at, css.indexOf('\n}', at))
  }
  const colors = (text) => Object.fromEntries([...text.matchAll(/--m-([a-z0-9-]+):\s*(#[0-9A-Fa-f]{6})\b/g)].map((m) => [m[1], m[2]]))
  const light = colors(block('.match-root'))
  const text = {}
  for (const m of css.matchAll(/^\.m-t-([a-z]+)\s*\{([^}]*)\}/gm)) {
    const size = /font-size:\s*([\d.]+)em/.exec(m[2]), weight = /font-weight:\s*(\d+)/.exec(m[2])
    if (!size) continue
    text[m[1]] = { size: Math.round(Number(size[1]) * 15 * 2) / 2, weight: Number(weight?.[1] || 400), color: /[^-]color:\s*var\(--m-([a-z-]+)\)/.exec(m[2])?.[1],
      caps: /uppercase/.test(m[2]), mono: /--font-mono/.test(m[2]), digits: /tabular-nums/.test(m[2]) }
  }
  const icons = Object.fromEntries((schema?.iconGlyphs || []).filter((g) => g.name && g.sf).map((g) => [g.name, g.sf]))
  const own = Object.values(icons).filter((sf) => sf.startsWith('asset:')).map((sf) => sf.slice('asset:'.length))
  const files = own.length && appRoot && compileSvg ? assetFiles(appRoot) : {}
  const art = {}
  for (const name of own) {
    try { if (files[name]) art[name] = compileSvg(fs.readFileSync(files[name], 'utf8'), { file: files[name] }).vector } catch { /* shown as missing */ }
  }
  return { light, dark: { ...light, ...colors(block('.match-root[data-theme="dark"]')) }, text, icons, art }
}
