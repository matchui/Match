import Foundation

/// App-supplied localization and unit hooks for formatting `MatchText` wire values directly inside
/// `MatchUIKit` without duplicating a parallel text/number model in the host app.
@MainActor
public struct MULocale {
    public var tr: (String) -> String
    public var hasKey: (String) -> Bool
    public var number: (_ value: Double, _ digits: Int) -> String
    public var localeCode: () -> String
    public var unitKey: (Int) -> String?
    public var isPercentUnit: (Int) -> Bool
    public var arrivedKey: String

    public init(
        tr: @escaping (String) -> String,
        hasKey: @escaping (String) -> Bool = { _ in true },
        number: @escaping (Double, Int) -> String,
        localeCode: @escaping () -> String,
        unitKey: @escaping (Int) -> String?,
        isPercentUnit: @escaping (Int) -> Bool = { _ in false },
        arrivedKey: String = "navigate.arrived"
    ) {
        self.tr = tr
        self.hasKey = hasKey
        self.number = number
        self.localeCode = localeCode
        self.unitKey = unitKey
        self.isPercentUnit = isPercentUnit
        self.arrivedKey = arrivedKey
    }
}

/// Formats Match wire numbers (`[kind, value, decimals, unit]`) and `MatchText` trees in the app's
/// active language and units. Call `MUFormat.install(...)` once at launch.
@MainActor
public enum MUFormat {
    private static var locale: MULocale?
    private static var timeFormatter: DateFormatter?

    public static func install(_ locale: MULocale) {
        self.locale = locale
        MatchText.resolver = { t in MainActor.assumeIsolated { string(t) } }
    }

    public static func clock(_ seconds: Double) -> String {
        let s = max(0, Int(seconds.rounded(.down)))
        let h = s / 3600, m = (s % 3600) / 60, ss = s % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, ss) : String(format: "%d:%02d", m, ss)
    }

    public static func shortTime(_ epochSeconds: Double) -> String {
        let code = locale?.localeCode() ?? Locale.current.identifier
        let f: DateFormatter
        if let cached = timeFormatter, cached.locale.identifier == code {
            f = cached
        } else {
            f = DateFormatter()
            f.locale = Locale(identifier: code)
            f.timeStyle = .short
            f.dateStyle = .none
            timeFormatter = f
        }
        return f.string(from: Date(timeIntervalSince1970: epochSeconds))
    }

    /// Canonical wire codes from `Shared/match-ui-schema.json` (`numKinds`).
    private enum NumKind: Int {
        case dash = 0
        case number = 1
        case clock = 2
        case time = 3
        case arrived = 4
    }

    /// Formats a wire number tuple `[kind, value, decimals, unit]`.
    public static func num(_ n: [Double]) -> String {
        guard let loc = locale, n.count >= 4, let kind = NumKind(rawValue: Int(n[0])) else { return "" }
        let val = n[1], decimals = Int(n[2]), unit = Int(n[3])
        let value: String
        switch kind {
        case .dash: return "—"
        case .arrived: return loc.tr(loc.arrivedKey)
        case .time: return shortTime(val)
        case .clock: value = clock(val)
        case .number: value = loc.number(val, decimals)
        }
        guard (kind == .number || kind == .clock), let key = loc.unitKey(unit) else { return value }
        return value + (loc.isPercentUnit(unit) ? "" : "\u{00A0}") + loc.tr(key)
    }

    public static func string(_ t: MatchText) -> String {
        if let n = t.num { return num(n) }
        if let spans = t.spans, !spans.isEmpty { return spans.map(string).joined() }
        if let literal = t.literal { return literal }
        guard let key = t.key, let loc = locale else { return t.key ?? "" }
        let template = t.fallback.flatMap { loc.hasKey(key) ? nil : $0 } ?? loc.tr(key)
        let rawArgs = t.args ?? []
        if rawArgs.isEmpty { return template }
        let args: [CVarArg] = rawArgs.map { a -> CVarArg in
            switch a {
            case .num(let n): return num(n)
            case .literal(let s): return s
            case .key(let k): return loc.tr(k)
            case .int(let i): return i
            case .text(let inner): return string(inner)
            }
        }
        return String(format: template, locale: Locale(identifier: loc.localeCode()), arguments: args)
    }
}
