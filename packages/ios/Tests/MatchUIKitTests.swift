import XCTest
import UIKit
@testable import MatchUIKit

final class MatchUIKitTests: XCTestCase {
    private func node(_ wire: String) throws -> MatchNode {
        try JSONDecoder().decode(MatchNode.self, from: Data(wire.utf8))
    }

    @MainActor func testBundleGlobals() throws {
        for name in ["__matchBundle", "__MATCH_BUNDLE__"] {
            let script = "globalThis.\(name) = {id:'demo',createSession:()=>({update:()=>true})}"
            _ = try MatchJSXRuntime(script: script, expectedId: "demo")
        }
    }

    @MainActor func testProminentButton() throws {
        let n = try node(#"{"t":"button","id":"save","al":"Save trail","a":"save","s":"glass-prominent","tone":"green","label":{"v":"Save"}}"#)
        let view = MUNodeView(node: n, env: MUEnv(), ctx: MUContext())
        let button = try XCTUnwrap(view.subviews.compactMap { $0 as? UIButton }.first)
        XCTAssertEqual(view.accessibilityIdentifier, "save")
        XCTAssertFalse(view.isAccessibilityElement)
        XCTAssertEqual(button.accessibilityIdentifier, "save")
        XCTAssertEqual(button.accessibilityLabel, "Save trail")
        let glass = try XCTUnwrap(view.subviews.compactMap { $0 as? UIVisualEffectView }.first)
        if #available(iOS 26, *) {
            XCTAssertNotNil((glass.effect as? UIGlassEffect)?.tintColor)
        } else {
            XCTAssertNotNil(glass.contentView.backgroundColor)
        }
    }

    @MainActor func testRowActivationAndReuse() throws {
        let ctx = MUContext()
        var actions: [String] = []
        ctx.onTap = { action, _ in actions.append(action) }
        let row = try node(#"{"t":"row","id":"route","a":"open","c":[{"t":"text","v":"Loop"},{"t":"stack","c":[{"t":"text","v":"3 km"},{"t":"text","v":"hidden","ahl":true}]}]}"#)
        let view = MUNodeView(node: row, env: MUEnv(), ctx: ctx)
        XCTAssertTrue(view.isAccessibilityElement)
        XCTAssertTrue(view.accessibilityTraits.contains(.button))
        XCTAssertEqual(view.accessibilityLabel, "Loop, 3 km")
        XCTAssertTrue(view.accessibilityActivate())
        XCTAssertEqual(actions, ["open"])
        view.update(try node(#"{"t":"row","a":"open","al":"Route","c":[]}"#), env: MUEnv())
        XCTAssertEqual(view.accessibilityLabel, "Route")
        view.update(try node(#"{"t":"row","c":[]}"#), env: MUEnv())
        XCTAssertFalse(view.isAccessibilityElement)
        XCTAssertNil(view.accessibilityIdentifier)
        XCTAssertNil(view.accessibilityLabel)
        XCTAssertFalse(view.accessibilityTraits.contains(.button))
    }

    @MainActor func testNestedButtonRemainsReachable() throws {
        let stack = try node(#"{"t":"stack","a":"open","c":[{"t":"text","v":"Loop"},{"t":"button","id":"save","a":"save","label":{"v":"Save"}}]}"#)
        let view = MUNodeView(node: stack, env: MUEnv(), ctx: MUContext())
        XCTAssertFalse(view.isAccessibilityElement)
    }
}
