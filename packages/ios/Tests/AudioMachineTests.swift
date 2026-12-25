import XCTest
@testable import MatchAudio

/// The vectors machine.mjs wrote (packages/jsx/audio/vectors.json): the same in, the same out.
final class AudioMachineTests: XCTestCase {
    private func vectors() throws -> [String: Any] {
        let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../jsx/audio/vectors.json").standardizedFileURL
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
    }

    /// Numbers as thousandths, so 1 and 1.0 and a last bit are the same.
    private func plain(_ v: Any) -> NSObject {
        if let n = v as? NSNumber {
            return CFGetTypeID(n) == CFBooleanGetTypeID() ? n : NSNumber(value: Int64((n.doubleValue * 1000).rounded()))
        }
        if let d = v as? [String: Any] { return d.mapValues(plain) as NSDictionary }
        if let a = v as? [Any] { return a.map(plain) as NSArray }
        return v as? NSObject ?? NSNull()
    }

    private func wire(_ d: AudioDo) -> [String: Any] {
        switch d {
        case .open(let i, let at, let play, let rate): ["do": "open", "url": i.url, "id": i.id, "at": at, "play": play, "rate": rate]
        case .play(let rate): ["do": "play", "rate": rate]
        case .pause: ["do": "pause"]
        case .seek(let at): ["do": "seek", "at": at]
        case .rate(let rate): ["do": "rate", "rate": rate]
        case .stop: ["do": "stop"]
        }
    }

    private func apply(_ m: inout AudioMachine, _ i: [String: Any], _ now: Double) -> [AudioDo] {
        func n(_ k: String) -> Double? { (i[k] as? NSNumber)?.doubleValue }
        switch i["op"] as? String {
        case "load":
            let items = (i["items"] as? [[String: Any]] ?? []).map {
                MatchAudioItem(id: $0["id"] as? String ?? "", url: $0["url"] as? String ?? "", title: $0["title"] as? String ?? "",
                               artist: $0["artist"] as? String ?? "", duration: ($0["duration"] as? NSNumber)?.doubleValue ?? 0)
            }
            return m.load(items, index: Int(n("index") ?? 0), from: n("pos"), play: i["play"] as? Bool ?? false, now)
        case "play": return m.play(now)
        case "pause": return m.pause(now)
        case "toggle": return m.toggle(now)
        case "stop": return m.stop(now)
        case "seek": return m.seek(n("to") ?? .nan, now)
        case "skip": return m.skip(n("by") ?? .nan, now)
        case "next": return m.next(now)
        case "prev": return m.previous(now)
        case "rate": return m.setRate(n("rate") ?? .nan, now)
        case "sleep": m.sleep(minutes: n("minutes") ?? 0, atEnd: i["atEnd"] as? Bool ?? false, now)
        case "ready": m.ready(n("duration") ?? 0, now)
        case "stalled": m.stalled(now)
        case "moving": m.moving(n("pos"), now)
        case "sync": m.sync(n("pos") ?? .nan, now)
        case "ended": return m.ended(now)
        case "failed": m.failed(i["message"] as? String ?? "", now)
        case "interrupted": return m.interrupted(now)
        case "uninterrupted": return m.uninterrupted(resume: i["resume"] as? Bool ?? false, now)
        case "unplugged": return m.unplugged(now)
        case "tick": return m.tick(now)
        default: break
        }
        return []
    }

    func testStories() throws {
        let stories = try XCTUnwrap(vectors()["stories"] as? [[String: Any]])
        XCTAssertGreaterThan(stories.count, 10)
        for story in stories {
            var m = AudioMachine()
            for (n, step) in try XCTUnwrap(story["steps"] as? [[String: Any]]).enumerated() {
                let now = try XCTUnwrap(step["now"] as? NSNumber).doubleValue
                let does = apply(&m, try XCTUnwrap(step["input"] as? [String: Any]), now).map(wire)
                XCTAssertEqual(plain(does), plain(try XCTUnwrap(step["does"])), "\(story["name"] ?? ""), step \(n) does")
                XCTAssertEqual(plain(m.wire(now)), plain(try XCTUnwrap(step["then"])), "\(story["name"] ?? ""), step \(n) then")
            }
        }
    }

    func testAddresses() throws {
        for u in try XCTUnwrap(vectors()["urls"] as? [[String: Any]]) {
            let url = try XCTUnwrap(u["url"] as? String)
            XCTAssertEqual(AudioMachine.playable(url), u["ok"] as? Bool, url)
        }
    }
}
