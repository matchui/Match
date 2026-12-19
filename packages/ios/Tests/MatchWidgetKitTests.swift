import XCTest
import MatchWidgetKit

final class MatchWidgetKitTests: XCTestCase {
    func testDecodesMatchWidgetWireDocument() throws {
        let json = """
        {
          "v": 1,
          "fit": true,
          "bg": "#14161F,#1F2333",
          "scheme": "dark",
          "widget": {
            "url": "fang://today",
            "refreshMinutes": 30,
            "accent": "#F59E0B",
            "pad": 14,
            "family": "medium"
          },
          "body": [
            {
              "t": "stack",
              "gap": 6,
              "lu": "fang://episode/42",
              "c": [
                { "t": "text", "v": "Morning Thai", "s": "title", "ml": 2 },
                { "t": "chart", "k": "bar", "v": 0.65, "color": "#F59E0B" },
                { "t": "button", "s": "chip", "href": "fang://play/42", "label": { "t": "text", "v": "Listen" } }
              ]
            }
          ]
        }
        """

        let doc = try MatchWidgetDocument.decode(from: json)
        XCTAssertEqual(doc.v, 1)
        XCTAssertEqual(doc.bg, "#14161F,#1F2333")
        XCTAssertEqual(doc.scheme, "dark")
        XCTAssertEqual(doc.widget?.url, "fang://today")
        XCTAssertEqual(doc.widget?.refreshMinutes, 30)
        XCTAssertEqual(doc.widget?.accent, "#F59E0B")
        XCTAssertEqual(doc.widget?.pad, 14)
        XCTAssertEqual(doc.widget?.family, "medium")
        XCTAssertEqual(doc.body.count, 1)
        XCTAssertEqual(doc.body[0].linkUrl, "fang://episode/42")

        if case .stack(let st) = doc.body[0].kind {
            XCTAssertEqual(st.children?.count, 3)
            if case .button(let btn) = st.children?[2].kind {
                XCTAssertEqual(btn.href, "fang://play/42")
                XCTAssertEqual(btn.label?.renderedString, "Listen")
            } else {
                XCTFail("Expected button node")
            }
        } else {
            XCTFail("Expected stack node")
        }
    }

    func testWidgetFamilyDefaultsAndColorParsing() {
        XCTAssertEqual(MatchWidgetFamily.small.defaultSize.w, 170)
        XCTAssertEqual(MatchWidgetFamily.medium.defaultSize.w, 364)
        XCTAssertTrue(MatchWidgetFamily.accessoryCircular.isAccessory)
        XCTAssertFalse(MatchWidgetFamily.large.isAccessory)
        XCTAssertEqual(MatchWidgetColor.parseGradient("#111111,#222222").count, 2)
        XCTAssertNotNil(MatchWidgetColor.parse("#F59E0B", isDark: true))
    }
}
