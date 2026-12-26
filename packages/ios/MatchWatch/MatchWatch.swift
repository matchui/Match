import SwiftUI

// Build with MatchUI/MatchWire.swift and MatchUI/MatchVector.swift.
// Screens are compiled on the build machine. Named actions belong to the watch host.
enum MatchStyle {
  static func color(_ raw: String?) -> Color? {
    guard let raw, raw.count == 7, raw.first == "#", let n = Int(raw.dropFirst(), radix: 16) else {
      return nil
    }
    return Color(
      red: Double(n >> 16) / 255, green: Double((n >> 8) & 255) / 255, blue: Double(n & 255) / 255)
  }
}

public struct MatchWatchView: View {
  public let screen: MatchScreen
  public let dispatch: (MatchTap) -> Void
  public let values: [String: String]
  public init(
    screen: MatchScreen, values: [String: String] = [:], dispatch: @escaping (MatchTap) -> Void
  ) {
    self.values = values
    self.screen = screen
    self.dispatch = dispatch
  }
  public var body: some View {
    ScrollView {
      VStack(spacing: 0) { children(screen.body) }.frame(maxWidth: .infinity)
    }.background((MatchStyle.color(screen.bg) ?? .black).ignoresSafeArea())
  }
  private func children(_ nodes: [MatchNode]?) -> some View {
    let items = nodes ?? []
    return ForEach(items.indices, id: \.self) { i in
      let node = items[i]
      if let tap = node.tap {
        Button {
          dispatch(tap)
        } label: {
          content(node).contentShape(Rectangle())
        }.buttonStyle(.plain)
      } else {
        content(node)
      }
    }
  }
  private func content(_ node: MatchNode) -> AnyView {
    switch node.kind {
    case .stack(let s):
      let align: HorizontalAlignment =
        s.align == "center" ? .center : s.align == "end" ? .trailing : .leading
      return AnyView(
        VStack(alignment: align, spacing: s.gap ?? 0) { children(s.children) }
          .padding(.horizontal, s.padX ?? s.pad ?? 0).padding(.vertical, s.padY ?? s.pad ?? 0)
          .frame(width: s.w.map { CGFloat($0) }, height: s.h.map { CGFloat($0) })
          .frame(
            maxWidth: s.fill == true && s.w == nil ? .infinity : nil,
            alignment: Alignment(horizontal: align, vertical: .center)
          )
          .background(MatchStyle.color(s.bg) ?? .clear).clipShape(
            RoundedRectangle(cornerRadius: s.radius ?? 0)))
    case .row(let r):
      return AnyView(
        HStack(spacing: r.gap ?? 0) { children(r.children) }
          .padding(.horizontal, r.padX ?? r.pad ?? 0).padding(.vertical, r.padY ?? r.pad ?? 0)
          .frame(width: r.w.map { CGFloat($0) }, height: r.h.map { CGFloat($0) })
          .background(MatchStyle.color(r.bg) ?? .clear).clipShape(
            RoundedRectangle(cornerRadius: r.radius ?? 0)))
    case .text(let t):
      return AnyView(
        Text(verbatim: values[t.literal ?? ""] ?? t.literal ?? t.key ?? "")
          .font(
            .system(
              size: t.size ?? 15,
              weight: t.weight == "bold" ? .bold : t.weight == "medium" ? .medium : .regular)
          )
          .foregroundStyle(MatchStyle.color(t.color) ?? .white).minimumScaleFactor(0.8))
    case .image(let i):
      return AnyView(
        Image(systemName: i.sfSymbol ?? i.icon ?? "questionmark")
          .font(.system(size: i.size ?? 18)).foregroundStyle(MatchStyle.color(i.color) ?? .white))
    default: return AnyView(Text("Unsupported Match element").foregroundStyle(.orange))
    }
  }
}
