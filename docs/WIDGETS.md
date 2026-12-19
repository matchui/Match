# Match Home Screen Widgets (iOS WidgetKit + Android AppWidget)

Author iOS Home Screen / Lock Screen widgets and Android AppWidgets once in **Match JSX** (`@matchui/jsx`).

Widgets compile to the exact same **Match Wire v1** JSON contract (`MatchScreenWire` with a `widget` metadata block), so they work with Match's existing build pipeline, `match ux-audit`, and snapshot testing.

---

## 1. Authoring a Widget in JSX

Use `defineMatchWidget` and `<Widget>` from `match-jsx`:

```tsx
import { defineMatchWidget, lit, useWidgetFamily } from 'match-jsx';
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

Home screen widgets are snapshot-rendered by the OS (strict memory & IPC budgets). Use:
- Layout: `<Stack>` (`v`/`h`/`z`), `<Row>`, `<Spacer>`, `<Divider>`
- Content: `<Text>` (including live `timer` countdowns on WidgetKit), `<Image>` (SF Symbols / local App Group images / initials), `<Chart>` (`bar`, `ring`, `bars`, `line`, `area`)
- Navigation: `<Widget url="...">` (root tap target), `url` on any container, and `<Button href="...">`

Avoid interactive/scrollable screen primitives (`<Input>`, `<Toggle>`, `<List>`, `<Sheet>`, `<Dialog>`, tabs, or pushed pages) — `match ux-audit` automatically flags them when `screen.widget` is present.

---

## 2. iOS Integration (`MatchWidgetKit`)

Add the **`MatchWidgetKit`** library product from `packages/ios/Package.swift` to both your main app target and your Widget Extension target.

`MatchWidgetKit` is strictly App-Extension safe (`APPLICATION_EXTENSION_API_ONLY = YES`, zero `UIApplication` references, pure SwiftUI + WidgetKit).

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

### In your Widget Extension (~12 lines)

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

Include `packages/android/src/main/kotlin/match/widget/` and `packages/android/src/main/res/layout/match_widget_root.xml` in your Android app module (zero Jetpack Compose or Glance compiler plugin required).

### In your host app (save snapshots & trigger update)

```kotlin
val store = MatchWidgetStore(context)
store.save("today_widget", MatchWidgetFamily.SMALL, smallWireJson)
store.save("today_widget", MatchWidgetFamily.MEDIUM, mediumWireJson)
store.save("today_widget", MatchWidgetFamily.LARGE, largeWireJson)
MatchWidgetStore.requestUpdate(context, TodayWidgetProvider::class.java)
```

### Your `AppWidgetProvider` (~10 lines)

```kotlin
class TodayWidgetProvider : MatchWidgetProvider() {
    override val widgetId = "today_widget"
    override val rootLayoutId = R.layout.match_widget_root
    override val imageViewId = R.id.match_widget_image
}
```

Register `TodayWidgetProvider` in `AndroidManifest.xml` with `android.appwidget.action.APPWIDGET_UPDATE` and your `appwidget-provider` XML metadata. Resizing the widget on the launcher automatically calls `onAppWidgetOptionsChanged`, maps the new dp dimensions via `MatchWidgetFamily.fromDp(minW, minH)`, and renders the matching family snapshot.
