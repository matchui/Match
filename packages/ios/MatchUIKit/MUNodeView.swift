import UIKit
#if canImport(MatchCore)
import MatchCore
#endif

struct MUProposal: Equatable {
    var w: CGFloat?
    var h: CGFloat?
    init(_ w: CGFloat?, _ h: CGFloat? = nil) { self.w = w; self.h = h }
}

/// Values inherited down the tree (SwiftUI passed these through its environment / forceExpand).
struct MUEnv: Equatable {
    var expand = false
    var redacted = false
    var inList = false
    /// Directly inside a row (a themed button fills the width only outside one).
    var inRow = false
}

@MainActor public final class MUContext {
    var onTap: (String, String) -> Void = { _, _ in }
    var vectors: [String: MatchVector] = [:]
    var slot: (MatchSlot) -> UIView? = { _ in nil }
    weak var presenter: UIViewController?
    /// True while a layout pass runs inside a UIKit animation: new views fade in, removed views fade out.
    var animating = false
    /// Set by a changed node that carries an "anim" modifier; the root animates its next layout pass with it.
    var requestedAnim: String?
    /// Called when a node needs a new layout pass outside a screen update (async image, text field growth).
    var invalidate: () -> Void = {}
    /// Called when a page's safe area at the sides changed (its bars moved there or away).
    var onSafeArea: (() -> Void)?
    /// The palette of this host. Node views make it current before they resolve a colour, font or icon,
    /// so hosts with different themes can live side by side.
    public var theme = MUTheme.standard
    /// The host's traits and display scale, recorded by the root whenever it enters.
    var traits: UITraitCollection?
    var scale: CGFloat = 0
    /// Weak registry of rendered views by wire `zoomId` (`zm`) for iOS 18+ `.zoom` transitions.
    private var zoomSources: [String: () -> UIView?] = [:]

    func registerZoomSource(_ id: String, view: UIView) {
        zoomSources[id] = { [weak view] in view }
    }

    func zoomSource(id: String) -> UIView? {
        guard let view = zoomSources[id]?(), view.window != nil else { return nil }
        return view
    }

    /// Makes this host's theme, traits and scale the engine's current ones. The engine's style
    /// globals (`MU.theme`, `MU.traits`, `MU.scale`) are shared by every host on screen, so each
    /// measure, layout and configure enters its own host first: a pass that starts inside a node
    /// must never run under the palette and metrics another page left behind.
    func enter() {
        if MU.theme !== theme { MU.theme = theme }
        if let traits, MU.traits !== traits { MU.traits = traits }
        if scale > 0, MU.scale != scale { MU.scale = scale }
    }

    /// Records the host's current traits and enters it.
    func enter(traits t: UITraitCollection) {
        traits = t
        scale = max(1, t.displayScale)
        enter()
    }

    func tap(_ t: MatchTap?) { if let t { onTap(t.action, t.arg) } }

    // Scroll effects (wire `se`): nodes with an effect register here; a scroll source (the screen's
    // scroll view, or an embedder through MUFragmentView.applyScroll) feeds fxScrollY/fxViewportH.
    var fxNodes: [MUNodeView] = []
    var fxScrollY: CGFloat?
    var fxViewportH: CGFloat = 0

    func registerFx(_ v: MUNodeView) { if !fxNodes.contains(where: { $0 === v }) { fxNodes.append(v) } }
    func unregisterFx(_ v: MUNodeView) { fxNodes.removeAll { $0 === v } }

    /// Applies the registered scroll effects, positions accumulated up to [root] (the scroll content space).
    /// centre/bounds, never frame: a frame lies once the view carries a transform, which these effects apply.
    func applyScrollFx(root: UIView) {
        guard let sy = fxScrollY, !fxNodes.isEmpty else { return }
        let vp = fxViewportH
        var keep: [MUNodeView] = []
        for v in fxNodes {
            guard let se = v.node.scrollEffect else { v.resetFx(); continue }
            var acc: CGFloat = 0
            var cur: UIView? = v
            var inside = false
            while let c = cur {
                if c === root { inside = true; break }
                acc += c.center.y - c.bounds.height / 2
                cur = c.superview
            }
            if !inside { v.resetFx(); continue }
            keep.append(v)
            let h = v.bounds.height
            var a: CGFloat = 1, sc: CGFloat = 1, ty: CGFloat = 0
            if se == "fade" || se == "scale" {
                let vis: CGFloat = (h <= 0 || vp <= 0) ? 1 : min(max((min(acc + h, sy + vp) - max(acc, sy)) / h, 0), 1)
                if se == "fade" { a = 0.25 + 0.75 * vis } else { sc = 0.9 + 0.1 * vis; a = 0.65 + 0.35 * vis }
            } else if se == "parallax" {
                ty = min(40, max(-40, -0.15 * (acc - sy)))
            } else if se == "hero" {
                ty = sy > 0 ? sy * 0.5 : 0
            }
            v.setFx(alpha: a, scale: sc, ty: ty)
        }
        fxNodes = keep
    }
}

enum MUKind {
    case vstack, zstack, row, flow, spacer, text, richText, icon, avatar, urlImage, vector, button, holdButton
    case input, toggle, grid, hlist, vlist, windowList, svlist, table, sticky, chart, canvas, map, camera, slot, disclosure, unknown

    static func of(_ node: MatchNode) -> MUKind {
        switch node.kind {
        case .stack(let s):
            if s.disclosure == true && s.isSection == true { return .disclosure }
            let kids = s.children ?? []
            if kids.isEmpty && node.aspect == nil && node.bg == nil && node.surface == nil && node.border == nil && node.w == nil && node.h == nil { return .spacer }
            return s.dir == "z" ? .zstack : .vstack
        case .row(let r):
            return r.fit == "wrap" ? .flow : .row
        case .text(let t):
            if !t.isPlainText || t.markdown == true || t.timer != nil || t.gradient != nil || t.leading != nil || t.selectable == true
                || t.tracking != nil || t.underline == true || t.strike == true || t.background != nil { return .richText }
            return .text
        case .button(let b):
            if (b.holdMs ?? 0) > 0, (b.tap ?? node.tap) != nil { return .holdButton }
            return .button
        case .image(let i):
            if i.vec != nil { return .vector }
            if i.sfSymbol != nil || i.icon != nil { return .icon }
            if i.url != nil { return .urlImage }
            return i.initials != nil ? .avatar : .unknown
        case .list(let l):
            if (l.minItemW ?? 0) > 0 || (l.cols?.first ?? 0) > 0 { return .grid }
            if l.dir == "window" { return .windowList }
            if l.dir == "sv" { return .svlist }
            if l.dir == "h" { return .hlist }
            if let s = l.style, s == "inset" || s == "grouped" || (s == "plain" && l.sticky != true) { return .table }
            return l.sticky == true ? .sticky : .vlist
        case .chart: return .chart
        case .canvas: return .canvas
        case .input: return .input
        case .toggle: return .toggle
        case .slot(let s):
            if s.name == "__map__" { return .map }
            if s.name == "__camera__" { return .camera }
            return .slot
        case .unknown: return .unknown
        }
    }
}

