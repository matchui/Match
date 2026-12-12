import AppKit

final class Root: NSView {
    override var isFlipped: Bool { true }
    // A flat background needs no full-window bitmap.
    override var wantsUpdateLayer: Bool { true }
    override func updateLayer() {
        layer?.backgroundColor = window?.backgroundColor.cgColor
    }
}

MainActor.assumeIsolated {
    let preparation = Preparation()
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    let window = autoreleasepool { () -> NSWindow in
        let size = NSSize(width: 1280, height: 800)
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                              styleMask: [.borderless], backing: .buffered, defer: false)
        window.colorSpace = .sRGB
        window.hasShadow = false
        window.title = "Match AppKit"
        window.backgroundColor = NSColor(srgbRed: 243/255, green: 244/255, blue: 246/255, alpha: 1)
        window.center()
        let root = Root(frame: NSRect(origin: .zero, size: size))
        root.wantsLayer = true
        window.contentView = root
        let runtime = preparation.take()
        let list = preparation.list
        let left: CGFloat = list ? 0 : 240
        let inset: CGFloat = list ? 0 : 24
        let top: CGFloat = list ? 44 : 64
        let header = MatchCanvas()
        header.set(runtime.screen(part: "header")!.body, width: size.width - left)
        header.setFrameOrigin(NSPoint(x: left, y: 0))
        root.addSubview(header)
        if !list {
            let sidebar = MatchCanvas()
            sidebar.set(runtime.screen(part: "sidebar")!.body, width: left)
            root.addSubview(sidebar)
        }
        let scroll = NSScrollView(frame: NSRect(x: left + inset, y: top, width: size.width - left - 2 * inset, height: size.height - top))
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.scrollerStyle = .overlay
        scroll.automaticallyAdjustsContentInsets = false
        scroll.contentInsets = NSEdgeInsets(top: inset, left: 0, bottom: inset, right: 0)
        root.addSubview(scroll)
        let orders = MatchCanvas()
        let summary = list ? [] : runtime.screen(part: "summary")!.body
        orders.set(summary, width: scroll.contentSize.width, count: preparation.rows, rowHeight: 52) { range in
            precondition(runtime.update(factsJSON: "{\"start\":\(range.lowerBound),\"end\":\(range.upperBound)}"))
            return runtime.screen(part: "rows")!.body
        }
        scroll.documentView = orders
        scroll.contentView.scroll(to: NSPoint(x: 0, y: -inset))
        scroll.reflectScrolledClipView(scroll.contentView)
        // The wire palette is 8-bit sRGB. Keep the full display scale while
        // avoiding half-float backing stores for solid fills and text.
        for canvas in root.subviews.compactMap({ $0 as? MatchCanvas }) + [orders] {
            canvas.wantsLayer = true
            canvas.layer?.contentsFormat = .RGBA8Uint
        }
        root.layoutSubtreeIfNeeded()
        orders.prepare(scroll.documentVisibleRect)
        precondition(!orders.mounted.isEmpty || preparation.rows == 0)
        window.makeKeyAndOrderFront(nil)
        window.displayIfNeeded()

        if CommandLine.arguments.contains("--verify") {
            precondition(orders.top == (list ? 0 : 524))
            precondition(orders.bounds.height == orders.top + CGFloat(preparation.rows) * 52)
            if let i = CommandLine.arguments.firstIndex(of: "--snapshot") {
                let image = root.bitmapImageRepForCachingDisplay(in: root.bounds)!
                root.cacheDisplay(in: root.bounds, to: image)
                try! image.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[i+1]))
            }
            for i in [0, preparation.rows - 1, preparation.rows / 2, 2, 0] {
                let y = orders.top + CGFloat(i) * 52
                scroll.contentView.scroll(to: NSPoint(x: 0, y: min(y, orders.bounds.height - scroll.contentSize.height)))
                scroll.reflectScrolledClipView(scroll.contentView)
                orders.needsDisplay = true
                // Draw synchronously, independent of the WindowServer refresh cycle.
                let image = root.bitmapImageRepForCachingDisplay(in: root.bounds)!
                root.cacheDisplay(in: root.bounds, to: image)
                if i == preparation.rows - 1, let arg = CommandLine.arguments.firstIndex(of: "--snapshot") {
                    let url = URL(fileURLWithPath: CommandLine.arguments[arg + 1]).deletingPathExtension()
                    try! image.representation(using: .png, properties: [:])!.write(to: url.appendingPathExtension("last.png"))
                }
                precondition(orders.visibleRect.intersects(NSRect(x: 0, y: y, width: 100, height: 52)))
                precondition(orders.mounted.count <= Int(ceil(scroll.contentSize.height / 52)) + 3)
                precondition(orders.contains("#\(10200 + i)", inRow: i))
            }
            print("Verified \(preparation.rows) rows")
            exit(0)
        }
        return window
    }
    withExtendedLifetime(window) { app.run() }
}
