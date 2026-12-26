import XCTest
import UIKit
@testable import MatchUIKit

final class MatchUIKitTests: XCTestCase {
    private func node(_ wire: String) throws -> MatchNode {
        try JSONDecoder().decode(MatchNode.self, from: Data(wire.utf8))
    }

    @MainActor func testTransparentFieldColorSurvivesRepeatedLookup() throws {
        let oldTheme = MU.theme
        defer { MU.theme = oldTheme }
        MU.theme = MUTheme()
        for _ in 0..<3 {
            XCTAssertEqual(try XCTUnwrap(MU.color("transparent")).cgColor.alpha, 0)
            XCTAssertEqual(try XCTUnwrap(MU.color("clear")).cgColor.alpha, 0)
            XCTAssertNil(MU.color("invalid-color"))
        }
    }

    @MainActor func testBundleGlobals() throws {
        for name in ["__matchBundle", "__MATCH_BUNDLE__"] {
            let script = "globalThis.\(name) = {id:'demo',createSession:()=>({update:()=>true})}"
            _ = try MatchJSXRuntime(script: script, expectedId: "demo")
        }
    }

    /// The cases packages/server signs and checks, and MatchTrustTest.kt.
    @MainActor func testTrustAgreesWithTheSharedVectors() throws {
        struct Vectors: Decodable {
            struct Case: Decodable { let name: String, keys: [String], id: String, sha256: String, sigs: [String], ok: Bool }
            let cases: [Case]
        }
        let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("../../server/test/signing.vectors.json")
        for c in try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: file)).cases {
            try MatchTrust.keys(c.keys)
            XCTAssertEqual(MatchTrust.accepts(id: c.id, sha256: c.sha256, signatures: c.sigs), c.ok, c.name)
        }
        XCTAssertThrowsError(try MatchTrust.keys(["AAAA"]))
    }

    func testAHungCallLeavesANoteUntilItEnds() {
        let build = "test-" + UUID().uuidString
        MatchHangGuard.watch(build) {
            XCTAssertFalse(MatchHangGuard.hung(build))
            Thread.sleep(forTimeInterval: MatchHangGuard.limit + 1)
            XCTAssertTrue(MatchHangGuard.hung(build), "what the next launch finds if the app ends here")
        }
        XCTAssertFalse(MatchHangGuard.hung(build), "it was only slow")
    }

    @MainActor func testAReplayIsMaskedAndIsTheScreenUsedLast() throws {
        let script = "globalThis.__matchBundle={id:'demo',createSession:()=>({update:()=>true,setConfig:()=>true,tap:()=>true,screenJson:()=>'null'})}"
        XCTAssertNil(MatchReplay.take())
        MatchReplay.start()
        defer { MatchReplay.stop() }
        let front = try MatchJSXRuntime(script: script), other = try MatchJSXRuntime(script: script)
        _ = other.setConfig(key: "locale", json: "\"th\"")
        _ = front.update(factsJSON: #"{"name":"Anna Lindqvist"}"#)
        _ = front.tap(action: "@save", arg: "Anna Lindqvist")
        let replay = try XCTUnwrap(MatchReplay.take())
        XCTAssertFalse(replay.contains("Anna"))
        XCTAssertTrue(replay.contains("Xxxx Xxxxxxxxx"))
        XCTAssertTrue(replay.contains(#""masked":true"#))
        _ = front.update(factsJSON: #"{"name":"Anna Lindqvist","password":"hunter2"}"#)
        let full = try XCTUnwrap(MatchReplay.take(state: true))
        XCTAssertTrue(full.contains("Anna Lindqvist"))
        XCTAssertFalse(full.contains("hunter2"))
        MatchReplay.stop()
        _ = front.tap(action: "@save", arg: "")
        XCTAssertNil(MatchReplay.take(), "stopped")
        MatchReplay.start()
        _ = front.tap(action: "@save", arg: "")
        XCTAssertNil(MatchReplay.take(state: true), "a screen that was open when it stopped does not record again")
        withExtendedLifetime((front, other)) {}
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
