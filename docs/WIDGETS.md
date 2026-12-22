# Match Home Screen Widgets (iOS WidgetKit + Android AppWidget)

Write iOS Home Screen and Lock Screen widgets and Android AppWidgets once in Match JSX. Import from
`match-jsx`, the name the build and tsconfig alias to the `@matchui/jsx` package.

A widget compiles to the same wire as a screen (`MatchScreenWire` with a `widget` block), so the build
and `match ux-audit` cover it.

---

## 1. Authoring a Widget in JSX

Use `defineMatchWidget` and `<Widget>` from `match-jsx`:

```tsx
import { defineMatchWidget, lit } from 'match-jsx';
import { Widget, Stack, Row, Text, Button, Chart, Spacer } from 'match-jsx/components';

export const todayWidget = defineMatchWidget({
  id: 'today_widget',
  version: '1.0.0',
  families: ['small', 'medium', 'large'],
  render: ({ family, facts }) => (
    <Widget
      url="myapp://today"
      bg={['#14161F', '#1F2333']}
      accent="#F59E0B"
      scheme="dark"
      refreshMinutes={30}
      pad={14}
    >
      <Stack gap={6}>
        <Row justify="between">
          <Text style="eyebrow" tone="amber">{lit('TODAY')}</Text>
          <Text style="badge" tone="green">{lit(`${facts.streak ?? 0}d`)}</Text>
        </Row>
        <Text style="title" maxLines={2}>{lit(facts.title ?? 'Ready')}</Text>
        <Chart kind="bar" value={facts.progress ?? 0.5} color="#F59E0B" />
        {family !== 'small' && (
          <Row justify="end" url="myapp://item/42">
            <Button style="chip" label={lit('Continue')} href="myapp://play/42" />
          </Row>
        )}
      </Stack>
    </Widget>
  ),
});
```

### Supported Widget Families

| Match `WidgetFamily` | iOS WidgetKit | Android Size Bucket |
| --- | --- | --- |
| `'small'` | `.systemSmall` | `<= 220dp × <= 220dp` (2×2) |
| `'medium'` | `.systemMedium` | `> 220dp × <= 220dp` (4×2) |
| `'large'` | `.systemLarge` | `<= 480dp × > 220dp` (4×4) |
| `'extra-large'` | `.systemExtraLarge` | `> 480dp × > 220dp` (tablet) |
| `'accessory-circular'` | `.accessoryCircular` | — |
| `'accessory-rectangular'` | `.accessoryRectangular` | — |
| `'accessory-inline'` | `.accessoryInline` | — |

### Widget-Safe Primitives

The OS draws widgets from snapshots. Use:
- Layout: `<Stack>` (`v`/`h`/`z`), `<Row>`, `<Spacer>`, `<Divider>`
- Content: `<Text>` (including live `timer` countdowns on WidgetKit), `<Image>` (SF Symbols / local App Group images / initials), `<Chart>` (`bar`, `ring`, `bars`, `line`, `area`; `pie` and `donut` don't render in widgets)
- Navigation: `<Widget url="...">` (root tap target), `url` on any container, and `<Button href="...">`

Avoid interactive or scrolling primitives (`<Input>`, `<Toggle>`, `<List>`, `<Sheet>`, `<Dialog>`, `<Slot>`, tabs, pushed pages). When `screen.widget` is present, `match ux-audit` flags them, a widget without a `url` (`widget-missing-url`), and a payload over 24 KB (warning) or 64 KB (error, `widget-payload-size`).

---

## 2. iOS Integration (`MatchWidgetKit`)

Add the **`MatchWidgetKit`** library product from `packages/ios/Package.swift` to both your main app target and your Widget Extension target.

`MatchWidgetKit` references no `UIApplication` API, so it links into an extension (SwiftUI + WidgetKit only).

### In your host app (publish snapshots whenever data changes)

```swift
import MatchWidgetKit

let store = MatchWidgetStore(appGroup: "group.com.example.app")
MatchWidgetJSEvaluator.publishAll(
    bundleSource: widgetJsSource,
    bundleId: "today_widget",
    families: [.small, .medium, .large],
    factsJson: factsJson,
    store: store
)
```

`publishAll` also takes `widgetKind:` (default: `bundleId`) and `scheme:`. It runs the bundle in
JavaScriptCore, so it is only built where JavaScriptCore is available (the app, not the extension).

### In your Widget Extension

```swift
import WidgetKit
import SwiftUI
import MatchWidgetKit

struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(
            kind: "today_widget",
            provider: MatchWidgetTimelineProvider(
                widgetId: "today_widget",
                appGroup: "group.com.example.app",
                placeholder: { _ in MatchWidgetDocument(bg: "#14161F") }
            )
        ) { entry in
            MatchWidgetView(
                document: entry.document,
                family: entry.family,
                appGroup: "group.com.example.app"
            )
        }
        .configurationDisplayName("Today")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}
```

---

## 3. Android Integration (`match.widget`)

Include `packages/android/src/main/kotlin/match/widget/` and `packages/android/src/main/res/layout/match_widget_root.xml` in your Android app module. No Compose or Glance is needed.

Android has no widget evaluator: the app supplies each family's wire JSON (`smallWireJson` and so on)
itself. The provider draws the tree into a bitmap shown in one `ImageView`.

### In your host app (save snapshots & trigger update)

```kotlin
val store = MatchWidgetStore(context)
store.save("today_widget", MatchWidgetFamily.SMALL, smallWireJson)
store.save("today_widget", MatchWidgetFamily.MEDIUM, mediumWireJson)
store.save("today_widget", MatchWidgetFamily.LARGE, largeWireJson)
MatchWidgetStore.requestUpdate(context, TodayWidgetProvider::class.java)
```

### Your `AppWidgetProvider`

```kotlin
class TodayWidgetProvider : MatchWidgetProvider() {
    override val widgetId = "today_widget"
    override val rootLayoutId = R.layout.match_widget_root
    override val imageViewId = R.id.match_widget_image
}
```

Register `TodayWidgetProvider` in `AndroidManifest.xml` with `android.appwidget.action.APPWIDGET_UPDATE` and your `appwidget-provider` XML metadata. Resizing the widget on the launcher automatically calls `onAppWidgetOptionsChanged`, maps the new dp dimensions via `MatchWidgetFamily.fromDp(minW, minH)`, and renders the matching family snapshot.
