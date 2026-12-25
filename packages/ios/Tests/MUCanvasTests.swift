import XCTest
import UIKit
@testable import MatchUIKit

/// `<Canvas>` against the file its JS and Kotlin twins run: packages/jsx/test/canvas.vectors.json.
final class MUCanvasTests: XCTestCase {
    private struct Parse: Decodable {
        let name: String
        let cv: String
        let ok: Bool
        let end: String?
        let `repeat`: Repeat?

        struct Repeat: Decodable {
            let text: String
            let count: Int
            init(from decoder: Decoder) throws {
                var c = try decoder.unkeyedContainer()
                text = try c.decode(String.self)
                count = try c.decode(Int.self)
            }
        }
    }

    private struct Colour: Decodable { let token: String; let dark: Bool; let color: String; let alpha: Double }

    private struct Draw: Decodable {
        let name: String
        let cv: String
        let from: String?
        let t: Double?
        let w: Double
        let h: Double
        let out: [Step]
    }

    private struct Step: Decodable {
        let words: String
        let c: String
        let n: [Double]
        init(_ words: String, _ c: String, _ n: [Double]) { self.words = words; self.c = c; self.n = n }
        init(from decoder: Decoder) throws {
            var a = try decoder.unkeyedContainer()
            words = try a.decode(String.self)
            c = try a.decode(String.self)
            n = try a.decode([Double].self)
        }
    }

    private struct Vectors: Decodable { let parse: [Parse]; let color: [Colour]; let draw: [Draw] }

    private func vectors() throws -> Vectors {
        let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../jsx/test/canvas.vectors.json").standardizedFileURL
        guard let data = try? Data(contentsOf: file) else { throw XCTSkip("the vectors file isn't readable from this device") }
        return try JSONDecoder().decode(Vectors.self, from: data)
    }

    private func flat(_ item: MUCanvasItem) -> Step {
        func name(_ p: MUCanvasPaint) -> (String, [Double]) {
            switch p {
            case .color(let c): return (c, [])
            case .gradient(let i, let at): return ("g\(i)", at)
            }
        }
        func commands(_ d: MUCanvasPath) -> String { String(decoding: d.c, as: UTF8.self) }
        switch item {
        case .fill(let d, let evenOdd, let paint, let opacity):
            let p = name(paint)
            return Step("fill \(p.0)\(evenOdd ? " eo" : "")", commands(d), d.n + [opacity] + p.1)
        case .stroke(let d, let paint, let w, let dash, let cap, let join, let miter, let opacity):
            let p = name(paint)
            return Step("stroke \(p.0) \(cap.isEmpty ? "-" : cap)\(join.isEmpty ? "-" : join)", commands(d), d.n + [w, miter, opacity] + dash + p.1)
        case .clip(let d, let evenOdd): return Step("clip\(evenOdd ? " eo" : "")", commands(d), d.n)
        case .placed(let i, let x, let y, let ax, let ay): return Step("at \(i)", "", [x, y, ax, ay])
        case .pop: return Step("pop", "", [])
        }
    }

    func testVectors() throws {
        let all = try vectors()
        XCTAssertGreaterThan(all.draw.count, 30)
        for c in all.parse {
            let cv = c.cv + (c.repeat.map { String(repeating: $0.text, count: $0.count) } ?? "") + (c.end ?? "")
            XCTAssertEqual(MUCanvasProgram(cv) != nil, c.ok, c.name)
        }
        for c in all.color {
            let got = MUCanvasProgram.pick(c.token, dark: c.dark)
            XCTAssertEqual(got.color, c.color, c.token)
            XCTAssertEqual(got.alpha, c.alpha, c.token)
        }
        for c in all.draw {
            var program = MUCanvasProgram(c.cv)
            if let t = c.t { program = program?.moved(from: c.from.flatMap { MUCanvasProgram($0) }, t) }
            let got = (program?.layout(width: c.w, height: c.h) ?? []).map(flat)
            XCTAssertEqual(got.map(\.words), c.out.map(\.words), c.name)
            XCTAssertEqual(got.map(\.c), c.out.map(\.c), c.name)
            for (a, b) in zip(got, c.out) {
                XCTAssertEqual(a.n.count, b.n.count, c.name)
                for (x, y) in zip(a.n, b.n) { XCTAssertEqual(x, y, accuracy: 1e-3, c.name) }
            }
        }
    }

    @MainActor func testViewSizesAndPlacesChildren() throws {
        let wire = #"{"t":"canvas","id":"c","al":"Climb","cv":"1|v0 0 100 50;c|b50 25 10|fred;@|b100 0 1 0 0 0","c":[{"t":"text","v":"410 m"}]}"#
        let node = try JSONDecoder().decode(MatchNode.self, from: Data(wire.utf8))
        let view = MUNodeView(node: node, env: MUEnv(), ctx: MUContext())
        XCTAssertEqual(view.measure(MUProposal(200, nil)), CGSize(width: 200, height: 100))
        view.place(CGRect(x: 0, y: 0, width: 200, height: 100))
        XCTAssertEqual(view.accessibilityLabel, "Climb")
        let label = try XCTUnwrap(view.kids.first)
        XCTAssertEqual(label.frame.maxX, 200, accuracy: 1)
        XCTAssertEqual(label.frame.minY, 0, accuracy: 1)
    }
}
