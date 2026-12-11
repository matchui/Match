import Foundation

/// Dotted versions ("1.25", "0.1.55") and ranges over them (">=1.25 <1.27"): what a bundle's
/// `requires.app` is written in. The rules are `packages/jsx/version-range.mjs`; this, the Kotlin
/// twin and the server all run `packages/jsx/test/version-range.vectors.json`.
public enum MatchVersion {
    /// A segment is a number when it is 1 to 9 ASCII digits; anything else counts as 0.
    private static func segment(_ part: Substring) -> Int? {
        guard (1...9).contains(part.utf8.count), part.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }) else { return nil }
        return Int(part)
    }

    /// The first four segments; a missing or non-numeric one is 0. Surrounding whitespace is ignored.
    static func parse(_ version: String) -> [Int] {
        var out = [0, 0, 0, 0]
        let parts = version.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: ".", omittingEmptySubsequences: false)
        for (i, part) in parts.prefix(4).enumerated() { out[i] = segment(part) ?? 0 }
        return out
    }

    private static func compare(_ l: [Int], _ r: [Int]) -> Int {
        for i in 0..<4 where l[i] != r[i] { return l[i] < r[i] ? -1 : 1 }
        return 0
    }

    /// -1, 0 or 1.
    public static func compare(_ a: String, _ b: String) -> Int { compare(parse(a), parse(b)) }

    private static let operators = [">=", "<=", ">", "<", "="]

    /// A range's comparators (none: any version), or nil when the range is malformed. Inside a
    /// range a version is strict: 1 to 4 segments, each 1 to 9 digits.
    private static func comparators(_ range: String) -> [(op: String, version: [Int])]? {
        let text = range.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty || text == "*" { return [] }
        var out: [(String, [Int])] = []
        for token in text.split(whereSeparator: { $0.isWhitespace }) {
            let op = operators.first { token.hasPrefix($0) } ?? ""
            let version = token.dropFirst(op.count)
            let parts = version.split(separator: ".", omittingEmptySubsequences: false)
            guard (1...4).contains(parts.count), parts.allSatisfy({ segment($0) != nil }) else { return nil }
            out.append((op.isEmpty ? "=" : op, parse(String(version))))
        }
        return out
    }

    /// Whether `range` is empty, `*`, or a list of well-formed comparators.
    public static func isValid(range: String) -> Bool { comparators(range) != nil }

    /// Whether `version` meets every comparator of `range`. An empty range or `*` takes any
    /// version; a malformed range takes none.
    public static func satisfies(_ version: String, range: String) -> Bool {
        guard let all = comparators(range) else { return false }
        let v = parse(version)
        return all.allSatisfy { c in
            let order = compare(v, c.version)
            switch c.op {
            case ">=": return order >= 0
            case "<=": return order <= 0
            case ">": return order > 0
            case "<": return order < 0
            default: return order == 0
            }
        }
    }
}
