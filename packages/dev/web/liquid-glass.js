/* iOS 26 Liquid Glass over live DOM, for Chromium.
 *
 * The recipe (resolveRegular) and the optics (corner distance field, bevel refraction, face colour
 * transfer, bleed, rim, ring shadow, key/fill highlight) are ported from ktiays' UiUi and IPR, the
 * engine behind https://uikit.even.how:
 *   https://github.com/ktiays/UiUi  cc7b613f82dde62bb85c1a22a30fcf6f7c1825db
 *   https://github.com/ktiays/IPR   76ece46c9291313af4d88670a339e20ab226c6bd
 * Their shader reads the backdrop as a texture. A page cannot, so each glass size gets an SVG filter
 * that runs the same steps on the backdrop, with the distance field baked into its images.
 * Images are computed on the CPU: match-dev renders with the GPU off.
 *
 * MIT License
 *
 * Copyright (c) 2025-2026 ktiays
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

const { PI, abs, ceil, cos, exp, hypot, max, min, pow, sqrt } = Math
const sat = (v) => min(max(v, 0), 1)
const mix = (a, b, t) => a + (b - a) * t
const smooth = (x, from, to) => { const t = sat((x - from) / (to - from)); return t * t * (3 - 2 * t) }

// ── Recipe (UiUi GlassMaterialProvider: regular glass, lit for a 3x iPhone) ──

const PIXEL = 1 / 3

function recipe(w, h, dark) {
  const m = min(w, h)
  const t = sat((m - 64) / 96)
  return {
    m, t, dark,
    inner: { amount: -min(m / 2, 60), height: min(m / 4, 20) },
    outer: { amount: max(16, m / 4), height: max(16, m / 5), opacity: 0.6 },
    // Radii become Gaussian sigmas at 2 per point (GlassBackgroundRender); bleed reads half its radius.
    blurSigma: 10,
    fill: { sigma: 16, mode: dark ? 'darken' : 'lighten', blend: 0.9, normal: 0.5 },
    face: dark ? { white: 1.125, black: 0.125, saturation: 1.3, fill: 0 }
      : { white: 1.03, black: 0.4, saturation: 1.2, fill: 0.2 },
    maxLuma: dark ? max(0.35, 0.6 * (1 - t)) : 0.94,
    bleed: { amount: 0.35 * m, sigma: min(0.35 * m, 160), opacity: (dark ? 0.8 : 0.5) * t,
      ...(dark ? { white: 0.5, black: 0.125, saturation: 1 } : { white: 1, black: 0.9, saturation: 1.2 }) },
    ovalization: t > 0 ? 0.5 : 0,
    ring: { width: 4, radius: 5, offset: 8, opacity: 0.06 },
    shadow: { opacity: mix(0.04, dark ? 0.6 : 0.4, t), radius: mix(4, 24, t), offset: 8 },
    rim: { height: 1.6 * PIXEL, amount: 0.4, bias: -0.3, cosSpread: cos(dark ? 5 * PI / 12 : 106 * PI / 180) },
    highlightSpread: mix(80 * PI / 180, PI / 2, sat((m - 96) / 96)),
  }
}

// ── Distance field (IPR SDFElement.glsl, circular corners, which is what CSS draws) ──

const CORNER = 1.51639

function cornerDistance(px, py, hw, hh, r, out) {
  const extent = r * CORNER
  const ux = max(0, (px - hw + extent) / extent), uy = max(0, (py - hh + extent) / extent)
  const contour = hypot(max(CORNER * ux - (CORNER - 1), 0), max(CORNER * uy - (CORNER - 1), 0)) / CORNER - 1 / CORNER
  const qx = px - hw + r, qy = py - hh + r
  const ox = max(0, qx), oy = max(0, qy), length = hypot(ox, oy)
  out.d = min(max(qx, qy), 0) + extent * contour
  out.x = length > 0 ? ox / length : qx > qy ? 1 : 0
  out.y = length > 0 ? oy / length : qx > qy ? 0 : 1
}

/** Signed distance (negative inside) and outward normal at a point measured from the centre. */
function field(shape, x, y, out) {
  const { hw, hh, radii } = shape
  const right = x >= 0, bottom = y >= 0
  cornerDistance(abs(x), abs(y), hw, hh, radii[bottom ? (right ? 2 : 3) : (right ? 1 : 0)], out)
  if (!right) out.x = -out.x
  if (!bottom) out.y = -out.y
  if (shape.ovalization) {
    const ey = hw * y / hh, el = hypot(x, ey)
    if (el > 0) {
      const nx = mix(out.x, x / el, shape.ovalization), ny = mix(out.y, ey / el, shape.ovalization)
      const l = hypot(nx, ny)
      if (l > 0) { out.x = nx / l; out.y = ny / l }
    }
  }
  return out
}