/// Per-kind drawing and layout. The node view owns chrome, modifiers and child reconciliation.
@MainActor class MUContent: NSObject {
    unowned let host: MUNodeView
    init(host: MUNodeView) { self.host = host; super.init() }
    var ctx: MUContext { host.ctx }

    /// Read the node, update own subviews, and call host.setKids(...) for container kinds.
    func configure(_ node: MatchNode) {}
    func measure(_ p: MUProposal) -> CGSize { .zero }
    /// rect: the content's own size aligned inside inner; inner: the padded area of the node.
    func layout(_ rect: CGRect, inner: CGRect) {}
    var greedyW: Bool { false }
    var greedyH: Bool { false }
    var kidsParent: UIView { host }
    /// Distance from the content's top to its first text baseline.
    func firstBaseline() -> CGFloat? { nil }
    /// Distance from the content's bottom up to the middle of its last line, for a field that grows with its words.
    func lastLineMiddle() -> CGFloat? { nil }
    /// Chart nodes reuse "bg" for the track colour, so they take no surface chrome (same as the SwiftUI renderer).
    var ignoresSurface: Bool { false }
    var chrome: MUChromeDefaults { MUChromeDefaults() }
    /// Non-nil when the content decides by itself whether the node takes the offered width.
    var fillOverride: Bool? { nil }
    var handlesTap: Bool { false }
    func traitsChanged() {}
}

struct MUChromeDefaults {
    var padH: CGFloat = 0
    var padV: CGFloat = 0
    var radius: CGFloat = 0
    var fill: UIColor?
    var bg: String?
    var surface: String?
    /// Tint of a glass surface the content asks for (a prominent glass button).
    var glassTint: UIColor?
    var outline: UIColor?
    var alignX: CGFloat = 0.5
    var alignY: CGFloat = 0.5
    var clip = false
    var interactive = false
    var minW: CGFloat = 0
    var minH: CGFloat = 0
}

/// Rarely used per-node state, allocated only when a modifier needs it.
@MainActor final class MUExtras: NSObject, UIContextMenuInteractionDelegate, UIGestureRecognizerDelegate {
    unowned let host: MUNodeView
    var tap: UITapGestureRecognizer?
    var doubleTap: UITapGestureRecognizer?
    var longPress: UILongPressGestureRecognizer?
    var pan: UIPanGestureRecognizer?
    var live: MULiveGesture?
    var menu: UIContextMenuInteraction?
    var backdrop: MUBackdropView?
    var glass: UIVisualEffectView?
    var appliedGlass: (tint: UIColor?, interactive: Bool, dark: Bool)?
    var blur: UIVisualEffectView?
    var dashed: CAShapeLayer?
    var maskLayer: CAGradientLayer?
    var cornerMask: CAShapeLayer?
    var badge: UILabel?
    var appeared = false

    init(host: MUNodeView) { self.host = host }

    func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configurationForMenuAtLocation location: CGPoint) -> UIContextMenuConfiguration? {
        guard let items = host.node.contextMenu, !items.isEmpty else { return nil }
        let ctx = host.ctx
        return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { _ in
            MU.menu(items) { a, b in ctx.onTap(a, b) }
        }
    }

    func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { g === pan || other === pan ? false : true }

    func gestureRecognizerShouldBegin(_ g: UIGestureRecognizer) -> Bool {
        guard g === pan, let p = pan else { return true }
        let v = p.velocity(in: host)
        return abs(v.x) > abs(v.y) || !(host.enclosingScroll?.isScrollEnabled ?? false)
    }
}

@MainActor final class MUNodeView: UIView {
    private(set) var node: MatchNode
    private(set) var env: MUEnv
    let ctx: MUContext
    let kind: MUKind
    private(set) var content: MUContent!
    private(set) var kids: [MUNodeView] = []
    private var behind: [MUNodeView] = []
    private var front: [MUNodeView] = []
    private(set) var allKids: [MUNodeView] = []
    private var layerFill = true
    private var layerAlign: (CGFloat, CGFloat) = (0.5, 0.5)

    // resolved chrome
    private var padT: CGFloat = 0, padL: CGFloat = 0, padB: CGFloat = 0, padR: CGFloat = 0
    private var fixedW: CGFloat?, fixedH: CGFloat?, minW: CGFloat?, minH: CGFloat?, maxH: CGFloat?, maxW: CGFloat?
    private var aspect: CGFloat?
    private var fillW = false
    private var radius: CGFloat = 0
    private var alignX: CGFloat = 0.5, alignY: CGFloat = 0.5
    private var offset = CGPoint.zero
    private var hasFill = false
    private var hasShadow = false
    private var baseAlpha: CGFloat = 1
    private(set) var greedyW = false
    private(set) var greedyH = false
    private(set) var placeAlign: (CGFloat, CGFloat)?
    private(set) var priority: Double = 0
    private var extras: MUExtras?
    private var tapTarget: MatchTap?
    // Modifier/fx transform state: the wire rotate/scale are the base a scroll effect multiplies.
    private var modRotate: CGFloat = 0
    private var modScale: CGFloat = 1
    private var fxA: CGFloat = 1
    private var fxS: CGFloat = 1
    private var fxTy: CGFloat = 0
    /// Where a live gesture has the view (MULiveGesture), over all of the above.
    private var live = MUGestureState()
    private var highlights = false

    private var sizeCache: [(MUProposal, CGSize)] = []
    private var needsPlace = true
    private var fresh = true
    /// An empty stack is a spacer, unless the theme says one with `flex` shares the row's width like any other flexible child.
    var isSpacer: Bool { kind == .spacer && !(ctx.theme.flexSpacersShare && (node.flex ?? 0) > 0) }

    init(node: MatchNode, env: MUEnv, ctx: MUContext) {
        self.node = node
        self.env = env
        self.ctx = ctx
        self.kind = MUKind.of(node)
        super.init(frame: .zero)
        content = MUContentFactory.make(kind, host: self)
        configure()
    }

    required init?(coder: NSCoder) { fatalError() }

    var enclosingScroll: UIScrollView? {
        var v = superview
        while let x = v { if let s = x as? UIScrollView { return s }; v = x.superview }
        return nil
    }

    /// Returns true when anything in this subtree changed; the caller's cached sizes are then stale too.
    @discardableResult
    func update(_ n: MatchNode, env e: MUEnv) -> Bool {
        if e == env && n == node { return false }
        node = n
        env = e
        if n.anim != nil, n.anim != "none" { ctx.requestedAnim = n.anim }
        configure()
        invalidateLayout()
        return true
    }

    /// Drop cached sizes up the tree (used by content that changes size on its own, e.g. an image that finished loading).
    func invalidateLayout() {
        sizeCache.removeAll(keepingCapacity: true)
        needsPlace = true
    }

    func invalidateUp() {
        var v: UIView? = self
        while let x = v {
            if let n = x as? MUNodeView { n.invalidateLayout() }
            v = x.superview
        }
        ctx.invalidate()
    }

