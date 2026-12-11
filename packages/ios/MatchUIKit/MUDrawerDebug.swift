import UIKit

#if DEBUG
// MARK: - Drawer performance probe
//
// A drawer drag is the one gesture in this app that runs at display rate while
// something expensive is on screen, so it is where "feels laggy" shows up first.
// The hard part is that the cost is never in the gesture — it is in how much of
// the view tree the gesture invalidates. This probe measures exactly that:
// how many times a body actually ran, and what the display managed while it did.

/// Counts body evaluations by name and tracks the real frame interval.
@MainActor
public final class DrawerPerf {
    public static let shared = DrawerPerf()

    public private(set) var counts: [String: Int] = [:]
    /// Rolling frame intervals in milliseconds, newest last.
    public private(set) var frames: [Double] = []
    private var link: CADisplayLink?
    private var lastStamp: CFTimeInterval = 0
    /// Counts recorded when the current measurement window opened.
    private var baseline: [String: Int] = [:]
    public private(set) var measuring = false
    private var closeTask: Task<Void, Never>?

    /// Record `amount` of a named quantity — usually one evaluation of a body,
    /// sometimes a count of the work that body did. Free when the probe is idle.
    public func tick(_ name: String, _ amount: Int = 1) {
        guard measuring else { return }
        counts[name, default: 0] += amount
    }

    /// Begin a window if one isn't open. Called from the drag itself, so the
    /// numbers always describe the gesture you just made — no REC button to hit
    /// before the thing you wanted to measure.
    public func beginDragWindow() {
        closeTask?.cancel()
        closeTask = nil
        if !measuring { startMeasuring() }
    }

    /// Close the window shortly after the gesture, so the settle animation —
    /// where dropped frames are most visible — is inside the measurement.
    public func endDragWindow() {
        closeTask?.cancel()
        closeTask = Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(450))
            guard !Task.isCancelled else { return }
            stopMeasuring()
        }
    }

    public func startMeasuring() {
        guard !measuring else { return }
        baseline = counts
        frames.removeAll(keepingCapacity: true)
        measuring = true
        lastStamp = 0
        let link = CADisplayLink(target: DisplayLinkProxy(self), selector: #selector(DisplayLinkProxy.step(_:)))
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    public func stopMeasuring() {
        measuring = false
        link?.invalidate()
        link = nil
    }

    public func reset() {
        counts.removeAll()
        baseline.removeAll()
        frames.removeAll()
    }

    /// Evaluations since the window opened.
    public func delta(_ name: String) -> Int {
        (counts[name] ?? 0) - (baseline[name] ?? 0)
    }

    public var deltas: [(String, Int)] {
        counts.keys
            .map { ($0, delta($0)) }
            .filter { $0.1 > 0 }
            .sorted { $0.1 > $1.1 }
    }

    /// The slowest frame in the window — a single 40 ms frame is what a hitch
    /// feels like, and an average would hide it.
    public var worstFrameMS: Double { frames.max() ?? 0 }

    public var averageFrameMS: Double {
        guard !frames.isEmpty else { return 0 }
        return frames.reduce(0, +) / Double(frames.count)
    }

    /// Frames that missed a 60 Hz budget (16.7 ms), as a share of the window.
    public var droppedShare: Double {
        guard !frames.isEmpty else { return 0 }
        return Double(frames.filter { $0 > 17 }.count) / Double(frames.count)
    }

    fileprivate func record(_ stamp: CFTimeInterval) {
        defer { lastStamp = stamp }
        guard lastStamp > 0 else { return }
        frames.append((stamp - lastStamp) * 1000)
        if frames.count > 600 { frames.removeFirst(frames.count - 600) }
    }
}

/// `CADisplayLink` retains its target, so the probe cannot be it.
private final class DisplayLinkProxy {
    private weak var perf: DrawerPerf?
    init(_ perf: DrawerPerf) { self.perf = perf }

    @objc public func step(_ link: CADisplayLink) {
        MainActor.assumeIsolated { perf?.record(link.timestamp) }
    }
}

#endif

/// Whether the drawer debug overlay is drawn; the toggle lives in Settings. Outside
/// `#if DEBUG` because Settings keeps the setting in every build (only debug draws it).
public enum DrawerDebug {
    public static let key = "debug.drawer.overlay"

    public static var isOn: Bool {
        UserDefaults.standard.bool(forKey: key)
    }
}
