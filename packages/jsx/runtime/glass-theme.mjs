// Fixed opaque backgrounds require fixed glass. Mixed media and adaptive
// system fills are deliberately left to visual tests.
export function fixedGlassScheme(screen) {
  if (!screen || typeof screen.bg !== 'string') return;
  const values = screen.bg
    .replace(/^radial:/, '')
    .split(',')
    .map((x) => x.trim());
  if (!values.every((v) => /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(v))) return;
  const levels = values.map((s) => {
    const n = parseInt(
      s.length === 4 ? s.slice(1).replace(/./g, '$&$&') : s.slice(1),
      16,
    );
    return 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  });
  const expected = levels.every((y) => y < 80)
    ? 'dark'
    : levels.every((y) => y > 190)
      ? 'light'
      : null;
  if (!expected) return;
  const hasGlass = (obj) =>
    obj &&
    typeof obj === 'object' &&
    (String(obj.sf ?? '').startsWith('glass') ||
      String(obj.s ?? obj.style ?? '').startsWith('glass') ||
      Object.values(obj).some(hasGlass));
  if (
    screen.tabs?.length ||
    screen.tb ||
    screen.sr ||
    screen.toolbar ||
    hasGlass(screen.body) ||
    hasGlass(screen.foot) ||
    hasGlass(screen.head) ||
    hasGlass(screen.sheet)
  )
    return expected;
}