    /// Re-resolve colours and fonts after a trait change (colour scheme, Dynamic Type).
    func refreshTraits() {
        configure()
        content.traitsChanged()
        invalidateLayout()
        for k in allKids { k.refreshTraits() }
    }

    // MARK: configure

    private func configure() {
        ctx.enter()
        let n = node
        if let zm = n.zoomId, !zm.isEmpty { ctx.registerZoomSource(zm, view: self) }
        accessibilityIdentifier = n.id
        content.configure(n)
        let d = content.chrome
        let surface = !content.ignoresSurface
        let expanded = env.expand || (n.flex ?? 0) > 0

        if surface, let e = n.padEdges, e.count == 4 {
            padT = CGFloat(e[0]); padR = CGFloat(e[1]); padB = CGFloat(e[2]); padL = CGFloat(e[3])
        } else if surface {
            let ph = CGFloat(n.padX ?? n.pad ?? 0), pv = CGFloat(n.padY ?? n.pad ?? 0)
            padT = pv; padB = pv; padL = ph; padR = ph
        } else {
            padT = 0; padB = 0; padL = 0; padR = 0
        }
        padL += d.padH; padR += d.padH; padT += d.padV; padB += d.padV
        fixedW = surface ? n.w.map { CGFloat($0) } : nil
        fixedH = surface ? n.h.map { CGFloat($0) } : nil
        minW = surface ? n.minW.map { CGFloat($0) } : nil
        minH = surface ? n.minH.map { CGFloat($0) } : nil
        if d.minW > 0 { minW = max(minW ?? 0, d.minW) }
        if d.minH > 0 { minH = max(minH ?? 0, d.minH) }
        maxH = surface ? n.maxH.map { CGFloat($0) } : nil
        maxW = n.maxW.map { CGFloat($0) }
        aspect = n.aspect.map { CGFloat($0) }
        var wantsFill = n.fill == true || expanded
        if let o = content.fillOverride { wantsFill = o }
        else if MU.theme.surfaceFillsWidth, kind == .vstack || kind == .zstack, n.fill != false, n.surface != nil || n.bg != nil, n.surface != "line" { wantsFill = true }
        fillW = surface && wantsFill && n.w == nil
        offset = surface ? CGPoint(x: CGFloat(n.offsetX ?? 0), y: CGFloat(n.offsetY ?? 0)) : .zero
        placeAlign = n.place.map { MU.boxAlign($0) }
        priority = n.priority ?? 0
        alignX = d.alignX; alignY = d.alignY
        radius = surface ? CGFloat(n.radius ?? Double(d.radius)) : 0

        if surface { applySurface(d) } else { hasFill = false }
        applyModifiers(d)

        greedyW = computeGreedyW()
        greedyH = fixedH == nil && content.greedyH
    }

    private func computeGreedyW() -> Bool {
        if fixedW != nil { return false }
        if fillW { return true }
        if aspect != nil && fixedH == nil { return true }
        return content.greedyW
    }

    private var ex: MUExtras {
        if let extras { return extras }
        let e = MUExtras(host: self)
        extras = e
        return e
    }

    private func applySurface(_ d: MUChromeDefaults) {
        let n = node
        let sf = d.surface ?? n.surface
        let bg = d.bg ?? n.bg
        let glass = sf == "glass" || sf == "glass-tint" || sf == "glass-dark"
        var fill: UIColor?
        var backdrop: MU.Backdrop?
        if glass {
            let e = ex
            if e.glass == nil {
                let ev = UIVisualEffectView(effect: nil)
                ev.isUserInteractionEnabled = false
                ev.clipsToBounds = true
                insertSubview(ev, at: 0)
                e.glass = ev
            }
            let dark = sf == "glass-dark"
            let interactive = (d.interactive || n.tap != nil) && n.disabled != true && n.hitTest != false
            var tint = d.glassTint
            if dark { tint = UIColor.black.withAlphaComponent(0.45) }
            else if tint == nil, sf == "glass-tint" {
                tint = (MU.color(bg) ?? MU.tone(n.tone) ?? MU.theme.tint)?.withAlphaComponent(MU.theme.glassTintAlpha)
            }
            // Preserve the in-flight glass interaction during timer and label updates.
            if e.appliedGlass?.tint != tint || e.appliedGlass?.interactive != interactive || e.appliedGlass?.dark != dark {
                e.appliedGlass = (tint, interactive, dark)
                if #available(iOS 26.0, *) {
                    let g = UIGlassEffect()
                    g.tintColor = tint
                    g.isInteractive = interactive
                    e.glass?.effect = g
                    #if targetEnvironment(macCatalyst)
                    // Catalyst snapshots omit the color layer of UIGlassEffect.
                    e.glass?.contentView.backgroundColor = tint
                    #endif
                } else {
                    e.glass?.effect = UIBlurEffect(style: dark ? .systemUltraThinMaterialDark : .systemUltraThinMaterial)
                    e.glass?.contentView.backgroundColor = dark ? UIColor.black.withAlphaComponent(0.25) : tint
                }
            }
        } else {
            if let g = extras?.glass { g.removeFromSuperview(); extras?.glass = nil; extras?.appliedGlass = nil }
            if let bg {
                if let b = MU.backdrop(bg) {
                    if case .color(let c) = b.kind { fill = c } else { backdrop = b }
                }
            } else {
                if let c = MU.theme.surfaces[sf ?? ""] { fill = c } else { switch sf {
                case "solid": fill = MU.theme.fills[n.tone ?? ""]?.fill ?? MU.tone(n.tone) ?? UIColor.label.withAlphaComponent(0.14)
                case "soft": fill = (MU.tone(n.tone) ?? .label).withAlphaComponent(0.14)
                case "inset": fill = .secondarySystemGroupedBackground
                case "elevated": fill = .tertiarySystemGroupedBackground
                case "line": fill = UIColor.label.withAlphaComponent(0.14)
                default: fill = d.fill
                } }
            }
        }
        if let backdrop {
            let e = ex
            if e.backdrop == nil {
                let v = MUBackdropView()
                insertSubview(v, at: 0)
                e.backdrop = v
            }
            e.backdrop?.set(backdrop)
        } else if let v = extras?.backdrop {
            v.removeFromSuperview(); extras?.backdrop = nil
        }
        hasFill = fill != nil || backdrop != nil || glass
        if backgroundColor != fill { backgroundColor = fill }

        // Backdrop blur behind the node's own fill.
        if let bb = n.backdropBlur {
            let e = ex
            if e.blur == nil {
                let style: UIBlurEffect.Style = bb <= 8 ? .systemUltraThinMaterial : (bb <= 16 ? .systemThinMaterial : (bb <= 28 ? .systemMaterial : .systemThickMaterial))
                let ev = UIVisualEffectView(effect: UIBlurEffect(style: style))
                ev.isUserInteractionEnabled = false
                ev.clipsToBounds = true
                insertSubview(ev, at: 0)
                e.blur = ev
            }
        } else if let v = extras?.blur {
            v.removeFromSuperview(); extras?.blur = nil
        }

