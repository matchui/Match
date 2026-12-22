import AppKit

/// A toolbar-sized glass surface around a native control. Keep the effect local
/// to the control so an enclosing scroll view doesn't need a blur pass.
@MainActor
public final class MatchGlassControl: NSView {
    private let preferred: NSSize
    public override var intrinsicContentSize: NSSize { preferred }

    public init(_ control: NSControl, size: NSSize, tint: NSColor? = nil, interactive: Bool = false) {
        preferred = size
        super.init(frame: CGRect(origin: .zero, size: size))
        // The standard toolbar may compress an unconstrained custom view to
        // 28 points, clipping the content inside a regular-height segment.
        heightAnchor.constraint(equalToConstant: size.height).isActive = true
        // From macOS 26 a search field, pop-up or bordered button draws its own
        // glass; a second glass around it stacks two capsules. A segmented
        // control draws only its selection, so it gets the glass background.
        if #available(macOS 26, *), Self.drawsOwnGlass(control) {
            control.frame = bounds
            control.autoresizingMask = [.width, .height]
            addSubview(control)
            return
        }
        let wrapper = NSView(frame: bounds)
        wrapper.autoresizingMask = [.width, .height]
        // Keep content clear of the capsule's rounded ends, and keep a button's
        // image beside its title instead of pinned to the leading edge.
        control.frame = bounds.insetBy(dx: max(3, floor(size.height * 0.4)), dy: 2)
        control.autoresizingMask = [.width, .height]
        (control as? NSButton)?.imageHugsTitle = true
        wrapper.addSubview(control)
        if #available(macOS 26, *) {
            let glass = NSGlassEffectView(frame: bounds)
            glass.cornerRadius = size.height / 2
            glass.tintColor = tint
            if interactive, #available(macOS 27, *) { glass.effectIsInteractive = true }
            glass.autoresizingMask = [.width, .height]
            glass.contentView = wrapper
            addSubview(glass)
        } else {
            addSubview(wrapper)
        }
    }

    public required init?(coder: NSCoder) { fatalError("Create MatchGlassControl in code") }

    /// Controls that render as Liquid Glass by themselves on macOS 26 and later.
    public static func drawsOwnGlass(_ control: NSControl) -> Bool {
        if control is NSSearchField || control is NSPopUpButton {
            return true
        }
        return (control as? NSButton)?.isBordered == true
    }
}

/// Keep independent toolbar actions at their requested hit sizes. AppKit may
/// otherwise size image-only items from their glyph bounds and collapse gaps.
@MainActor
public final class MatchToolbarGroup: NSView {
    private let controls: [(view: NSControl, width: CGFloat)]
    private let gap: CGFloat
    private let preferred: NSSize
    public override var intrinsicContentSize: NSSize { preferred }

    public init(_ controls: [(NSControl, CGFloat)], height: CGFloat, gap: CGFloat = 8) {
        self.controls = controls
        self.gap = gap
        let width = controls.reduce(CGFloat.zero) { $0 + $1.1 } + CGFloat(max(0, controls.count - 1)) * gap
        preferred = NSSize(width: width, height: height)
        super.init(frame: NSRect(origin: .zero, size: preferred))
        for (control, _) in controls { addSubview(control) }
        widthAnchor.constraint(equalToConstant: width).isActive = true
        heightAnchor.constraint(equalToConstant: height).isActive = true
    }

    public override func layout() {
        super.layout()
        var x: CGFloat = 0
        for (control, width) in controls {
            let height = min(bounds.height, max(1, control.fittingSize.height))
            control.frame = NSRect(x: x, y: floor((bounds.height - height) / 2), width: width, height: height)
            x += width + gap
        }
    }

    public required init?(coder: NSCoder) { fatalError("Create MatchToolbarGroup in code") }
}