// ── Optics (IPR Glass.glsl and SDFEffect.glsl) ──

function bevel(depth, amount, height) {
  const u = sat(depth / height)
  return amount * (1 - sqrt(max(0, u * (2 - u))))
}

function gaussianFalloff(z) {
  const x = min(abs(z), 2), t = 1 / (1 + 0.3275911 * x)
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * exp(-x * x)
  return sat(0.5 - 0.5023498 * (z < 0 ? -erf : erf))
}

function rimLight(d, nx, rim, aa) {
  // The stroke hugs the outside of the edge: 0 to 1.6 px beyond it.
  const outer = sat((rim.height - d) / aa + 0.5), inner = 1 - sat(0.5 - d / aa)
  const lobe = sat((abs(nx) - rim.cosSpread) / (1 - rim.cosSpread))
  return outer * inner * pow(lobe, 1 + rim.amount)
}

function ringShade(d, ring) {
  return ring.opacity * sat(gaussianFalloff(d / ring.radius * Math.SQRT1_2) - gaussianFalloff((d + ring.width) / ring.radius * Math.SQRT1_2))
}

function lobe(depth, facing, height, spread, amount, stepped, aa) {
  if (depth <= -aa) return 0
  const t = sat(depth / height)
  const radial = stepped ? mix(t < 1 ? 1 : 0, 1 - t, 0.75) : 1 - t
  const c = cos(spread)
  const v = radial * sat(depth / aa + 0.5) * sat((height - depth) / aa + 0.5) * sat((facing - c) / max(1 - c, 1e-4))
  return v / max((1 - v) * (1 / amount - 2) + 1, 1e-4)
}

/** White key light from above and fill from below: a 1 pt edge line plus a faint 8 pt glow. */
function highlight(d, ny, spread, aa) {
  let sum = 0
  for (const facing of [-ny, ny]) {
    sum += lobe(-d, facing, 1, spread, 0.5, true, aa) + lobe(-d, facing, 8, 0.65 * spread, 0.075, false, aa)
  }
  return min(sum, 1)
}

// ── Baked images ──

/** Paints one image over a region around the glass; paint() returns r, g, b, alpha in 0..1. Past `band` points inside
 *  the edge every pixel equals the centre one, so only the band is computed. */
