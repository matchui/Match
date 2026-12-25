import UIKit

/// The live gesture of one node (JSX `gesture`): the view follows the finger here, frame by frame, and
/// the bundle hears only a begin, throttled changes and an end. The rules are in MUGestureMath.
@MainActor final class MULiveGesture: NSObject, UIGestureRecognizerDelegate {
    private weak var host: MUNodeView?
    private var spec: MatchGesture
    /// What is drawn: the view's distance from its laid-out place, scale and rotation.
    private(set) var state: MUGestureState
    /// Where the running spring goes, else where the view rests.
    private var target: MUGestureState
    private lazy var pan = UIPanGestureRecognizer(target: self, action: #selector(onPan(_:)))
    private lazy var pinch = UIPinchGestureRecognizer(target: self, action: #selector(onPinch(_:)))
    private lazy var turn = UIRotationGestureRecognizer(target: self, action: #selector(onTurn(_:)))

    // The gesture under way: the recognizers still down, and the undamped values the fingers started from.
    private var down: Set<UIGestureRecognizer> = []
    private var raw = MUGestureState()
    private var velocity = CGPoint.zero
    private var lastSent = -Double.infinity
    private var lastArg = ""
    private var pending: Timer?

    // The spring.
    private var link: CADisplayLink?
    private var startedAt: CFTimeInterval = 0
    private var from = MUGestureState()
    private var speed = MUGestureState(x: 0, y: 0, scale: 0, rotation: 0)

    init(host: MUNodeView, spec: MatchGesture) {
        self.host = host
        self.spec = spec
        state = spec.rest
        target = spec.rest
        super.init()
        for g in [pan, pinch, turn] as [UIGestureRecognizer] {
            g.delegate = self
            host.addGestureRecognizer(g)
        }
        enable()
        host.setLive(state)
    }

    func update(_ next: MatchGesture) {
        guard next != spec else { return }
        let moved = next.rest != spec.rest
        spec = next
        enable()
        // Under a finger the new resting place waits for the end.
        if moved && down.isEmpty { spring(to: next.rest) }
    }

    /// The node no longer has a gesture.
    func remove() {
        stopSpring()
        pending?.invalidate()
        pending = nil
        down = []
        for g in [pan, pinch, turn] as [UIGestureRecognizer] { host?.removeGestureRecognizer(g) }
        host?.setLive(MUGestureState())
    }

    /// Off screen there are no frames to draw a spring with.
    func leftWindow() {
        guard link != nil else { return }
        stopSpring()
        show(target)
    }

    private func enable() {
        pan.isEnabled = spec.axis != nil
        pinch.isEnabled = spec.pinch != nil
        turn.isEnabled = spec.rotate == true
    }

    private func show(_ s: MUGestureState) {
        state = s
        host?.setLive(s)
    }

    // MARK: fingers

    @objc private func onPan(_ g: UIPanGestureRecognizer) {
        // Measured in the parent, which does not move with the view.
        let space = host?.superview
        switch g.state {
        case .began:
            begin(g)
            g.setTranslation(.zero, in: space)
        case .changed:
            let t = g.translation(in: space)
            g.setTranslation(.zero, in: space)
            if spec.axis != "y" { raw.x += Double(t.x) }
            if spec.axis != "x" { raw.y += Double(t.y) }
            follow()
        case .ended:
            velocity = g.velocity(in: space)
            if spec.axis == "x" { velocity.y = 0 }
            if spec.axis == "y" { velocity.x = 0 }
            finish(g)
        case .cancelled, .failed: finish(g)
        default: break
        }
    }

    @objc private func onPinch(_ g: UIPinchGestureRecognizer) {
        switch g.state {
        case .began: begin(g); g.scale = 1
        case .changed: raw.scale *= Double(g.scale); g.scale = 1; follow()
        case .ended, .cancelled, .failed: finish(g)
        default: break
        }
    }

    @objc private func onTurn(_ g: UIRotationGestureRecognizer) {
        switch g.state {
        case .began: begin(g); g.rotation = 0
        case .changed: raw.rotation += Double(g.rotation) * 180 / .pi; g.rotation = 0; follow()
        case .ended, .cancelled, .failed: finish(g)
        default: break
        }
    }

    private var stretchPt: Double { spec.noRubber == true ? 0 : MUGestureMath.rubberPt }
    private var stretchScale: Double { spec.noRubber == true ? 0 : MUGestureMath.rubberScale }

    private func begin(_ g: UIGestureRecognizer) {
        let first = down.isEmpty
        down.insert(g)
        guard first else { return }
        stopSpring()
        velocity = .zero
        raw = state
        raw.x = MUGestureMath.unfollow(state.x, spec.bound(0), spec.bound(2), stretchPt)
        raw.y = MUGestureMath.unfollow(state.y, spec.bound(1), spec.bound(3), stretchPt)
        if let p = spec.pinch, p.count == 2 { raw.scale = MUGestureMath.unfollow(state.scale, p[0], p[1], stretchScale) }
        lastSent = -.infinity
        lastArg = ""
        if spec.wants("b") { send("b") }
    }

    private func follow() {
        guard !down.isEmpty else { return }
        var s = raw
        s.x = MUGestureMath.follow(raw.x, spec.bound(0), spec.bound(2), stretchPt)
        s.y = MUGestureMath.follow(raw.y, spec.bound(1), spec.bound(3), stretchPt)
        if let p = spec.pinch, p.count == 2 { s.scale = MUGestureMath.follow(raw.scale, p[0], p[1], stretchScale) }
        show(s)
        change()
    }

    private func finish(_ g: UIGestureRecognizer) {
        guard down.remove(g) != nil, down.isEmpty else { return }
        pending?.invalidate()
        pending = nil
        let v = velocity
        let (to, snap) = MUGestureMath.settle(spec, state, vx: Double(v.x), vy: Double(v.y))
        let at = state
        spring(to: to, vx: Double(v.x), vy: Double(v.y))
        if spec.wants("e") { send(MUGestureMath.endArg(at, vx: Double(v.x), vy: Double(v.y), to: to, snap: snap)) }
    }

    // MARK: events

    /// At most one change per `every` ms, and the last one always arrives (here or with the end).
    private func change() {
        guard spec.wants("c"), pending == nil else { return }
        let now = CACurrentMediaTime() * 1000
        let every = spec.every ?? 100
        if MUGestureMath.due(now, lastSent, every) { sendChange(now); return }
        let t = Timer(timeInterval: max(0.001, (lastSent + every - now) / 1000), repeats: false) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.pending = nil
                self.sendChange(CACurrentMediaTime() * 1000)
            }
        }
        pending = t
        RunLoop.main.add(t, forMode: .common)
    }

    private func sendChange(_ now: Double) {
        let arg = "c:" + MUGestureMath.stateArg(state)
        guard arg != lastArg else { return }
        lastArg = arg
        lastSent = now
        send(arg)
    }

    private func send(_ arg: String) {
        if let a = spec.action { host?.ctx.onTap(a, arg) }
    }

    // MARK: the spring

    private func spring(to: MUGestureState, vx: Double = 0, vy: Double = 0) {
        // A spring on its way hands over its speed, so a new target bends its path.
        var v = MUGestureState(x: vx, y: vy, scale: 0, rotation: 0)
        if link != nil {
            let t = CACurrentMediaTime() - startedAt, dt = 1.0 / 120
            let a = position(t), b = position(t + dt)
            v = MUGestureState(x: (b.x - a.x) / dt, y: (b.y - a.y) / dt, scale: (b.scale - a.scale) / dt, rotation: (b.rotation - a.rotation) / dt)
        }
        stopSpring()
        target = to
        guard to != state else { return }
        guard host?.window != nil, !UIAccessibility.isReduceMotionEnabled else { show(to); return }
        from = state
        speed = MUGestureState(
            x: MUGestureMath.launch(v.x, to.x - from.x), y: MUGestureMath.launch(v.y, to.y - from.y),
            scale: MUGestureMath.launch(v.scale, to.scale - from.scale), rotation: MUGestureMath.launch(v.rotation, to.rotation - from.rotation))
        startedAt = CACurrentMediaTime()
        let l = CADisplayLink(target: Ticker(self), selector: #selector(Ticker.step))
        l.add(to: .main, forMode: .common)
        link = l
    }

    private func position(_ t: Double) -> MUGestureState {
        MUGestureState(
            x: target.x + MUGestureMath.spring(from.x - target.x, speed.x, t),
            y: target.y + MUGestureMath.spring(from.y - target.y, speed.y, t),
            scale: target.scale + MUGestureMath.spring(from.scale - target.scale, speed.scale, t),
            rotation: target.rotation + MUGestureMath.spring(from.rotation - target.rotation, speed.rotation, t))
    }

    fileprivate func step() {
        let t = CACurrentMediaTime() - startedAt
        if t >= MUGestureMath.springMax {
            stopSpring()
            show(target)
        } else { show(position(max(0, t))) }
    }

    private func stopSpring() {
        link?.invalidate()
        link = nil
    }

    /// `CADisplayLink` retains its target.
    @MainActor private final class Ticker: NSObject {
        weak var owner: MULiveGesture?
        init(_ owner: MULiveGesture) { self.owner = owner }
        @objc func step(_ link: CADisplayLink) {
            if let owner { owner.step() } else { link.invalidate() }
        }
    }

    // MARK: sharing the touch

    func gestureRecognizerShouldBegin(_ g: UIGestureRecognizer) -> Bool {
        guard g === pan, let axis = spec.axis, down.isEmpty, pan.numberOfTouches < 2 else { return true }
        let t = pan.translation(in: host?.superview)
        let v = t == .zero ? pan.velocity(in: host?.superview) : t
        return MUGestureMath.decide(Double(v.x), Double(v.y), slop: 0, axis: axis) != .leave
    }

    func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        other === pan || other === pinch || other === turn
    }

    /// Scrollers and sheets around the view wait for the drag to say no, which a swipe across its axis does at once.
    func gestureRecognizer(_ g: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
        guard g === pan, let host, let v = other.view, v !== host, !(other is UIScreenEdgePanGestureRecognizer) else { return false }
        return other is UIPanGestureRecognizer && host.isDescendant(of: v)
    }

    /// The edge swipe back and a scroller inside the view go first.
    func gestureRecognizer(_ g: UIGestureRecognizer, shouldRequireFailureOf other: UIGestureRecognizer) -> Bool {
        guard g === pan else { return false }
        if other is UIScreenEdgePanGestureRecognizer { return true }
        guard let host, let v = other.view as? UIScrollView, other === v.panGestureRecognizer else { return false }
        return v.isDescendant(of: host)
    }
}