        var borderColor: UIColor?
        var borderWidth: CGFloat = 0
        if !glass, n.chromeFlags.contains(.border), let bd = n.border, let c = MU.color(bd) {
            borderColor = c; borderWidth = CGFloat(n.borderWidth ?? 1)
        } else if let o = d.outline {
            borderColor = o; borderWidth = 1
        } else if !glass, n.border != "none", kind == .vstack || kind == .zstack, let c = MU.theme.surfaceBorders[sf ?? ""] {
            borderColor = c; borderWidth = CGFloat(n.borderWidth ?? 1)
        }
        if let borderColor, n.dashed == true {
            let e = ex
            let s = e.dashed ?? CAShapeLayer()
            if e.dashed == nil { layer.addSublayer(s); e.dashed = s }
            s.fillColor = nil
            s.strokeColor = MU.cg(borderColor)
            s.lineWidth = borderWidth
            s.lineDashPattern = [5, 4]
            layer.borderWidth = 0
        } else {
            if let s = extras?.dashed { s.removeFromSuperlayer(); extras?.dashed = nil }
            if let borderColor {
                layer.borderColor = MU.cg(borderColor)
                layer.borderWidth = borderWidth
            } else if layer.borderWidth != 0 {
                layer.borderWidth = 0
            }
        }

