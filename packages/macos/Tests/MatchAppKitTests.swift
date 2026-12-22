import AppKit
import SwiftUI
import XCTest
import MatchAppKitSwiftUI
@testable import MatchAppKit

@MainActor
final class MatchAppKitTests: XCTestCase {
    private func text(_ value: String, height: Double = 24) -> MatchNode {
        MatchNode(kind: .text(MatchText(literal: value)), modifiers: MatchNodeModifiers(h: height))
    }

    func testAdaptiveControlThreshold() {
        _ = NSApplication.shared
        func rowHeight(width: CGFloat, wide: Bool = false) -> CGFloat {
            let view = MatchControlLayout(minimumLabelWidth: 180, indent: 38, spacing: 12,
                                          rowSpacing: 8, alwaysStack: wide) {
                Color.clear.frame(height: 30)
                Color.clear.frame(width: 160, height: 22)
            }
            return NSHostingView(rootView: view.frame(width: width)).fittingSize.height
        }
        XCTAssertEqual(rowHeight(width: 352), 30)
        XCTAssertEqual(rowHeight(width: 351), 60)
        XCTAssertEqual(rowHeight(width: 190), 60)
        XCTAssertEqual(rowHeight(width: 600, wide: true), 60)
    }

    func testSwiftUIBridgeKeepsHostSizing() throws {
        _ = NSApplication.shared
        let id = UUID()
        let row = MatchRowSurface.Row(id: id, y: 0, height: 28, title: "First", size: 13, color: "#171717")
        let host = NSHostingView(rootView: VStack(spacing: 0) {
            MatchColumn(nodes: [text("Heading")], width: 180).frame(width: 180, height: 36)
            MatchRows([row]).frame(width: 180, height: 60)
        })
        host.frame = CGRect(x: 0, y: 0, width: 180, height: 96)
        let window = NSWindow(contentRect: host.frame, styleMask: .borderless, backing: .buffered, defer: false)
        window.contentView = host
        defer { window.contentView = nil }
        window.layoutIfNeeded()
        host.layoutSubtreeIfNeeded()
        func find<T: NSView>(_ type: T.Type, in view: NSView) -> T? {
            if let found = view as? T { return found }
            for child in view.subviews {
                if let found = find(type, in: child) { return found }
            }
            return nil
        }
        let column = try XCTUnwrap(find(MatchCanvas.self, in: host))
        XCTAssertEqual(column.frame.size, CGSize(width: 180, height: 36))
        XCTAssertEqual(column.top, 24)
        let rows = try XCTUnwrap(find(MatchRowSurface.self, in: host))
        XCTAssertEqual(rows.frame.size, CGSize(width: 180, height: 60))
        XCTAssertNotNil(rows.titleBox(for: id))
    }

    func testHostFrameAndUnchangedLines() {
        let canvas = MatchCanvas(frame: CGRect(x: 3, y: 7, width: 160, height: 63))
        let frame = canvas.frame
        canvas.updateColumn([text("one"), text("two")], width: 160)
        let first = canvas.columnBox(at: 0), second = canvas.columnBox(at: 1)
        canvas.updateColumn([text("one"), text("two")], width: 160)
        XCTAssertTrue(first === canvas.columnBox(at: 0))
        canvas.updateColumn([text("changed", height: 30), text("two")], width: 160)
        XCTAssertFalse(first === canvas.columnBox(at: 0))
        XCTAssertTrue(second === canvas.columnBox(at: 1))
        XCTAssertEqual(second.frame.minY, 30)
        XCTAssertEqual(canvas.frame, frame)
        canvas.updateColumn([text("changed", height: 30), text("two")], width: 100)
        XCTAssertFalse(second === canvas.columnBox(at: 1))
        canvas.updateColumn([], width: 100)
        XCTAssertEqual(canvas.top, 0)
    }

    func testProviderReplacementAndJump() {
        let canvas = MatchCanvas()
        let rect = CGRect(x: 0, y: 5000, width: 180, height: 100)
        for label in ["a", "b"] {
            canvas.set([], width: 180, count: 10000, rowHeight: 20) { range in
                range.map { self.text(label + String($0)) }
            }
            canvas.prepare(rect)
            XCTAssertEqual(canvas.mounted, 249..<256)
            XCTAssertTrue(canvas.contains(label + "250", inRow: 250))
        }
        canvas.updateColumn([], width: 180)
        canvas.prepare(rect)
        XCTAssertTrue(canvas.mounted.isEmpty)
    }

