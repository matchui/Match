// Pass to Playwright locator.evaluate on a group of equivalent single-line fields.
// The selector is independent of the layout class that sets the row height.
export function measureSettingsRows(group, selector = ':scope > .field') {
  const rows = Array.from(group.querySelectorAll(selector), el => ({
    label: el.firstElementChild?.textContent.trim() || '?',
    height: el.getBoundingClientRect().height,
  }))
  const issues = []
  if (rows.length < 2) issues.push('Expected at least two settings rows')
  for (const row of rows) {
    if (row.height < 44) issues.push(row.label + ' is shorter than 44 pt')
  }
  const heights = rows.map(row => row.height)
  if (Math.max(...heights) - Math.min(...heights) > 1)
    issues.push('Unequal single-line rows ' + rows.map(r => r.label + ' ' + r.height + ' pt').join(', '))
  return { rows, issues }
}
