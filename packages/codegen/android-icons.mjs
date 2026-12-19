#!/usr/bin/env node
// Generates the Android engine's icon set (MVIcons.kt) from the web renderer's drawings (packages/dev/web/icons.js), with the
// SF Symbol names of packages/ios/MatchUI/icon-map.json as aliases: a screen names an icon once for every platform.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = fs.readFileSync(path.join(packages, 'dev/web/icons.js'), 'utf8')
const table = /const P = (\{[\s\S]*?\n\})/.exec(source)[1]
const drawings = Function('return ' + table)()
const symbols = JSON.parse(fs.readFileSync(path.join(packages, 'ios/MatchUI/icon-map.json'), 'utf8'))

const n = (v) => String(Math.round(v * 1000) / 1000)
const oval = (cx, cy, rx, ry) => `M${n(cx - rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 0 ${n(cx + rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 0 ${n(cx - rx)} ${n(cy)}Z`
const shapes = {
  path: (a) => a.d,
  circle: (a) => oval(+a.cx, +a.cy, +a.r, +a.r),
  ellipse: (a) => oval(+a.cx, +a.cy, +a.rx, +a.ry),
  line: (a) => `M${a.x1} ${a.y1}L${a.x2} ${a.y2}`,
  polyline: (a) => 'M' + a.points.trim().split(/[\s,]+/).map((v, i) => (i && i % 2 === 0 ? 'L' : i ? ' ' : '') + v).join(''),
  polygon: (a) => shapes.polyline(a) + 'Z',
  rect: (a) => {
    const x = +a.x, y = +a.y, w = +a.width, h = +a.height, r = Math.min(+(a.rx || 0), w / 2, h / 2), arc = (dx, dy) => (r ? `a${n(r)} ${n(r)} 0 0 1 ${n(dx)} ${n(dy)}` : '')
    return `M${n(x + r)} ${n(y)}h${n(w - 2 * r)}${arc(r, r)}v${n(h - 2 * r)}${arc(-r, r)}h${n(2 * r - w)}${arc(-r, -r)}v${n(2 * r - h)}${arc(r, -r)}Z`
  },
}

/** "s" + a path drawn as a line, "f" + a path that is filled; several joined with "|". */
const drawn = (name, svg) => [...svg.matchAll(/<(\w+)\s+([^>]*?)\/?>/g)].map(([, tag, text]) => {
  const a = Object.fromEntries([...text.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]))
  if (!shapes[tag]) throw new Error(`${name}: <${tag}> has no Android form`)
  return (a.fill && a.fill !== 'none' ? 'f' : 's') + shapes[tag](a)
}).join('|')

