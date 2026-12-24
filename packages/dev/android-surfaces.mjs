// Early source checks complement MVClipAudit, which sees actual host clipping and density.
export function androidSurfaceIssues(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, s => s.replace(/[^\n]/g, ' '))
  const issues = []
  const report = (hit, rule, message) => issues.push({
    line: code.slice(0, hit.index).split('\n').length, rule, message,
  })
  // A bottom-gravity floating window ends above gesture navigation. Insetting
  // a child inside that window cannot extend its surface to the screen edge.
  for (const hit of code.matchAll(/(?:\bsetGravity\s*\(\s*|\b(?:window|attributes)\s*\.\s*gravity\s*=\s*)(?:android\.view\.)?Gravity\.BOTTOM\b/g)) {
    const scope = code.slice(0, hit.index).split(/\bfun\s+/).at(-1) + code.slice(hit.index).split(/\bfun\s+/)[0]
    if (/\b(?:Dialog\s*\(|window\b|Window\b)/.test(scope) &&
        /\b(?:setLayout\s*\([^,]+,\s*(?:[\w.]*WRAP_CONTENT|-2)|height\s*=\s*(?:[\w.]*WRAP_CONTENT|-2))\b/.test(scope)) {
      report(hit, 'android-sheet-insets', 'Use setSheetContent so the sheet paints behind navigation and insets its controls.')
    }
  }
  // For default Match chrome, reserve at least one elevation on each side
  // and two below for the Android spot shadow. Dynamic sizes use the device audit.
  for (const hit of code.matchAll(/\b(\w+)\.elevationDp\s*=\s*([\d.]+)f?\b/g)) {
    const elevation = Number(hit[2])
    const block = code.slice(code.lastIndexOf('{', hit.index) + 1, code.indexOf('}', hit.index))
    for (const [name, factor] of /** @type {[string, number][]} */ ([['marginH', 1], ['marginT', 1], ['marginB', 2]])) {
      const value = block.match(new RegExp(String.raw`\b${hit[1]}\.${name}\s*=\s*([^;\n}]+)`))?.[1]?.trim() ?? '0'
      if (/^[\d.]+f?$/.test(value) && parseFloat(value) < elevation * factor) {
        report(hit, 'android-shadow-room', `Reserve at least ${elevation * factor}dp in ${name} for the elevated surface.`)
      }
    }
  }
  return issues
}
