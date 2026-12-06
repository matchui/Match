// Pure-Node PNG decoder & structural/pixel parity comparator for Match UI
// fast web render vs native SwiftUI / Compose renders. Zero external deps.

import fs from 'node:fs'
import zlib from 'node:zlib'

function paeth(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

/** Decode an 8-bit RGB/RGBA/Gray/GrayA PNG into { width, height, rgba: Uint8Array }. */
export function decodePng(filePath) {
  const buf = fs.readFileSync(filePath)
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) {
    throw new Error('Not a PNG file: ' + filePath)
  }
  let pos = 8
  let width = 0, height = 0, bitDepth = 0, colorType = 0
  const idats = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('ascii', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    pos += 12 + len
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
    } else if (type === 'IDAT') {
      idats.push(data)
    } else if (type === 'IEND') {
      break
    }
  }
  if (bitDepth !== 8) throw new Error(`Unsupported PNG bitDepth=${bitDepth} in ${filePath}`)
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 0 ? 1 : 0
  if (!channels) throw new Error(`Unsupported PNG colorType=${colorType} in ${filePath}`)

  const raw = zlib.inflateSync(Buffer.concat(idats))
  const stride = width * channels
  const unfilt = new Uint8Array(height * stride)
  let src = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[src++]
    const rowOff = y * stride
    const prevOff = (y - 1) * stride
    for (let x = 0; x < stride; x++) {
      const byte = raw[src++]
      const a = x >= channels ? unfilt[rowOff + x - channels] : 0
      const b = y > 0 ? unfilt[prevOff + x] : 0
      const c = (x >= channels && y > 0) ? unfilt[prevOff + x - channels] : 0
      let v
      if (filter === 0) v = byte
      else if (filter === 1) v = (byte + a) & 0xff
      else if (filter === 2) v = (byte + b) & 0xff
      else if (filter === 3) v = (byte + ((a + b) >> 1)) & 0xff
      else if (filter === 4) v = (byte + paeth(a, b, c)) & 0xff
      else throw new Error(`Unknown PNG filter ${filter}`)
      unfilt[rowOff + x] = v
    }
  }

  const rgba = new Uint8Array(width * height * 4)
  if (channels === 4) {
    rgba.set(unfilt)
  } else if (channels === 3) {
    for (let i = 0, j = 0; i < unfilt.length; i += 3, j += 4) {
      rgba[j] = unfilt[i]
      rgba[j + 1] = unfilt[i + 1]
      rgba[j + 2] = unfilt[i + 2]
      rgba[j + 3] = 255
    }
  } else if (channels === 2) {
    for (let i = 0, j = 0; i < unfilt.length; i += 2, j += 4) {
      rgba[j] = rgba[j + 1] = rgba[j + 2] = unfilt[i]
      rgba[j + 3] = unfilt[i + 1]
    }
  } else {
    for (let i = 0, j = 0; i < unfilt.length; i++, j += 4) {
      rgba[j] = rgba[j + 1] = rgba[j + 2] = unfilt[i]
      rgba[j + 3] = 255
    }
  }
  return { width, height, rgba }
}

/**
 * Compare two PNG screenshots (fast web render vs native render).
 * Returns dimensions, height delta %, overlapping RGB MAE %, and 8x8 block SSIM (0..1).
 */
export function comparePngs(fastPath, nativePath) {
  const a = decodePng(fastPath)
  const b = decodePng(nativePath)
  const w = Math.min(a.width, b.width)
  const h = Math.min(a.height, b.height)
  const maxH = Math.max(a.height, b.height, 1)
  const heightDiffPx = Math.abs(a.height - b.height)
  const heightDiffPct = (heightDiffPx / Math.max(b.height, 1)) * 100

  // RGB Mean Absolute Error over overlapping region (downsampled 2x for speed, still exact trend)
  let sumAbs = 0
  let diffPx = 0
  let count = 0
  for (let y = 0; y < h; y += 2) {
    const aRow = y * a.width * 4
    const bRow = y * b.width * 4
    for (let x = 0; x < w; x += 2) {
      const ai = aRow + x * 4
      const bi = bRow + x * 4
      const dr = Math.abs(a.rgba[ai] - b.rgba[bi])
      const dg = Math.abs(a.rgba[ai + 1] - b.rgba[bi + 1])
      const db = Math.abs(a.rgba[ai + 2] - b.rgba[bi + 2])
      const d = (dr + dg + db) / 3
      sumAbs += d
      if (d > 16) diffPx++
      count++
    }
  }
  const maePct = count ? (sumAbs / (count * 255)) * 100 : 100
  const diffPixelPct = count ? (diffPx / count) * 100 : 100

  // 8x8 block luminance SSIM over overlapping area (penalized by height overlap ratio)
  const B = 8
  const C1 = (0.01 * 255) ** 2
  const C2 = (0.03 * 255) ** 2
  let ssimSum = 0
  let blocks = 0
  for (let by = 0; by + B <= h; by += B) {
    for (let bx = 0; bx + B <= w; bx += B) {
      let ma = 0, mb = 0
      const la = new Float32Array(B * B)
      const lb = new Float32Array(B * B)
      let k = 0
      for (let dy = 0; dy < B; dy++) {
        const aRow = (by + dy) * a.width * 4
        const bRow = (by + dy) * b.width * 4
        for (let dx = 0; dx < B; dx++) {
          const ai = aRow + (bx + dx) * 4
          const bi = bRow + (bx + dx) * 4
          const va = 0.299 * a.rgba[ai] + 0.587 * a.rgba[ai + 1] + 0.114 * a.rgba[ai + 2]
          const vb = 0.299 * b.rgba[bi] + 0.587 * b.rgba[bi + 1] + 0.114 * b.rgba[bi + 2]
          la[k] = va
          lb[k] = vb
          ma += va
          mb += vb
          k++
        }
      }
      ma /= k
      mb /= k
      let va = 0, vb = 0, cov = 0
      for (let i = 0; i < k; i++) {
        const da = la[i] - ma
        const db = lb[i] - mb
        va += da * da
        vb += db * db
        cov += da * db
      }
      va /= k - 1
      vb /= k - 1
      cov /= k - 1
      const num = (2 * ma * mb + C1) * (2 * cov + C2)
      const den = (ma * ma + mb * mb + C1) * (va + vb + C2)
      ssimSum += num / den
      blocks++
    }
  }
  const overlapSsim = blocks ? ssimSum / blocks : 0
  const heightOverlap = h / maxH
  const ssim = overlapSsim * heightOverlap

  return {
    fastSize: [a.width, a.height],
    nativeSize: [b.width, b.height],
    heightDiffPx,
    heightDiffPct: Number(heightDiffPct.toFixed(1)),
    maePct: Number(maePct.toFixed(2)),
    diffPixelPct: Number(diffPixelPct.toFixed(1)),
    overlapSsim: Number(overlapSsim.toFixed(4)),
    ssim: Number(ssim.toFixed(4)),
  }
}
