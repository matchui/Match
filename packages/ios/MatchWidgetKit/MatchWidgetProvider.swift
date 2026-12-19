import Foundation
#if canImport(WidgetKit)
import WidgetKit
import SwiftUI

/// A WidgetKit timeline entry backed by a Match Wire v1 widget document.
public struct MatchWidgetEntry: TimelineEntry {
    public let date: Date
    public let document: MatchWidgetDocument
    public let family: MatchWidgetFamily
    public let isPlaceholder: Bool

    public init(
        date: Date = Date(),
        document: MatchWidgetDocument,
        family: MatchWidgetFamily,
        isPlaceholder: Bool = false
    ) {
        self.date = date
        self.document = document
        self.family = family
        self.isPlaceholder = isPlaceholder
    }
}

/// Ready-to-use `TimelineProvider` for Match JSX widgets.
///
/// Minimal iOS Widget Extension integration (~12 lines):
/// ```swift
/// struct MyWidget: Widget {
///     var body: some WidgetConfiguration {
///         StaticConfiguration(
///             kind: "today_widget",
///             provider: MatchWidgetTimelineProvider(
///                 widgetId: "today_widget",
///                 appGroup: "group.com.example.app",
///                 placeholder: { family in myPlaceholderDocument(family) }
///             )
///         ) { entry in
///             MatchWidgetView(document: entry.document, family: entry.family, appGroup: "group.com.example.app")
///         }
///         .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
///     }
/// }
/// ```
public struct MatchWidgetTimelineProvider: TimelineProvider {
    public let widgetId: String
    public let store: MatchWidgetStore
    public let placeholderBuilder: @Sendable (MatchWidgetFamily) -> MatchWidgetDocument
    public let fallbackRefreshMinutes: Double

    public init(
        widgetId: String,
        appGroup: String,
        fallbackRefreshMinutes: Double = 30,
        placeholder: @escaping @Sendable (MatchWidgetFamily) -> MatchWidgetDocument
    ) {
        self.widgetId = widgetId
        self.store = MatchWidgetStore(appGroup: appGroup)
        self.fallbackRefreshMinutes = fallbackRefreshMinutes
        self.placeholderBuilder = placeholder
    }

    public func placeholder(in context: Context) -> MatchWidgetEntry {
        let fam = MatchWidgetFamily(widgetKitFamily: context.family)
        return MatchWidgetEntry(
            date: Date(),
            document: placeholderBuilder(fam),
            family: fam,
            isPlaceholder: true
        )
    }

    public func getSnapshot(in context: Context, completion: @escaping (MatchWidgetEntry) -> Void) {
        let fam = MatchWidgetFamily(widgetKitFamily: context.family)
        let doc = store.load(widgetId: widgetId, family: fam) ?? placeholderBuilder(fam)
        completion(MatchWidgetEntry(date: Date(), document: doc, family: fam))
    }

    public func getTimeline(in context: Context, completion: @escaping (Timeline<MatchWidgetEntry>) -> Void) {
        let fam = MatchWidgetFamily(widgetKitFamily: context.family)
        let doc = store.load(widgetId: widgetId, family: fam) ?? placeholderBuilder(fam)
        let minutes = max(5, doc.widget?.refreshMinutes ?? fallbackRefreshMinutes)
        let nextRefresh = Calendar.current.date(byAdding: .minute, value: Int(minutes), to: Date())
            ?? Date().addingTimeInterval(minutes * 60)
        let entry = MatchWidgetEntry(date: Date(), document: doc, family: fam)
        completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
    }
}
#endif
