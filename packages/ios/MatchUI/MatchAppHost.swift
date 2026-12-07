import SwiftUI

/// Generic host view: boots any compiled Match JSX bundle (`<bundleName>.js`) inside JavaScriptCore
/// and renders its 12-primitive screen tree natively in SwiftUI.
@MainActor
public final class MatchAppModel: ObservableObject {
    @Published public private(set) var screen: MatchScreen?
    @Published public private(set) var errorMessage: String?
    private var runtime: MatchJSXRuntime?

    public init(bundleName: String) {
        guard let url = Bundle.main.url(forResource: bundleName, withExtension: "js"),
              let script = try? String(contentsOf: url, encoding: .utf8) else {
            errorMessage = "Missing bundle \(bundleName).js"
            return
        }
        do {
            let rt = try MatchJSXRuntime(script: script)
            self.runtime = rt
            self.screen = rt.screen()
        } catch {
            self.errorMessage = error.localizedDescription
        }
    }

    public func tap(_ action: String, _ arg: String) {
        guard let runtime else { return }
        _ = runtime.tap(action: action, arg: arg)
        _ = runtime.drainCommandsJson()
        withAnimation(.snappy(duration: 0.22)) {
            self.screen = runtime.screen()
        }
    }
}

public struct MatchAppHost: View {
    @StateObject private var model: MatchAppModel
    private let slot: (MatchSlot) -> AnyView

    public init(bundleName: String, @ViewBuilder slot: @escaping (MatchSlot) -> some View = { _ in EmptyView() }) {
        _model = StateObject(wrappedValue: MatchAppModel(bundleName: bundleName))
        self.slot = { AnyView(slot($0)) }
    }

    public var body: some View {
        let ctx = MatchRenderContext(onTap: model.tap, slot: slot)
        ZStack(alignment: .bottom) {
            if let bg = model.screen?.bg {
                MatchBackdrop(spec: bg).ignoresSafeArea()
            } else {
                Color.black.ignoresSafeArea()
            }

            if let err = model.errorMessage {
                Text(err).foregroundStyle(.red).padding()
            } else if let screen = model.screen {
                ScrollView(showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 14) {
                        ForEach(Array((screen.peek + screen.body).enumerated()), id: \.offset) { _, node in
                            MatchNodeView(node: node, ctx: ctx)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .padding(.bottom, screen.foot.isEmpty ? 24 : 96)
                }

                if !screen.foot.isEmpty {
                    VStack(spacing: 8) {
                        ForEach(Array(screen.foot.enumerated()), id: \.offset) { _, node in
                            MatchNodeView(node: node, ctx: ctx)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 8)
                }
            }
        }
        .preferredColorScheme(.dark)
        .sheet(isPresented: Binding(
            get: { model.screen?.sheet != nil },
            set: { if !$0, let sh = model.screen?.sheet { model.tap(sh.dismiss, "") } }
        )) {
            if let sh = model.screen?.sheet {
                ScrollView(showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 16) {
                        if let title = sh.title, !title.renderedString.isEmpty {
                            Text(title.renderedString).font(.title3.bold()).foregroundStyle(.white)
                        }
                        ForEach(Array(sh.body.enumerated()), id: \.offset) { _, node in
                            MatchNodeView(node: node, ctx: ctx)
                        }
                        if !sh.foot.isEmpty {
                            ForEach(Array(sh.foot.enumerated()), id: \.offset) { _, node in
                                MatchNodeView(node: node, ctx: ctx)
                            }
                        }
                    }
                    .padding(20)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .background(Color(red: 0.085, green: 0.09, blue: 0.088).ignoresSafeArea())
                .presentationDetents([.large, .medium])
                .presentationDragIndicator(.visible)
                .preferredColorScheme(.dark)
            }
        }
    }
}
