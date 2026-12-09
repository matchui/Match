import UIKit
import MatchUIKit

// What an app module does with the engine: its own theme, words and slot; screens in, taps out.
struct MatchNode {}          // the app has types with the engine's names; they must not collide
@MainActor func run() throws {
let theme = MUTheme()
theme.tones = ["ink": .white]
theme.fills = ["": (fill: .systemGreen, ink: .black)]
theme.textStyles = ["body": MUTextStyle(size: 15, weight: .semibold)]
theme.icon = { $0 == "trail" ? "figure.hiking" : nil }
MatchText.resolver = { t in t.key.map { "tr(" + $0 + ")" } ?? "\(t.num ?? [])" }
let json = #"{"v":1,"lead":null,"peek":[],"body":[{"t":"text","k":"hello.key","args":[{"v":"x"}],"s":"body"},{"t":"text","n":[1,2.5,1,0],"s":"value"},{"t":"slot","slot":"map"},{"t":"button","label":{"k":"go.key"},"tap":{"a":"go","x":""}}],"foot":[]}"#
let screen = try JSONDecoder().decode(MatchScreen.self, from: Data(json.utf8))
let v = MUFragmentView(theme: theme)
v.onTap = { a, x in print(a, x) }
v.slot = { s in true ? UIView() : nil }
v.set(screen.body, vectors: screen.vecs ?? [:])
let h = v.height(forWidth: 320)
v.refresh()
func labels(_ x: UIView) -> [String] { ((x as? UILabel)?.text.map { [$0] } ?? []) + x.subviews.flatMap(labels) }
print("height", h, labels(v))
}
try MainActor.assumeIsolated { try run() }