    func testAccessoryReservesSpaceAndRetainsMeasurement() throws {
        let surface = MatchRowSurface(frame: CGRect(x: 0, y: 0, width: 220, height: 24))
        let id = UUID()
        func update(_ value: String?, _ color: NSColor = .labelColor) throws -> MatchBox {
            let accessory = value.map { MatchRowSurface.Accessory($0, font: .systemFont(ofSize: 11), color: color) }
            surface.set(rows: [.init(id: id, y: 0, height: 24, title: String(repeating: "Long ", count: 20),
                                     size: 13, color: "#111111", accessory: accessory)])
            return try XCTUnwrap(surface.titleBox(for: id))
        }
        let plain = try update(nil)
        let badge = try update("12")
        XCTAssertLessThan(badge.frame.width, plain.frame.width)
        XCTAssertTrue(try update("12", .systemBlue) === badge)
        XCTAssertEqual(try update(String(repeating: "W", count: 80)).frame.width, 92)
        XCTAssertEqual(try update(nil).frame.width, plain.frame.width)
    }

    func testOnlyTextChangesRequireMeasurement() throws {
        let surface = MatchRowSurface(frame: CGRect(x: 0, y: 0, width: 220, height: 96))
        let id = UUID()
        func row(_ y: CGFloat, _ title: String, _ selected: Bool) -> MatchRowSurface.Row {
            .init(id: id, y: y, height: 32, title: title, size: 13, color: "#eeeeee",
                  dim: !selected, background: selected ? .gray : nil)
        }
        surface.set(rows: [row(0, "A", false)])
        let first = try XCTUnwrap(surface.titleBox(for: id))
        surface.set(rows: [row(32, "A", true)])
        XCTAssertTrue(first === surface.titleBox(for: id))
        surface.set(rows: [row(32, "B", true)])
        let second = try XCTUnwrap(surface.titleBox(for: id))
        XCTAssertFalse(first === second)
        surface.setFrameSize(NSSize(width: 90, height: 96))
        XCTAssertFalse(second === surface.titleBox(for: id))
        surface.set(rows: [])
        XCTAssertNil(surface.titleBox(for: id))
    }
}

extension MatchAppKitTests {
    func testPathTruncationInvalidatesCachedTitle() throws {
        let surface = MatchRowSurface(frame: CGRect(x: 0, y: 0, width: 120, height: 24))
        let id = UUID()
        func update(_ middle: Bool) throws -> MatchBox {
            surface.set(rows: [.init(id: id, y: 0, height: 24, title: "long/location/filename.swift",
                                     size: 13, color: "#eeeeee", truncateMiddle: middle)])
            return try XCTUnwrap(surface.titleBox(for: id))
        }
        let original = try update(false)
        let path = try update(true)
        XCTAssertFalse(original === path)
        XCTAssertTrue(try update(true) === path)
    }

}

extension MatchAppKitTests {
    func testToolbarGroupKeepsGaps() {
        let open = NSButton(), refresh = NSButton(), search = NSSearchField()
        let group = MatchToolbarGroup([(open, 34), (refresh, 34), (search, 210)], height: 32)
        group.layoutSubtreeIfNeeded()
        XCTAssertEqual(group.intrinsicContentSize.width, 294)
        XCTAssertEqual(refresh.frame.minX - open.frame.maxX, 8)
        XCTAssertEqual(search.frame.minX - refresh.frame.maxX, 8)
        XCTAssertEqual(search.frame.maxX, group.bounds.maxX)
    }
}

extension MatchAppKitTests {
    func testFormUpdateKeepsTypingAndDropsControlsWhenNarrow() throws {
        _ = NSApplication.shared
        var saved: [String] = []
        let form = MatchForm()
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 700, height: 400), styleMask: .titled, backing: .buffered, defer: false)
        window.contentView = form
        func set(_ value: String, extra: Bool) {
            let rows = [MatchForm.Row("name", title: "Name", detail: "Shown to others.", controls: [.field(value) { saved.append($0) }])]
            form.set([.init("a", rows: (extra ? [.init("new", title: "New", controls: [.toggle(true) { _ in }])] : []) + rows)])
            form.layoutSubtreeIfNeeded()
        }
        set("old", extra: false)
        let row = try XCTUnwrap(form.row("name")), field = try XCTUnwrap(row.controls.views.first as? MatchForm.Field)
        XCTAssertEqual(row.controls.frame.maxX, row.bounds.maxX - 14)
        window.makeFirstResponder(field)
        field.currentEditor()?.string = "half typed"
        set("changed elsewhere", extra: true)
        XCTAssertTrue(form.row("name")?.controls.views.first === field)
        XCTAssertEqual(field.stringValue, "half typed")
        XCTAssertNotNil(field.currentEditor())
        window.makeFirstResponder(nil)
        XCTAssertEqual(saved, ["half typed"])
        window.setContentSize(NSSize(width: 300, height: 400))
        form.layoutSubtreeIfNeeded()
        XCTAssertEqual(row.controls.frame.minX, 14)
        XCTAssertGreaterThan(row.controls.frame.minY, 30)
    }
}

extension MatchAppKitTests {
    func testGlassSidebarTracksResize() {
        let sidebar = MatchGlassSidebar()
        for width in [220, 320] {
            sidebar.setFrameSize(NSSize(width: width, height: 550))
            sidebar.layoutSubtreeIfNeeded()
            XCTAssertEqual(sidebar.contentView.bounds.size, sidebar.bounds.size)
        }
    }
}
