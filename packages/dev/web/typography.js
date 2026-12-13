// AX2 page theme. Each row holds [base size, UIKit points, UIKit line height, Views line height].
// UIFontMetrics from an iPhone 17 at accessibilityLarge and one-line MatchUIKit / layoutlib
// measurements. Size and line height are separate because both native engines round line boxes.
const styles = {
  display: [32, 44 + 1/3, 52, 46.5],
  title:   [17, 30,       35, 34],
  sub:     [13, 23 + 1/3, 28, 29],
  body:    [15, 27 + 1/3, 32, 31.5],
  label:   [13, 24,       28, 29],
  caption: [12, 24,       28, 28.5],
  hero:    [34, 51,       60, 48.5],
  value:   [17, 31,       37, 34],
  lead:    [15, 27 + 1/3, 32, 31.5],
  detail:  [13, 24,       28, 29],
  mono:    [13, 24,       28, 29],
  button:  [15, 28,       33, 31.5],
  eyebrow: [11, 24 + 2/3, 29, 26],
  badge:   [10, 22 + 1/3, 27, 23.5],
  chip:    [13, 24,       28, 29],
}

// FontScaleConverterFactory at fontScale 2.0 (layoutlib 16.2.3). Android applies
// the same nonlinear SP conversion to explicit sizes as to themed text.
const curve = [[0,0], [8,16], [10,20], [12,24], [14,26], [18,30], [20,34], [24,36], [30,38], [100,100]]
export function androidLargeSp(sp) {
  for (let i = 1; i < curve.length; i++) {
    const [end, to] = curve[i]
    if (sp > end) continue
    const [start, from] = curve[i - 1]
    return from + (sp - start) * (to - from) / (end - start)
  }
  return sp
}

export function largeTextMetrics(platform, style, explicitSize) {
  const android = platform === 'android'
  if (explicitSize != null) {
    const size = android ? androidLargeSp(explicitSize) : explicitSize
    // Android rounds ascent and descent separately at the lane's 2x density.
    const line = android ? (Math.round(size * 1.856) + Math.round(size * 0.488)) / 2
                         : Math.ceil(size * 1.17 - 0.1)
    return { size, line }
  }
  const [base, iosSize, iosLine, androidLine] = Object.hasOwn(styles, style) ? styles[style] : styles.body
  return android ? { size: androidLargeSp(base), line: androidLine } : { size: iosSize, line: iosLine }
}
