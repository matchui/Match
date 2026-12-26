# Watch design previews

MatchWatchView is an experimental renderer for precompiled Match screens. Include packages/ios/MatchWatch/MatchWatch.swift alongside MatchUI/MatchWire.swift and MatchUI/MatchVector.swift in a watchOS application target. Keep these separate from the iOS renderer.

Author the screen with Match JSX. Generate one MatchScreen per state and size on the build machine using createSession, setConfig('viewport', ...), update and screenJson. Bundle the JSON, decode it with the shared Swift wire model and present MatchWatchView(screen:dispatch:). Give actionable stacks or rows explicit action names. The host receives MatchTap values and chooses the next screen. JavaScript closures, effects and timers do not run on the watch.

The initial subset covers vertical stacks, centered rows, literal text, SF Symbols, fixed sizes, padding, spacing, corner radii, RGB hex fills and taps. Other primitives show a diagnostic. Other modifiers can be ignored. Use the Recall preview in MatchApps/apps/recall-watch as a working example. This host does not render navigation, tabs, sheets, live native slots or widgets.

## Review

- Compare 176×215 and 205×251. Preserve control hit areas by shortening decorative content first. Reserve room for the system clock.
- Test visible action labels with expectVisible in both sizes. Inspect the corners and the first viewport separately from wide phone checks.
- Verify on hardware before claiming wrist-down support, gesture behavior, recording continuity or battery life. Canvas uses an approximate clock inset.
- On dark companion screens set Screen scheme="dark" in JSX. In the design studio set theme="dark" and data-theme="dark" on match-glass. A dark page fill alone can leave the light glass recipe active. Check inactive tab labels, toolbar symbols and focused search against the rendered material.
