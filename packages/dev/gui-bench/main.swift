import UIKit

// Prepare the independent JS session while Catalyst initializes. No UI work
// runs on this queue. The scene takes sole ownership after the group completes.
private final class Preparation: @unchecked Sendable {
    let list: Bool
    let rows: Int
    private let group = DispatchGroup()
    private var session: MatchJSXRuntime?

    init() {
        let args = CommandLine.arguments
        list = args[args.firstIndex(of: "--scenario")! + 1] == "list"
        rows = Int(args[args.firstIndex(of: "--rows")! + 1])!
        DispatchQueue.global(qos: .userInitiated).async(group: group) { [self] in
            let url = Bundle.main.url(forResource: "dashboard", withExtension: "js")!
            let script = try! String(contentsOf: url, encoding: .utf8)
            let runtime = try! MatchJSXRuntime(script: script, expectedId: "dashboard", initialUpdate: false)
            runtime.update(factsJson: "{\"rows\":\(rows),\"list\":\(list)}")
            precondition(!runtime.hasFaulted)
            session = runtime
        }
    }

    @MainActor func take() -> MatchJSXRuntime {
        group.wait()
        defer { session = nil }
        return session!
    }
}

private let preparation = Preparation()

final class Dashboard: UIViewController {
    private let list = preparation.list
    private let runtime = preparation.take()
    private let header = MUFragmentView()
    private let sidebar = MUFragmentView()
    private let orders = MUFixedRowList()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(white: 0.96, alpha: 1)
        view.addSubview(header)
        header.set(runtime.screen(part: "header")!.body)
        if !list {
            view.addSubview(sidebar)
            sidebar.set(runtime.screen(part: "sidebar")!.body)
            orders.header.set(runtime.screen(part: "summary")!.body)
            orders.contentInset = UIEdgeInsets(top: 24, left: 0, bottom: 24, right: 0)
            orders.contentOffset.y = -24
        }
        view.addSubview(orders)
        orders.setRows(count: preparation.rows, rowHeight: 52) { [runtime] range in
            precondition(runtime.update(factsJSON: "{\"start\":\(range.lowerBound),\"end\":\(range.upperBound)}"))
            return runtime.screen(part: "rows")!.body
        }
    }

    // Separate from timed runs. Exercise the real provider and views at both
    // extremes of the list, including a disjoint jump and scrolling backward.
    func verifyRows() {
        view.layoutIfNeeded()
        orders.layoutIfNeeded()
        let top = orders.header.frame.height
        precondition(top == (list ? 0 : 524))
        precondition(orders.contentSize.height == top + CGFloat(preparation.rows) * 52)
        func labels(_ v: UIView) -> [String] {
            if let label = v as? UILabel, let text = label.text { return [text] }
            return v.subviews.flatMap { labels($0) }
        }
        for i in [0, preparation.rows - 1, preparation.rows / 2, 2, 0] {
            orders.contentOffset.y = min(top + CGFloat(i) * 52, orders.contentSize.height - orders.bounds.height)
            orders.layoutIfNeeded()
            let visible = orders.subviews.compactMap { $0 as? MUFragmentView }.filter { $0 !== orders.header }
            precondition(visible.count <= Int(ceil(orders.bounds.height / 52)) + 3)
            let y = top + CGFloat(i) * 52
            let row = visible.first { $0.frame.minY == y }!
            row.layoutIfNeeded()
            precondition(labels(row).contains("#\(10200 + i)"))
        }
        print("Verified \(preparation.rows) rows")
        exit(0)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let b = view.bounds.inset(by: view.safeAreaInsets)
        let left: CGFloat = list ? 0 : 240
        let top: CGFloat = list ? 44 : 64
        sidebar.frame = CGRect(x: b.minX, y: b.minY, width: left, height: b.height)
        header.frame = CGRect(x: b.minX + left, y: b.minY, width: b.width - left, height: top)
        let region = CGRect(x: b.minX + left, y: b.minY + top, width: b.width - left, height: b.height - top)
        orders.frame = region.insetBy(dx: list ? 0 : 24, dy: 0)
    }
}

final class Scene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        let ws = scene as! UIWindowScene
        let size = CGSize(width: 1280, height: 800)
        ws.sizeRestrictions?.maximumSize = size
        ws.sizeRestrictions?.minimumSize = size
        let w = UIWindow(windowScene: ws)
        w.overrideUserInterfaceStyle = .light
        let dashboard = Dashboard()
        w.rootViewController = dashboard
        window = w
        w.makeKeyAndVisible()
        if CommandLine.arguments.contains("--verify") {
            DispatchQueue.main.async { dashboard.verifyRows() }
        }
    }
}
final class Delegate: UIResponder, UIApplicationDelegate {
    func application(_ app: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: nil, sessionRole: session.role)
        config.delegateClass = Scene.self
        return config
    }
}
UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(Delegate.self))