// SF Symbol names screens use that no drawing above answers to: drawn here, or another drawing's alias. A name ending in
// ".fill" without its own falls back to the outline (path() below), solid where the outline is one closed shape.
const ring = '<circle cx="12" cy="12" r="10"/>'
const extra = {
  'chevron.left': '<path d="M15 18l-6-6 6-6"/>',
  book: '<path d="M12 7v14M12 7c-2-2-5-3-9-3v14c4 0 7 1 9 3 2-2 5-3 9-3V4c-4 0-7 1-9 3z"/>',
  'bookmark': '<path d="M6 3h12v18l-6-4.5L6 21z"/>',
  'arrow.down.circle': ring + '<path d="M12 7.5v9M8 12.5l4 4 4-4"/>',
  'stop.circle': ring + '<rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor"/>',
  'xmark.circle': ring + '<path d="M15 9l-6 6M9 9l6 6"/>',
  'arrow.right.circle': ring + '<path d="M7.5 12h9M12.5 8l4 4-4 4"/>',
  circle: ring,
  'largecircle.fill.circle': ring + '<circle cx="12" cy="12" r="5" fill="currentColor"/>',
  'checkmark.seal': '<path d="M12 2l2.6 2 3.2-.3 1 3.1 2.7 1.8L20.400 12l1.100 3.400-2.700 1.800-1 3.100-3.200-.3L12 22l-2.600-2-3.200.3-1-3.100-2.700-1.800L3.600 12 2.500 8.600l2.700-1.800 1-3.100 3.200.3z"/><path d="M8.500 12l2.500 2.500 4.500-5"/>',
  waveform: '<path d="M3 10v4M7.500 6v12M12 3v18M16.500 7v10M21 10v4"/>',
  'text.alignleft': '<path d="M4 6h16M4 12h10M4 18h13"/>',
  'rectangle.stack': '<rect x="3" y="10" width="18" height="11" rx="2"/><path d="M5 6.500h14M7 3h10"/>',
  'gobackward.15': '<path d="M3 12a9 9 0 1 0 3-6.700L3 8M3 3v5h5M9 9.500l1.500-1v7M16 8.500h-3l-.3 3c2.500-.8 3.800.3 3.800 2 0 2.200-2.500 2.600-4 1.400"/>',
  'goforward.30': '<path d="M21 12a9 9 0 1 1-3-6.700L21 8M21 3v5h-5M8 9c1-1 3.300-.6 3.300 1 0 1-1 1.600-1.800 1.600 1 0 2 .6 2 1.800 0 2-2.700 2.400-3.700 1.200M15 8.500c2.200 0 2.200 7 0 7s-2.200-7 0-7z"/>',
  'forward.end': '<path d="M5 4l10 8-10 8zM19 5v14"/>',
  'backward.end': '<path d="M19 4L9 12l10 8zM5 5v14"/>',
  tortoise: '<path d="M3 16a7 7 0 0 1 14 0zM17 14c0-2 1-3.500 2.500-3.500S22 11.500 22 13s-1.500 3-5 3M6 16v3M14 16v3M10 9v7"/>',
  speedometer: '<path d="M4 18a9.500 9.500 0 1 1 16 0M12 14l4-5"/>',
}
const also = { person: 'person', 'speaker.wave.2': 'volume', 'moon.zzz': 'moon', 'arrow.counterclockwise': 'rotate-ccw', trash: 'trash', play: 'play', pause: 'pause', flame: 'flame', headphones: 'headphones', 'character.book.closed': 'book', 'lock.open': 'lock', 'exclamationmark.arrow.circlepath': 'rotate-cw', gear: 'sliders-horizontal', heart: 'heart', eye: 'eye', mic: 'mic', camera: 'camera', map: 'map', pencil: 'edit', folder: 'layers', wifi: 'wifi', 'checkmark.circle': 'circle-check', bolt: 'bolt', bookmark: 'bookmark' }
for (const [name, svg] of Object.entries(extra)) drawings[name] ??= svg

const rows = Object.entries(drawings).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, svg]) => `        "${name}" to "${drawn(name, svg)}",`)
const aliases = [...Object.entries(symbols), ...Object.entries(also).filter(([sf, name]) => sf !== name).map(([sf, name]) => [name, sf])].filter(([name]) => drawings[name]).map(([name, sf]) => [sf, name]).filter(([sf], i, all) => !drawings[sf] && all.findIndex(([s]) => s === sf) === i)
  .sort(([a], [b]) => (a < b ? -1 : 1)).map(([sf, name]) => `        "${sf}" to "${name}",`)

fs.writeFileSync(path.join(packages, 'android/src/main/kotlin/match/views/MVIcons.kt'), `// Generated by match/packages/codegen/android-icons.mjs. Do not edit.
package match.views

import android.graphics.Paint
import android.graphics.Path
import androidx.core.graphics.PathParser

/** Match's own icons, by Match name or SF Symbol name, as outlines to fill in a 24x24 viewport: what
 *  [MVTheme.icon] answers in an app that brings no icons of its own. */
object MVIcons {
    private val made = HashMap<String, Path?>()

    fun path(name: String): Path? = made.getOrPut(name) {
        val own = drawings[name] ?: drawings[symbols[name]]
        // "play.fill" with no drawing of its own: the outline's, filled in where that is one closed shape
        val base = name.removeSuffix(".fill")
        val filled = own == null && base in solid
        (own ?: drawings[base] ?: drawings[symbols[base]])?.let { spec ->
            val out = Path()
            for (part in spec.split('|')) {
                val shape = PathParser.createPathFromPathData(part.substring(1)) ?: continue
                if (filled) out.addPath(shape)
                if (part[0] == 'f') out.addPath(shape)
                else out.addPath(Path().also { stroke.getFillPath(shape, it) })
            }
            out
        }
    }

    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1.9f
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }

    private val solid = setOf("play", "pause", "flame", "bell", "heart", "bookmark", "person", "forward.end", "backward.end", "bolt")

    /** "s": a line, "f": a filled shape. */
    private val drawings: Map<String, String> = mapOf(
${rows.join('\n')}
    )

    private val symbols: Map<String, String> = mapOf(
${aliases.join('\n')}
    )
}
`)
console.log(`MVIcons.kt: ${rows.length} icons, ${aliases.length} SF Symbol names`)
