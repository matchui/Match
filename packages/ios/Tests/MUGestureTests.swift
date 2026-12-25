import XCTest
import UIKit
@testable import MatchUIKit

final class MUGestureTests: XCTestCase {
    /// packages/dev/gesture.vectors.json, the table the JavaScript and Kotlin maths run too.
    func testMathsAgreesWithEverySharedVector() throws {
        let packages = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: packages.appendingPathComponent("dev/gesture.vectors.json"))
        let vectors = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [[Any]])
        XCTAssertGreaterThan(vectors.count, 60)
        for v in vectors {
            let fn = try XCTUnwrap(v[0] as? String), a = try XCTUnwrap(v[1] as? [Any])
            let at = "\(fn)(\(a))"
            func n(_ i: Int) -> Double { (a[i] as? NSNumber)?.doubleValue ?? .nan }
            func opt(_ i: Int) -> Double? { (a[i] as? NSNumber)?.doubleValue }
            func numbers(_ x: Any) -> [Double] { (x as? [NSNumber] ?? []).map(\.doubleValue) }
            func state(_ x: Any) -> MUGestureState { let s = numbers(x); return MUGestureState(x: s[0], y: s[1], scale: s[2], rotation: s[3]) }
            func close(_ got: Double) { XCTAssertEqual(got, (v[2] as? NSNumber)?.doubleValue ?? .nan, accuracy: 1e-5, at) }
            typealias M = MUGestureMath
            switch fn {
            case "decide": XCTAssertEqual(M.decide(n(0), n(1), slop: n(2), axis: a[3] as? String ?? "").rawValue, v[2] as? String, at)
            case "rubber": close(M.rubber(n(0), n(1)))
            case "unrubber": close(M.unrubber(n(0), n(1)))
            case "follow": close(M.follow(n(0), opt(1), opt(2), n(3)))
            case "unfollow": close(M.unfollow(n(0), opt(1), opt(2), n(3)))
            case "settle":
                let g = try JSONDecoder().decode(MatchGesture.self, from: JSONSerialization.data(withJSONObject: a[0]))
                let r = M.settle(g, state(a[1]), vx: n(2), vy: n(3))
                XCTAssertEqual([r.to.x, r.to.y, r.to.scale, r.to.rotation, Double(r.snap)], numbers(v[2]), at)
            case "due": XCTAssertEqual(M.due(n(0), n(1), n(2)), v[2] as? Bool, at)
            case "spring": close(M.spring(n(0), n(1), n(2)))
            case "launch": close(M.launch(n(0), n(1)))
            case "stateArg": XCTAssertEqual(M.stateArg(state(a[0])), v[2] as? String, at)
            case "endArg": XCTAssertEqual(M.endArg(state(a[0]), vx: n(1), vy: n(2), to: state(a[3]), snap: Int(numbers(a[3])[4])), v[2] as? String, at)
            default: XCTFail("no \(fn) here")
            }
        }
    }

    @MainActor func testTheNodeRestsWhereTheWireSays() throws {
        func node(_ gs: String) throws -> MatchNode {
            try JSONDecoder().decode(MatchNode.self, from: Data(#"{"t":"stack","id":"c","w":50,"h":50\#(gs),"c":[]}"#.utf8))
        }
        let on = try node(#","gs":{"d":"x","b":[80,-1,0,-1],"at":[-80,0,1,0],"on":"e","a":"@c:gs"}"#)
        XCTAssertEqual(on.gesture?.bounds, [80, -1, 0, -1])
        let view = MUNodeView(node: on, env: MUEnv(), ctx: MUContext())
        XCTAssertEqual(view.transform.tx, -80)
        XCTAssertEqual(view.gestureRecognizers?.filter(\.isEnabled).count, 1)
        _ = view.update(try node(""), env: MUEnv())
        XCTAssertEqual(view.transform, .identity)
        XCTAssertEqual(view.gestureRecognizers?.count ?? 0, 0)
    }
}