        if let sh = n.shadow {
            let c = MU.color(sh.color) ?? UIColor.black.withAlphaComponent(0.24)
            var a: CGFloat = 1
            c.getRed(nil, green: nil, blue: nil, alpha: &a)
            layer.shadowColor = MU.cg(c.withAlphaComponent(1))
            layer.shadowOpacity = Float(a)
            layer.shadowRadius = CGFloat(sh.blur)
            layer.shadowOffset = CGSize(width: 0, height: CGFloat(sh.y))
            hasShadow = true
        } else if hasShadow {
            layer.shadowOpacity = 0
            layer.shadowPath = nil
            hasShadow = false
        }
        let clip = d.clip || n.clip == true
        if layer.masksToBounds != clip { layer.masksToBounds = clip }
    }

    private func applyModifiers(_ d: MUChromeDefaults) {
        let n = node
        let th = ctx.theme
        let off: CGFloat = n.disabled != true ? 1 : (kind == .button ? th.disabledButtonAlpha : ((kind == .toggle || kind == .input) && !th.dimsDisabledControls ? 1 : 0.45))
        baseAlpha = CGFloat((n.opacity ?? 1) * (n.hidden == true ? 0 : 1)) * off
        if alpha != baseAlpha * fxA && !fresh { alpha = baseAlpha * fxA }
        if fresh { alpha = baseAlpha * fxA }
        modRotate = CGFloat(n.rotate ?? 0) * .pi / 180
        modScale = CGFloat(n.scale ?? 1)
        composeTransform()
        if n.scrollEffect != nil { ctx.registerFx(self) } else { ctx.unregisterFx(self) }
        if let z = n.z { layer.zPosition = CGFloat(z) } else if layer.zPosition != 0 { layer.zPosition = 0 }
        let interactive = n.hitTest != false && n.disabled != true
        if isUserInteractionEnabled != interactive { isUserInteractionEnabled = interactive }

        // Fast exit for the common node with no interaction or effect modifiers.
        tapTarget = content.handlesTap ? nil : n.tap
        highlights = false
        let flags = n.chromeFlags
        let needsExtras = tapTarget != nil || n.badge != nil || flags.contains(.events) || flags.contains(.contextMenu) || flags.contains(.popoverOrSensory)
            || flags.contains(.a11yOrMisc) || n.blend != nil || n.mask != nil || n.loop != nil
        if !needsExtras && extras == nil { return }
        let e = ex

        let wantsTap = tapTarget != nil || n.popover?.isEmpty == false || n.actionSheet != nil || (n.sensory != nil && !content.handlesTap)
        if wantsTap {
            if e.tap == nil {
                let g = UITapGestureRecognizer(target: self, action: #selector(onTapGesture))
                addGestureRecognizer(g)
                e.tap = g
            }
            e.tap?.isEnabled = true
            highlights = tapTarget != nil
        } else { e.tap?.isEnabled = false }

        if let dt = n.on?.doubleTap, !dt.isEmpty {
            if e.doubleTap == nil {
                let g = UITapGestureRecognizer(target: self, action: #selector(onDoubleTap))
                g.numberOfTapsRequired = 2
                addGestureRecognizer(g)
                e.doubleTap = g
            }
            e.doubleTap?.isEnabled = true
            if let one = e.tap, let two = e.doubleTap { one.require(toFail: two) }
        } else { e.doubleTap?.isEnabled = false }

        if let lp = n.on?.longPress, !lp.isEmpty, n.contextMenu?.isEmpty != false {
            if e.longPress == nil {
                let g = UILongPressGestureRecognizer(target: self, action: #selector(onLongPress(_:)))
                addGestureRecognizer(g)
                e.longPress = g
            }
            e.longPress?.isEnabled = true
        } else { e.longPress?.isEnabled = false }

        if let dg = n.on?.dragEnd, !dg.isEmpty, n.gesture?.axis == nil {
            if e.pan == nil {
                let g = UIPanGestureRecognizer(target: self, action: #selector(onPan(_:)))
                g.delegate = e
                addGestureRecognizer(g)
                e.pan = g
            }
            e.pan?.isEnabled = true
        } else { e.pan?.isEnabled = false }

        if let gs = n.gesture {
            if let l = e.live { l.update(gs) } else { e.live = MULiveGesture(host: self, spec: gs) }
        } else if let l = e.live {
            l.remove(); e.live = nil
        }

        if let cm = n.contextMenu, !cm.isEmpty {
            if e.menu == nil {
                let i = UIContextMenuInteraction(delegate: e)
                addInteraction(i)
                e.menu = i
            }
        } else if let i = e.menu {
            removeInteraction(i); e.menu = nil
        }

        // Accessibility and misc.
        // A control owns its own accessibility element. Making its wrapper an element
        // would hide the control's activation, value and disabled state from VoiceOver.
        let explicit = n.a11yLabel.flatMap { $0.isEmpty ? nil : $0 }
        let ownsControl = kind == .button || kind == .holdButton || kind == .toggle
        let label = ownsControl ? nil : (explicit ?? combinedTapLabel())
        isAccessibilityElement = label != nil
        accessibilityLabel = label
        accessibilityHint = n.a11yHint
        accessibilityElementsHidden = n.a11yHidden == true
        if n.a11yHeading == true { accessibilityTraits.insert(.header) } else { accessibilityTraits.remove(.header) }
        if tapTarget != nil { accessibilityTraits.insert(.button) } else { accessibilityTraits.remove(.button) }
        if tapTarget != nil && !interactive { accessibilityTraits.insert(.notEnabled) } else { accessibilityTraits.remove(.notEnabled) }
        if let t = MU.color(n.tint) { tintColor = t } else if n.tint == nil && tintAdjustmentMode != .automatic { tintColor = nil }

        switch n.blend {
        case "multiply": layer.compositingFilter = "multiplyBlendMode"
        case "screen": layer.compositingFilter = "screenBlendMode"
        case "overlay": layer.compositingFilter = "overlayBlendMode"
        case "darken": layer.compositingFilter = "darkenBlendMode"
        case "lighten": layer.compositingFilter = "lightenBlendMode"
        case "plusLighter": layer.compositingFilter = "linearDodgeBlendMode"
        default: if layer.compositingFilter != nil { layer.compositingFilter = nil }
        }

        if let m = n.mask {
            let g = e.maskLayer ?? CAGradientLayer()
            e.maskLayer = g
            let on = UIColor.black.cgColor, off = UIColor.clear.cgColor
            switch m {
            case "fade-bottom": g.colors = [on, on, off]; g.locations = [0, 0.78, 1]; g.startPoint = CGPoint(x: 0.5, y: 0); g.endPoint = CGPoint(x: 0.5, y: 1)
            case "fade-top": g.colors = [off, on, on]; g.locations = [0, 0.22, 1]; g.startPoint = CGPoint(x: 0.5, y: 0); g.endPoint = CGPoint(x: 0.5, y: 1)
            case "fade-x": g.colors = [off, on, on, off]; g.locations = [0, 0.08, 0.92, 1]; g.startPoint = CGPoint(x: 0, y: 0.5); g.endPoint = CGPoint(x: 1, y: 0.5)
            default: g.colors = [off, on, on, off]; g.locations = [0, 0.08, 0.92, 1]; g.startPoint = CGPoint(x: 0.5, y: 0); g.endPoint = CGPoint(x: 0.5, y: 1)
            }
            layer.mask = g
        } else if e.maskLayer != nil {
            layer.mask = nil; e.maskLayer = nil
        }
        if let text = n.badge, !text.isEmpty {
            let l = e.badge ?? UILabel()
            if e.badge == nil {
                l.font = MU.font(size: 11, weight: .semibold, monoDigits: true)
                l.textColor = .white
                l.backgroundColor = .systemRed
                l.textAlignment = .center
                l.layer.masksToBounds = true
                addSubview(l)
                e.badge = l
            }
            l.text = text
            needsPlace = true
        } else if let l = e.badge {
            l.removeFromSuperview(); e.badge = nil
        }
        applyLoop()
    }

    /// rotate/scale in the node's own space, the scroll-effect translate in the parent's.
    private func composeTransform() {
        let rs = CGAffineTransform(rotationAngle: modRotate).scaledBy(x: modScale * fxS, y: modScale * fxS)
        var t = fxTy == 0 ? rs : CGAffineTransform(translationX: 0, y: fxTy).concatenating(rs)
        if live != MUGestureState() {
            t = t.concatenating(CGAffineTransform(rotationAngle: live.rotation * .pi / 180).scaledBy(x: live.scale, y: live.scale))
                .concatenating(CGAffineTransform(translationX: live.x, y: live.y))
        }
        if transform != t { transform = t }
    }

    /// The scroll effect's values over the modifier base: `a` multiplies opacity, `s` scale, `ty` the translate.
    func setFx(alpha a: CGFloat, scale sc: CGFloat, ty: CGFloat) {
        fxA = a; fxS = sc; fxTy = ty
        alpha = baseAlpha * a
        composeTransform()
    }

    func setLive(_ s: MUGestureState) {
        live = s
        composeTransform()
    }

    func resetFx() {
        guard fxA != 1 || fxS != 1 || fxTy != 0 else { return }
        fxA = 1; fxS = 1; fxTy = 0
        alpha = baseAlpha
        composeTransform()
    }

    private func applyLoop() {
        layer.removeAnimation(forKey: "mu.loop")
        guard let loop = node.loop, window != nil else { return }
        let a: CABasicAnimation
        switch loop {
        case "pulse":
            a = CABasicAnimation(keyPath: "opacity"); a.fromValue = baseAlpha; a.toValue = baseAlpha * 0.55; a.duration = 1.0; a.autoreverses = true
            a.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        case "spin":
            a = CABasicAnimation(keyPath: "transform.rotation.z"); a.fromValue = 0; a.toValue = 2 * Double.pi; a.duration = 1.4
        case "shimmer":
            a = CABasicAnimation(keyPath: "opacity"); a.fromValue = baseAlpha * 0.95; a.toValue = baseAlpha * 0.45; a.duration = 0.85; a.autoreverses = true
            a.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        default: return
        }
        a.repeatCount = .infinity
        a.isRemovedOnCompletion = false
        layer.add(a, forKey: "mu.loop")
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if node.loop != nil { applyLoop() }
        if window == nil { extras?.live?.leftWindow() }
        guard let on = node.on else { return }
        if window != nil {
            if extras?.appeared != true, let ap = on.appear, !ap.isEmpty { ex.appeared = true; ctx.onTap(ap, "") }
        } else if extras?.appeared == true {
            extras?.appeared = false
            if let dis = on.disappear, !dis.isEmpty { ctx.onTap(dis, "") }
        }
    }

    // MARK: gestures

    private func sensory() {
        switch node.sensory {
        case "impact": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
        case "warning": UINotificationFeedbackGenerator().notificationOccurred(.warning)
        case "error": UINotificationFeedbackGenerator().notificationOccurred(.error)
        case "selection": UISelectionFeedbackGenerator().selectionChanged()
        default: break
        }
    }

    /// Shared by plain nodes and buttons: haptic, popover, action sheet, then the tap action itself.
    func performTapSideEffects() {
        sensory()
        if let pop = node.popover, !pop.isEmpty, let presenter = ctx.presenter {
            let vc = MUPopoverController(nodes: pop, ctx: ctx)
            vc.modalPresentationStyle = .popover
            vc.popoverPresentationController?.sourceView = self
            vc.popoverPresentationController?.sourceRect = bounds
            vc.popoverPresentationController?.delegate = vc
            presenter.mu_top.present(vc, animated: true)
        }
        if let dlg = node.actionSheet, let presenter = ctx.presenter {
            let ctx = ctx
            presenter.mu_top.present(MU.alert(dlg, sheet: true, source: self) { a, b in ctx.onTap(a, b) }, animated: true)
        }
    }

    private func combinedTapLabel() -> String? {
        guard tapTarget != nil else { return nil }
        var words: [String] = []
        func collect(_ view: MUNodeView) -> Bool {
            let n = view.node
            if n.hidden == true || n.a11yHidden == true || n.opacity == 0 { return true }
            // Keep independently actionable descendants reachable.
            if view !== self && (view.tapTarget != nil || view.content.handlesTap || view.kind == .input || view.kind == .slot) {
                return false
            }
            if let label = n.a11yLabel, !label.isEmpty { words.append(label) }
            else if case .text(let text) = n.kind {
                if text.selectable == true || text.hasLinks { return false }
                let value = text.renderedString
                if !value.isEmpty { words.append(value) }
            } else {
                for child in view.kids {
                    if !collect(child) { return false }
                }
            }
            return true
        }
        guard collect(self), !words.isEmpty else { return nil }
        return words.joined(separator: ", ")
    }

    override func accessibilityActivate() -> Bool {
        let doubleOnly = tapTarget == nil && !content.handlesTap && node.on?.doubleTap?.isEmpty == false
        guard tapTarget != nil || doubleOnly else { return super.accessibilityActivate() }
        guard isUserInteractionEnabled else { return false }
        if doubleOnly { onDoubleTap() } else { onTapGesture() }
        return true
    }

    @objc private func onTapGesture() {
        performTapSideEffects()
        ctx.tap(tapTarget)
    }

    @objc private func onDoubleTap() {
        if let dt = node.on?.doubleTap { ctx.onTap(dt, "") }
    }

    @objc private func onLongPress(_ g: UILongPressGestureRecognizer) {
        if g.state == .began, let lp = node.on?.longPress { ctx.onTap(lp, "") }
    }

    @objc private func onPan(_ g: UIPanGestureRecognizer) {
        guard g.state == .ended, let dg = node.on?.dragEnd else { return }
        let t = g.translation(in: self)
        if abs(t.x) >= 12 || abs(t.y) >= 12 { ctx.onTap(dg, "\(Int(t.x)),\(Int(t.y))") }
    }

    func setHighlighted(_ on: Bool) {
        let target = on ? baseAlpha * 0.6 : baseAlpha
        if on { alpha = target } else { UIView.animate(withDuration: 0.18, delay: 0, options: [.allowUserInteraction, .beginFromCurrentState]) { self.alpha = target } }
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesBegan(touches, with: event)
        if highlights { setHighlighted(true) }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesEnded(touches, with: event)
        if highlights { setHighlighted(false) }
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesCancelled(touches, with: event)
        if highlights { setHighlighted(false) }
    }

    func enableHighlight() { highlights = true }

    // MARK: children

    /// Keyed reconciliation (SwiftUI's identity rule: explicit id, else position). Children with a "layer"
    /// modifier are drawn behind ("b") or in front ("f") of the content instead of taking part in layout.
    func setKids(_ nodes: [MatchNode], env e: MUEnv, layerFill: Bool = true, layerAlign: (CGFloat, CGFloat) = (0.5, 0.5)) {
        self.layerFill = layerFill
        self.layerAlign = layerAlign
        if nodes.isEmpty && allKids.isEmpty { return }
        let parent = content.kidsParent
        // Most updates change values in place. Keep both arrays and the view order
        // when the identities, kinds and layer assignments are unchanged.
        if nodes.count == allKids.count && nodes.indices.allSatisfy({ i in
            let v = allKids[i], n = nodes[i]
            return v.node.id == n.id && v.node.layer == n.layer && v.kind == MUKind.of(n)
        }) {
            for i in nodes.indices { allKids[i].update(nodes[i], env: e) }
            return
        }
        var old: [String: MUNodeView] = [:]
        if !allKids.isEmpty {
            old.reserveCapacity(allKids.count)
            for k in allKids { old[k.key] = k }
        }
        var next: [MUNodeView] = []
        next.reserveCapacity(nodes.count)
        var sameOrder = nodes.count == allKids.count
        var hasLayers = false
        for (i, n) in nodes.enumerated() {
            let key = n.id ?? "#\(i)"
            if n.layer != nil { hasLayers = true }
            if let v = old[key], v.kind == MUKind.of(n) {
                old[key] = nil
                v.update(n, env: e)
                if sameOrder && allKids[i] !== v { sameOrder = false }
                next.append(v)
            } else {
                sameOrder = false
                let v = MUNodeView(node: n, env: e, ctx: ctx)
                v.key = key
                next.append(v)
            }
        }
        for v in old.values { v.leave() }
        allKids = next
        if hasLayers {
            kids = next.filter { $0.node.layer == nil }
            behind = next.filter { $0.node.layer == "b" }
            front = next.filter { $0.node.layer == "f" }
        } else {
            kids = next
            if !behind.isEmpty { behind = [] }
            if !front.isEmpty { front = [] }
        }
        if !sameOrder {
            for v in behind { parent.addSubview(v) }
            for v in kids { parent.addSubview(v) }
            for v in front { parent.addSubview(v) }
            if parent === self, let e = extras {
                if let v = e.backdrop { sendSubviewToBack(v) }
                if let v = e.glass { sendSubviewToBack(v) }
                if let v = e.blur { sendSubviewToBack(v) }
            }
        }
    }

    fileprivate(set) var key = ""

    /// Remove with the node's exit transition when the current pass is animated.
    func leave() {
        guard ctx.animating, superview != nil else { removeFromSuperview(); return }
        let t = MUTransition(node.transition)
        isUserInteractionEnabled = false
        UIView.animate(withDuration: 0.22, delay: 0, options: [.beginFromCurrentState]) {
            self.alpha = 0
            if let tr = t.transform(self.bounds.size) { self.transform = tr }
        } completion: { _ in self.removeFromSuperview() }
    }

    // MARK: measure

    func measure(_ proposed: MUProposal) -> CGSize {
        ctx.enter()
        var p = proposed
        if let mw = maxW { p.w = min(p.w ?? mw, mw) }
        switch node.fixedSize {
        case .both: p = MUProposal(nil, nil)
        case .horizontal: p.w = nil
        case .vertical: p.h = nil
        case nil: break
        }
        for e in sizeCache where e.0 == p { return e.1 }
        var ph = p.h
        if let maxH, let x = ph { ph = min(x, maxH) }
        let outerW = fixedW ?? p.w
        let outerH = fixedH ?? ph
        let c = content.measure(MUProposal(outerW.map { max(0, $0 - padL - padR) }, outerH.map { max(0, $0 - padT - padB) }))
        var s = CGSize(width: c.width + padL + padR, height: c.height + padT + padB)
        if let fixedW { s.width = fixedW }
        if let fixedH { s.height = fixedH }
        if let minW { s.width = max(s.width, minW) }
        if let minH { s.height = max(s.height, minH) }
        if let maxH { s.height = min(s.height, maxH) }
        if fillW, let w = p.w { s.width = w }
        if let aspect, aspect > 0, fixedW == nil, fixedH == nil, let w = p.w { s = CGSize(width: w, height: w / aspect) }
        s = CGSize(width: MU.ceilPx(s.width), height: MU.ceilPx(s.height))
        if sizeCache.count >= 4 { sizeCache.removeFirst() }
        sizeCache.append((p, s))
        return s
    }

    func firstBaseline(_ size: CGSize) -> CGFloat {
        if let b = content.firstBaseline() { return padT + b }
        return size.height
    }

    func lastLineMiddle() -> CGFloat? { content.lastLineMiddle().map { $0 + padB } }

    // MARK: place

    func place(_ f: CGRect) {
        if fresh {
            fresh = false
            if ctx.animating {
                UIView.performWithoutAnimation { self.doPlace(f) }
                let t = MUTransition(node.transition)
                let target = baseAlpha
                let identity = transform
                alpha = 0
                if let tr = t.transform(f.size) { transform = tr }
                UIView.animate(withDuration: 0.22, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
                    self.alpha = target
                    self.transform = identity
                }
                return
            }
        }
        doPlace(f)
    }

    private func doPlace(_ f: CGRect) {
        let size = f.size
        let sizeChanged = bounds.size != size
        if sizeChanged { bounds = CGRect(origin: .zero, size: size) }
        let c = CGPoint(x: MU.px(f.minX + offset.x) + size.width / 2, y: MU.px(f.minY + offset.y) + size.height / 2)
        if center != c { center = c }
        guard sizeChanged || needsPlace else { return }
        needsPlace = false

        let side = min(size.width, size.height)
        let r = radius >= 999 ? side / 2 : min(radius, side / 2)
        if let rc = node.radiusCorners, rc.count == 4, !content.ignoresSurface {
            // Uneven corners: mask the layer with the exact path (topLeading, topTrailing, bottomTrailing, bottomLeading).
            let m = ex.cornerMask ?? CAShapeLayer()
            ex.cornerMask = m
            m.path = MUNodeView.unevenPath(bounds, rc.map { CGFloat($0) })
            if extras?.maskLayer == nil { layer.mask = m }
        } else {
            if extras?.cornerMask != nil { if layer.mask === extras?.cornerMask { layer.mask = nil }; extras?.cornerMask = nil }
            if layer.cornerRadius != r {
                layer.cornerRadius = r
                layer.cornerCurve = .continuous
            }
        }
        if let e = extras {
            if let v = e.backdrop { v.frame = bounds; v.layer.cornerRadius = r; v.layer.cornerCurve = .continuous; v.layer.masksToBounds = r > 0 }
            if let v = e.glass { v.frame = bounds; v.layer.cornerRadius = r; v.layer.cornerCurve = .continuous }
            if let v = e.blur { v.frame = bounds; v.layer.cornerRadius = r; v.layer.cornerCurve = .continuous }
            if let s = e.dashed {
                CATransaction.begin(); CATransaction.setDisableActions(true)
                s.frame = bounds
                s.path = UIBezierPath(roundedRect: bounds.insetBy(dx: s.lineWidth / 2, dy: s.lineWidth / 2), cornerRadius: r).cgPath
                CATransaction.commit()
            }
            if let m = e.maskLayer {
                CATransaction.begin(); CATransaction.setDisableActions(true)
                m.frame = bounds
                CATransaction.commit()
            }
            if let l = e.badge {
                let w = max(18, l.intrinsicContentSize.width + 10)
                l.frame = CGRect(x: size.width - w / 2 - 4, y: -6, width: w, height: 18)
                l.layer.cornerRadius = 9
                bringSubviewToFront(l)
            }
        }
        if hasShadow && hasFill { layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: r).cgPath }

        let inner = CGRect(x: padL, y: padT, width: max(0, size.width - padL - padR), height: max(0, size.height - padT - padB))
        let cs = content.measure(MUProposal(inner.width, inner.height))
        let cr = CGRect(
            x: inner.minX + (inner.width - cs.width) * alignX,
            y: inner.minY + (inner.height - cs.height) * alignY,
            width: cs.width, height: cs.height)
        content.layout(cr, inner: inner)

        if !behind.isEmpty || !front.isEmpty {
            for k in behind + front {
                if layerFill {
                    k.place(cr)
                } else {
                    let s = k.measure(MUProposal(cr.width, cr.height))
                    k.place(CGRect(x: cr.minX + (cr.width - s.width) * layerAlign.0, y: cr.minY + (cr.height - s.height) * layerAlign.1, width: s.width, height: s.height))
                }
            }
        }
    }

    static func unevenPath(_ b: CGRect, _ rc: [CGFloat]) -> CGPath {
        let lim = min(b.width, b.height) / 2
        let tl = min(rc[0], lim), tr = min(rc[1], lim), br = min(rc[2], lim), bl = min(rc[3], lim)
        let p = UIBezierPath()
        p.move(to: CGPoint(x: b.minX + tl, y: b.minY))
        p.addLine(to: CGPoint(x: b.maxX - tr, y: b.minY))
        p.addArc(withCenter: CGPoint(x: b.maxX - tr, y: b.minY + tr), radius: tr, startAngle: -.pi / 2, endAngle: 0, clockwise: true)
        p.addLine(to: CGPoint(x: b.maxX, y: b.maxY - br))
        p.addArc(withCenter: CGPoint(x: b.maxX - br, y: b.maxY - br), radius: br, startAngle: 0, endAngle: .pi / 2, clockwise: true)
        p.addLine(to: CGPoint(x: b.minX + bl, y: b.maxY))
        p.addArc(withCenter: CGPoint(x: b.minX + bl, y: b.maxY - bl), radius: bl, startAngle: .pi / 2, endAngle: .pi, clockwise: true)
        p.addLine(to: CGPoint(x: b.minX, y: b.minY + tl))
        p.addArc(withCenter: CGPoint(x: b.minX + tl, y: b.minY + tl), radius: tl, startAngle: .pi, endAngle: 3 * .pi / 2, clockwise: true)
        p.close()
        return p.cgPath
    }
}

/// Insert/remove transition named by the node's "transition" modifier (opacity is always applied).
struct MUTransition {
    let raw: String?
    init(_ raw: String?) { self.raw = raw }
    func transform(_ size: CGSize) -> CGAffineTransform? {
        switch raw {
        case "scale": return CGAffineTransform(scaleX: 0.01, y: 0.01)
        case "blur": return CGAffineTransform(scaleX: 0.96, y: 0.96)
        case "slide", "push-leading": return CGAffineTransform(translationX: -max(size.width, 40), y: 0)
        case "push-trailing": return CGAffineTransform(translationX: max(size.width, 40), y: 0)
        case "push-top": return CGAffineTransform(translationX: 0, y: -max(size.height, 40))
        case "push-bottom": return CGAffineTransform(translationX: 0, y: max(size.height, 40))
        default: return nil
        }
    }
}

extension UIViewController {
    /// The controller that can present right now (the top of any presentation chain).
    var mu_top: UIViewController {
        var v = self
        while let p = v.presentedViewController, !p.isBeingDismissed { v = p }
        return v
    }
}

/// A vertical run of top-level nodes: screen bodies, sheet bodies, popovers, heads and feet.
/// When lazy, node views are only created once they come near the visible rect (LazyVStack's behaviour).
@MainActor final class MUColumn {
    private struct Item {
        var key: String
        var node: MatchNode
        var view: MUNodeView?
        var height: CGFloat?
    }
    let ctx: MUContext
    unowned let container: UIView
    var spacing: CGFloat = 14
    var insets = UIEdgeInsets.zero
    var lazy = false
    var alignX: CGFloat = 0
    private var items: [Item] = []
    private(set) var dirty = true
    private var env = MUEnv()

    init(ctx: MUContext, container: UIView) {
        self.ctx = ctx
        self.container = container
    }

    var views: [MUNodeView] { items.compactMap(\.view) }
    var isEmpty: Bool { items.isEmpty }
    func markDirty() { dirty = true }

    @discardableResult
    func set(_ nodes: [MatchNode], env e: MUEnv = MUEnv()) -> Bool {
        env = e
        var old: [String: Item] = [:]
        old.reserveCapacity(items.count)
        for it in items { old[it.key] = it }
        var next: [Item] = []
        next.reserveCapacity(nodes.count)
        var changed = nodes.count != items.count
        for (i, n) in nodes.enumerated() {
            let key = n.id ?? "#\(i)"
            if var it = old[key], it.view == nil || it.view!.kind == MUKind.of(n) {
                old[key] = nil
                if let v = it.view {
                    if v.update(n, env: e) { changed = true; it.height = nil }
                }
                // A node without a view yet is only replaced: comparing it would cost as much as a row that is shown.
                it.node = n
                if items.count > i, items[i].key != key { changed = true }
                next.append(it)
            } else {
                changed = true
                next.append(Item(key: key, node: n, view: nil, height: nil))
            }
        }
        for it in old.values { it.view?.leave() }
        items = next
        if changed { dirty = true }
        return changed
    }

    func refreshTraits() {
        for i in items.indices { items[i].view?.refreshTraits(); items[i].height = nil }
        dirty = true
    }

    private func materialize(_ i: Int) -> MUNodeView {
        if let v = items[i].view { return v }
        let v = MUNodeView(node: items[i].node, env: env, ctx: ctx)
        // Keep document order so later siblings draw above earlier ones.
        if let after = items[..<i].last(where: { $0.view != nil })?.view, after.superview === container {
            container.insertSubview(v, aboveSubview: after)
        } else if let before = items[(i + 1)...].first(where: { $0.view != nil })?.view, before.superview === container {
            container.insertSubview(v, belowSubview: before)
        } else {
            container.addSubview(v)
        }
        items[i].view = v
        return v
    }

    /// Lays out and returns the total height. With a definite height, spacers and height-greedy nodes share the slack.
    @discardableResult
    func layout(width: CGFloat, height: CGFloat? = nil, visible: CGRect? = nil, origin: CGPoint = .zero) -> CGFloat {
        ctx.enter()
        dirty = false
        nextPendingY = nil
        let w = max(0, width - insets.left - insets.right)
        var y = origin.y + insets.top
        let x = origin.x + insets.left
        if let height {
            var fixed: CGFloat = 0
            var greedy = 0
            var sizes: [CGSize] = []
            for i in items.indices {
                let v = materialize(i)
                if v.isSpacer || v.greedyH { greedy += 1; sizes.append(.zero) } else {
                    let s = v.measure(MUProposal(w, nil)); sizes.append(s); fixed += s.height
                }
            }
            let gaps = spacing * CGFloat(max(0, items.count - 1))
            let share = greedy > 0 ? max(0, height - insets.top - insets.bottom - fixed - gaps) / CGFloat(greedy) : 0
            for i in items.indices {
                let v = items[i].view!
                var s = sizes[i]
                if v.isSpacer { s = CGSize(width: 0, height: share) } else if v.greedyH { s = v.measure(MUProposal(w, share)); s.height = share }
                v.place(CGRect(x: x + (w - s.width) * alignX, y: y, width: s.width, height: s.height))
                y += s.height + spacing
            }
            return max(height, y - spacing + insets.bottom - origin.y)
        }
        var known: CGFloat = 0
        var knownCount = 0
        for it in items { if let h = it.height { known += h; knownCount += 1 } }
        let limit = visible.map { $0.maxY + prefetch }
        for i in items.indices {
            let h: CGFloat
            if items[i].view != nil || !lazy || limit == nil || y <= limit! {
                let v = materialize(i)
                let s = v.measure(MUProposal(w, nil))
                v.place(CGRect(x: x + (w - s.width) * alignX, y: y, width: s.width, height: s.height))
                h = s.height
                if items[i].height == nil { known += h; knownCount += 1 }
                items[i].height = h
            } else {
                if nextPendingY == nil { nextPendingY = y }
                h = items[i].height ?? (knownCount > 0 ? known / CGFloat(knownCount) : 80)
            }
            y += h + spacing
        }
        return (items.isEmpty ? y : y - spacing) + insets.bottom - origin.y
    }

    /// The height `layout(width:)` would return, without placing anything. A size query (SwiftUI's
    /// sizeThatFits) must not move views: placing an embedded SwiftUI slot from inside SwiftUI's own
    /// update re-enters its graph and aborts the app.
    func measureHeight(width: CGFloat) -> CGFloat {
        ctx.enter()
        let w = max(0, width - insets.left - insets.right)
        var y = insets.top
        for i in items.indices {
            let v = materialize(i)
            y += v.measure(MUProposal(w, nil)).height + spacing
        }
        return (items.isEmpty ? y : y - spacing) + insets.bottom
    }

    func measureWidth(maxWidth: CGFloat) -> CGFloat {
        ctx.enter()
        let avail = max(0, maxWidth - insets.left - insets.right)
        var maxW: CGFloat = 0
        for i in items.indices {
            let v = materialize(i)
            maxW = max(maxW, min(avail, v.measure(MUProposal(nil, nil)).width))
        }
        return maxW > 0 ? maxW + insets.left + insets.right : 0
    }

    private let prefetch: CGFloat = 700
    private var nextPendingY: CGFloat?

    /// Scrolling within the materialized region only moves the viewport. Layout
    /// again when the next deferred row enters the same prefetch window.
    func needsMoreRows(in visible: CGRect) -> Bool {
        guard lazy, let nextPendingY else { return false }
        return visible.maxY + prefetch >= nextPendingY
    }

    func frame(ofId id: String) -> CGRect? {
        items.first { $0.node.id == id }?.view?.frame
    }

    var firstGreedyW: Bool { items.contains { $0.view?.greedyW ?? false } }
}

/// Content of a popover: a padded column of nodes, sized to fit.
final class MUPopoverController: UIViewController, UIPopoverPresentationControllerDelegate {
    private let nodes: [MatchNode]
    private let ctx: MUContext
    private var column: MUColumn!

    init(nodes: [MatchNode], ctx: MUContext) {
        self.nodes = nodes
        self.ctx = ctx
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        column = MUColumn(ctx: ctx, container: view)
        column.spacing = 10
        column.insets = UIEdgeInsets(top: 14, left: 14, bottom: 14, right: 14)
        column.set(nodes)
        let h = column.layout(width: 300)
        preferredContentSize = CGSize(width: 300, height: h)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        column.markDirty()
        column.layout(width: view.bounds.width, origin: CGPoint(x: 0, y: view.safeAreaInsets.top))
    }

    func adaptivePresentationStyle(for controller: UIPresentationController, traitCollection: UITraitCollection) -> UIModalPresentationStyle { .none }
}