/// A resizable navigation surface. Add controls to contentView so the system
/// can adapt their appearance to the material as the window moves.
///
/// By default the sidebar is flush: it fills the window's leading edge with the
/// standard sidebar material and a hairline at its trailing edge. Pass
/// `floating: true` only when the design asks for an inset glass panel.
@MainActor
public final class MatchGlassSidebar: NSView {
    public let contentView = NSView()
    public let floating: Bool
    private let edge = NSBox()
    public init(floating: Bool = false, cornerRadius: CGFloat = 18) {
        self.floating = floating
        super.init(frame: .zero)
        contentView.autoresizingMask = [.width, .height]
        let material: NSView
        if floating, #available(macOS 26, *) {
            let glass = NSGlassEffectView()
            glass.cornerRadius = cornerRadius
            glass.contentView = contentView
            material = glass
        } else {
            let effect = NSVisualEffectView()
            effect.material = .sidebar
            effect.blendingMode = .behindWindow
            effect.state = .followsWindowActiveState
            if floating {
                effect.wantsLayer = true
                effect.layer?.cornerRadius = cornerRadius
                effect.layer?.cornerCurve = .continuous
                effect.layer?.masksToBounds = true
            }
            effect.addSubview(contentView)
            material = effect
        }
        material.autoresizingMask = [.width, .height]
        addSubview(material)
        if !floating {
            edge.boxType = .separator
            edge.autoresizingMask = [.minXMargin, .height]
            addSubview(edge)
        }
    }
    public override func layout() {
        super.layout()
        if !floating { edge.frame = NSRect(x: bounds.maxX - 1, y: 0, width: 1, height: bounds.height) }
    }
    public required init?(coder: NSCoder) { fatalError("Create MatchGlassSidebar in code") }
}

/// A row of related buttons on one glass layer. Glass buttons near each other
/// render in one pass and merge as they move. Before macOS 26 it is a plain view
/// and the buttons keep their own bezels.
@MainActor
public final class MatchGlassCluster: NSView {
    public let contentView = FlippedView()
    public override var isFlipped: Bool { true }
    public init(spacing: CGFloat = 0) {
        super.init(frame: .zero)
        contentView.autoresizingMask = [.width, .height]
        if #available(macOS 26, *) {
            let container = NSGlassEffectContainerView()
            container.spacing = spacing
            container.contentView = contentView
            container.autoresizingMask = [.width, .height]
            addSubview(container)
        } else {
            addSubview(contentView)
        }
    }
    public required init?(coder: NSCoder) { fatalError("Create MatchGlassCluster in code") }

    /// Glass capsule, or a circle for an icon-only button. Tint only the primary action.
    public static func style(_ button: NSButton, prominent: Bool = false, round: Bool = false) {
        guard #available(macOS 26, *) else { return }
        button.bezelStyle = .glass
        button.isBordered = true
        button.showsBorderOnlyWhileMouseInside = false
        button.borderShape = round ? .circle : .capsule
        button.tintProminence = prominent ? .primary : .automatic
        button.contentTintColor = nil
    }

    /// Lays buttons out in a row, vertically centred. Round buttons become
    /// circles as tall as the row, so they line up with the capsules beside them.
    @discardableResult
    public func arrange(_ buttons: [NSButton], gap: CGFloat = 6) -> NSSize {
        for b in buttons { b.sizeToFit() }
        let height = buttons.map(\.frame.height).max() ?? 0
        var x: CGFloat = 0
        for b in buttons {
            var round = false
            if #available(macOS 26, *) { round = b.borderShape == .circle }
            let width = round ? height : b.frame.width
            let h = round ? height : b.frame.height
            b.frame = NSRect(x: x, y: floor((height - h) / 2), width: width, height: h)
            if b.superview !== contentView { contentView.addSubview(b) }
            x += width + gap
        }
        let size = NSSize(width: max(0, x - gap), height: height)
        setFrameSize(size)
        return size
    }

    public final class FlippedView: NSView {
        public override var isFlipped: Bool { true }
    }
}
