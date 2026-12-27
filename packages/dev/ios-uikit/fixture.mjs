import { tapPair } from '../fixture-taps.mjs'

// UIKit replays the same inputs as Canvas by default. nativeTaps is an
// explicit replacement sequence for fixtures that need a different route.
export function harnessCase(c, renderer, { fast, wait } = {}) {
  const uikit = renderer === 'uikit'
  const taps = uikit ? (c.nativeTaps ?? c.taps ?? []).map(tapPair) : []
  for (const [i, [action]] of taps.entries()) {
    if (!action) throw Error(`${c.name}: empty fixture tap #${i + 1}`)
  }
  const deterministic = c.strictTaps || taps.length || c.events?.length || c.clock != null
  return {
    name: c.name, facts: JSON.stringify(c.facts ?? {}), taps,
    events: uikit ? c.events?.map(event => JSON.stringify(event)) : undefined,
    clock: uikit && deterministic ? (c.clock ?? 0) : undefined,
    drive: c.drive, scrollY: c.scrollY,
    expect: c.expect ?? c.expectText,
    expectFits: c.expectFits, expectCentered: c.expectCentered,
    expectPages: c.expectPages, expectSheet: c.expectSheet ?? undefined,
    expectNoSheet: c.expectSheet === null, swipe: c.swipe,
    fast: uikit && !!deterministic && !!fast, wait,
  }
}
