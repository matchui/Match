// A JSX bundle can pass a browser preview and still fail to boot in a native
// session. Check source ids as well as built ids so stale assets cannot mask it.
export function checkRegistration({ schema, sources, bundles = [], native = [], fixtures = [] }) {
  const registered = new Set([...native, ...schema.screens.map(s => s.id)])
  const sourceIds = new Set(sources)
  const exempt = new Set(fixtures)
  const issues = []
  for (const id of new Set([...sources, ...bundles])) {
    if (exempt.has(id)) continue
    if (!registered.has(id)) issues.push(`${id}: missing from the native screen registry`)
    if (!sourceIds.has(id)) issues.push(`${id}: stale bundle without a JSX entry point`)
  }
  for (const { id, prefix } of schema.screens) {
    if (!sourceIds.has(id)) issues.push(`${id}: registered screen has no JSX entry point`)
    for (const section of ['Facts', 'Taps', 'Commands', 'Slots']) {
      const key = prefix + section
      if (!Array.isArray(schema[key])) issues.push(`${id}: missing schema section ${key}`)
    }
  }
  return issues
}