function bake(shape, region, scale, band, paint) {
  const w = ceil(region.w * scale), h = ceil(region.h * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const g = canvas.getContext('2d')
  const image = g.createImageData(w, h)
  const px = new Uint32Array(image.data.buffer)
  const f = { d: 0, x: 0, y: 0 }, rgb = [0, 0, 0, 1]
  const pack = (x, y) => {
    paint(field(shape, x, y, f), x, y, rgb)
    return (Math.round(sat(rgb[3]) * 255) << 24 | Math.round(sat(rgb[2]) * 255) << 16 | Math.round(sat(rgb[1]) * 255) << 8 | Math.round(sat(rgb[0]) * 255)) >>> 0
  }
  const cx = region.w / 2, cy = region.h / 2
  const r = max(...shape.radii), inset = max(band, r * 0.3 + band * 0.75)
  const x0 = Math.floor((cx - shape.hw + inset) * scale), x1 = w - x0
  const y0 = Math.floor((cy - shape.hh + inset) * scale), y1 = h - y0
  const centre = pack(0, 0)
  for (let j = 0; j < h; j++) {
    const y = (j + 0.5) * region.h / h - cy
    for (let i = 0; i < w; i++) {
      if (i === x0 && j >= y0 && j < y1 && x1 > x0) {
        px.fill(centre, j * w + x0, j * w + x1)
        i = x1 - 1
        continue
      }
      px[j * w + i] = pack((i + 0.5) * region.w / w - cx, y)
    }
  }
  g.putImageData(image, 0, 0)
  return canvas.toDataURL('image/png')
}

// ── Colour (IPR yccComposite, Rec. 709) ──

function faceMatrix({ white, black, saturation, fill = 0 }) {
  const luma = [0.2126, 0.7152, 0.0722], keep = 1 - fill
  // Scaling chroma by s and luma by (white - black) is one matrix on RGB.
  const rows = [0, 1, 2].map((row) => [
    ...luma.map((l, col) => keep * ((white - black - saturation) * l + (row === col ? saturation : 0))), 0, keep * black + fill,
  ])
  return [...rows, [0, 0, 0, 0, 1]].map((r) => r.map((v) => +v.toFixed(5)).join(' ')).join(' ')
}

const toAlpha = (channel) => '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ' + ['1 0 0', '0 1 0', '0 0 1'][channel] + ' 0 0'

// ── Lighting ──

const RIM_REACH = 2

/** What sits on the glass whatever is behind it, as one image: ring shadow, dark rim, white highlight. */
function lighting(shape, g) {
  const region = { w: 2 * (shape.hw + RIM_REACH), h: 2 * (shape.hh + RIM_REACH) }
  const scale = region.w * region.h > 60000 ? 2 : 3, aa = PIXEL
  const under = { d: 0, x: 0, y: 0 }
  // Their highlight lifts the face by 0.147 - 0.088 of its brightness: this much white over it.
  const white = g.dark ? 0.18 : 0.7
  const url = bake(shape, region, scale, g.ring.offset + g.ring.width + 3 * g.ring.radius, (f, x, y, out) => {
    const inside = sat(0.5 - f.d / aa)
    const lit = white * inside * highlight(f.d, f.y, g.highlightSpread, aa)
    const rim = 1 - exp(2 * g.rim.bias * rimLight(f.d, f.x, g.rim, aa))
    const ring = inside * ringShade(field(shape, x, y - g.ring.offset, under).d, g.ring)
    const alpha = 1 - (1 - lit) * (1 - rim) * (1 - ring)
    out[0] = out[1] = out[2] = alpha > 0 ? lit / alpha : 0
    out[3] = alpha
  })
  return `url(${url})`
}

// ── Filter ──

function buildFilter(id, spec) {
  const { w, h, dark, tint, tintAlpha } = spec
  const g = recipe(w, h, dark)
  const bleeds = g.bleed.opacity > 0
  const margin = ceil(max(24, g.outer.amount, bleeds ? g.bleed.amount : 0) + 8)
  const region = { w: w + 2 * margin, h: h + 2 * margin }
  const shape = { hw: w / 2, hh: h / 2, radii: spec.radii.map((r) => max(0.01, min(r, w / 2, h / 2))), ovalization: g.ovalization }

  // Red and green bend the page towards the edge normal; blue is where the outer refraction shows.
  const shift = ({ amount, height, opacity }, scale = 1) => bake(shape, region, scale, height, (f, x, y, out) => {
    const s = bevel(-f.d, amount, height) / (2 * abs(amount))
    out[0] = 0.50196 + s * f.x
    out[1] = 0.50196 + s * f.y
    out[2] = opacity * smooth(f.d, -1, 0)
  })
  const image = (href, result) => `<feImage href="${href}" x="0" y="0" width="${region.w}" height="${region.h}" preserveAspectRatio="none" result="${result}"/>`
  const matrix = (from, values, result) => `<feColorMatrix in="${from}" values="${values}" result="${result}"/>`
  const blur = (from, sigma, result, alpha = 1) => `<feGaussianBlur in="${from}" stdDeviation="${sigma.toFixed(2)}" result="${result}-b"/>` + matrix(result + '-b', '1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 0 ' + alpha, result)
  const displace = (from, map, amount, result) => `<feDisplacementMap in="${from}" in2="${map}" scale="${2 * abs(amount)}" xChannelSelector="R" yChannelSelector="G" result="${result}"/>`
  const within = (from, mask, result) => `<feComposite in="${from}" in2="${mask}" operator="in" result="${result}"/>`
  const over = (top, base, result) => `<feMerge result="${result}"><feMergeNode in="${base}"/><feMergeNode in="${top}"/></feMerge>`
  // The luminance ceiling, taken per channel, then the face's colour transfer.
  const ceiling = Array.from({ length: 33 }, (_, i) => (i / 32 * g.maxLuma / (g.maxLuma + (1 - g.maxLuma) * i / 32)).toFixed(4)).join(' ')
  // Per channel it also flattens colour, by its gain at the brightness glass usually sits over.
  const vivid = 1 + (1 - g.maxLuma) / g.maxLuma * (dark ? 0.2 : 0.85)
  const faceSteps = (from, result) => [
    `<feComponentTransfer in="${from}" result="${result}-held">${['R', 'G', 'B'].map((c) => `<feFunc${c} type="table" tableValues="${ceiling}"/>`).join('')}</feComponentTransfer>`,
    matrix(result + '-held', faceMatrix({ ...g.face, saturation: g.face.saturation * vivid }), result),
  ]

  // Two costs shape this graph. Chromium expands a result that is used twice into two copies of all
  // that is behind it, so the main line is used once at each step and only blurs of the page repeat.
  // And it hands every image to the GPU again on each frame, so images stay at 1x and few: whatever
  // else needs a crisp edge is in lighting() instead.
  const steps = [image(shift(g.inner), 'inner-map'), image(shift(g.outer), 'outer-map')]
  // The glass's own shape has to be cut here too: inside a rounded screen, Chromium ignores the corners
  // of any CSS clip around a backdrop filter.
  const around = { w: w + 2, h: h + 2 }
  const cut = bake(shape, around, 2, 2, (f, x, y, out) => {
    out[0] = out[1] = out[2] = 1
    out[3] = 0.5 - f.d / 0.5
  })
  // Inner refraction. Small glass is sharp inside; large glass blurs, more towards its centre.
  if (g.t > 0) {
    const near = 0.4 * g.t, deep = 0.8 * g.t
    const depthMap = bake(shape, region, 0.5, g.m, (f, x, y, out) => {
      const d = f.d + bevel(-f.d, g.inner.amount, g.inner.height)
      out[0] = sat((-1 - d) / (g.m / 2 - 1))
      out[1] = out[2] = 0
    })
    steps.push(
      image(depthMap, 'depth-map'), matrix('depth-map', toAlpha(0), 'depth'),
      blur('SourceGraphic', g.blurSigma * near, 'near-s'), blur('SourceGraphic', g.blurSigma * deep, 'deep-s'),
      displace('near-s', 'inner-map', g.inner.amount, 'near'), displace('deep-s', 'inner-map', g.inner.amount, 'deep'),
      within('deep', 'depth', 'deep-in'), over('deep-in', 'near', 'inner'),
    )
  } else {
    steps.push(displace('SourceGraphic', 'inner-map', g.inner.amount, 'inner'))
  }
  steps.push(
    // Lighten (or darken) towards the wide blur, then mix half of it in.
    blur('SourceGraphic', g.fill.sigma, 'fill-1', g.fill.blend), blur('SourceGraphic', g.fill.sigma, 'fill-2', g.fill.normal),
    `<feBlend in="fill-1" in2="inner" mode="${g.fill.mode}" result="blended"/>`, over('fill-2', 'blended', 'filled'),
    // The last point before the edge bends light in from outside.
    blur('SourceGraphic', g.blurSigma, 'soft'), displace('soft', 'outer-map', g.outer.amount, 'outer-0'),
    matrix('outer-map', toAlpha(2), 'outer-band'), within('outer-0', 'outer-band', 'outer'), over('outer', 'filled', 'bent'),
    ...faceSteps('bent', 'face'),
  )
  let top = 'face'
  if (bleeds) {
    // Surroundings glow into the glass where its face is bright (light) or dark (dark). The face's
    // brightness is read from the wide blur, which is most of it.
    const weight = `0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ${dark ? '-0.2126 -0.7152 -0.0722 0 1' : '0.2126 0.7152 0.0722 0 0'}`
    steps.push(
      image(shift({ amount: g.bleed.amount, height: g.bleed.amount, opacity: 0 }, 0.5), 'bleed-map'),
      blur('SourceGraphic', g.bleed.sigma, 'wide'), displace('wide', 'bleed-map', g.bleed.amount, 'bleed-0'),
      matrix('bleed-0', faceMatrix(g.bleed), 'bleed'),
      blur('SourceGraphic', g.fill.sigma, 'fill-3'), ...faceSteps('fill-3', 'tone-face'), matrix('tone-face', weight, 'tone'),
      `<feComponentTransfer in="tone" result="tone3"><feFuncA type="gamma" exponent="3" amplitude="${g.bleed.opacity.toFixed(3)}"/></feComponentTransfer>`,
      within('bleed', 'tone3', 'bleed-in'), over('bleed-in', 'face', 'bled'),
    )
    top = 'bled'
  }
  if (tint) {
    steps.push(`<feFlood flood-color="${tint.replace(/["<>&]/g, '')}" flood-opacity="${tintAlpha}" result="tint"/>`, over('tint', top, 'tinted'))
    top = 'tinted'
  }
  steps.push(`<feImage href="${cut}" x="${margin - 1}" y="${margin - 1}" width="${around.w}" height="${around.h}" preserveAspectRatio="none" result="cut"/>`, within(top, 'cut', 'out'))

  const holder = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  holder.innerHTML = `<filter id="${id}" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" x="0" y="0" width="${region.w}" height="${region.h}" color-interpolation-filters="sRGB">${steps.join('')}</filter>`
  // The shadow's Gaussian has sigma = radius / √2, and a CSS blur radius is two sigmas.
  const { opacity, radius, offset } = g.shadow
  return { id, node: holder.firstChild, margin, light: lighting(shape, g),
    shadow: `0 ${offset}px ${(radius * Math.SQRT2).toFixed(1)}px rgba(0, 0, 0, ${opacity.toFixed(3)})` }
}

// ── Elements ──

const filters = new Map()
let defs = null
let serial = 0

function filterFor(spec) {
  const key = JSON.stringify(spec)
  let filter = filters.get(key)
  if (filter) {
    filters.delete(key) // most recently used goes last
  } else {
    if (!defs?.isConnected) {
      defs = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      defs.setAttribute('aria-hidden', 'true')
      defs.style.cssText = 'position:fixed;width:0;height:0;pointer-events:none;overflow:hidden'
      document.body.append(defs)
      filters.clear()
    }
    filter = buildFilter('match-glass-' + ++serial, spec)
    defs.append(filter.node)
    if (filters.size > 120) {
      for (const [old, { id, node }] of filters) {
        if (filters.size <= 80) break
        if (document.querySelector(`[data-glass="${id}"]`)) continue
        node.remove()
        filters.delete(old)
      }
    }
  }
  filters.set(key, filter)
  return filter
}

const layerOf = (e) => e.querySelector(':scope > .m-liquid-layer')

function plain(e) {
  layerOf(e)?.remove()
  e.classList.remove('m-liquid')
  delete e.dataset.glass
}

function dress(e) {
  const w = Math.round(e.offsetWidth), h = Math.round(e.offsetHeight)
  if (!w || !h) return
  const root = e.closest('.match-root')
  const css = getComputedStyle(e)
  // An element with its own opacity or filter hides the page from its glass: keep the plain look.
  if (root?.dataset.platform !== 'ios' || css.getPropertyValue('--m-glass-live').trim() === 'off'
    || css.opacity !== '1' || css.filter !== 'none') return plain(e)
  const corner = (side) => { const v = css['border' + side + 'Radius']; return v.includes('%') ? parseFloat(v) / 100 * min(w, h) : parseFloat(v) || 0 }
  const value = (name) => css.getPropertyValue(name).trim()
  let tint = '', tintAlpha = 1
  if (e.classList.contains('m-glass-dark')) {
    tint = '#000'
    tintAlpha = 0.45
  } else if (e.classList.contains('m-btn-glass-prominent')) {
    tint = value('--m-tone') || value('--m-green')
  } else if (e.classList.contains('m-glass-tint')) {
    tint = value('--m-glass-tint') || value('--m-tone') || value('--m-green')
    tintAlpha = parseFloat(value('--m-glass-tint-alpha')) || 0.28
  }
  const radii = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((side) => min(corner(side), w / 2, h / 2))
  const filter = filterFor({ w, h, radii,
    dark: root.dataset.theme !== 'light' && !!root.dataset.theme, tint, tintAlpha })
  let layer = layerOf(e)
  if (layer && e.dataset.glass === filter.id) return
  if (!layer) {
    layer = document.createElement('span')
    layer.className = 'm-liquid-layer'
    layer.setAttribute('aria-hidden', 'true')
    e.append(layer)
  }
  const outset = (side) => -(parseFloat(css['border' + side + 'Width']) || 0)
  layer.style.setProperty('--m-liquid', `url(#${filter.id})`)
  layer.style.setProperty('--m-liquid-shadow', [filter.shadow, e.style.boxShadow].filter(Boolean).join(', '))
  layer.style.setProperty('--m-liquid-edge', ['Top', 'Right', 'Bottom', 'Left'].map((s) => outset(s) + 'px').join(' '))
  layer.style.setProperty('--m-liquid-reach', -filter.margin + 'px')
  layer.style.setProperty('--m-liquid-light', filter.light)
  e.dataset.glass = filter.id
  e.classList.add('m-liquid')
}

// Safari and Firefox accept url() in backdrop-filter and then draw nothing.
const supported = typeof ResizeObserver !== 'undefined' && typeof navigator !== 'undefined' && /Chrom(e|ium)\//.test(navigator.userAgent)
const sizes = supported ? new ResizeObserver((entries) => { for (const { target } of entries) dress(target) }) : null
// A canvas can hold thousands of surfaces; only those on screen, or close to it, hold a filter.
const nearby = supported ? new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    sizes.unobserve(target)
    if (isIntersecting) sizes.observe(target, { box: 'border-box' })
    else plain(target)
  }
}, { rootMargin: '300px' }) : null

/** Gives every glass surface under `root` live Liquid Glass while it is near the screen, and again
 *  whenever it changes size. Call it after each render: it picks up a new theme or tone as well. */
export function applyLiquidGlass(root) {
  if (!nearby || !root) return
  for (const e of root.querySelectorAll('.m-glass, .m-glass-dark')) {
    nearby.unobserve(e)
    nearby.observe(e)
  }
}
