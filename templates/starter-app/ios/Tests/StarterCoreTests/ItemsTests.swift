import XCTest
@testable import StarterCore

final class ItemsTests: XCTestCase {
    func testAddTrimsAndNumbers() {
        let list = addItem(addItem([], text: "  milk "), text: "bread")
        XCTAssertEqual(list.map(\.text), ["milk", "bread"])
        XCTAssertEqual(list.map(\.id), [1, 2])
    }

    func testBlankTextChangesNothing() {
        XCTAssertEqual(addItem([], text: "   "), [])
    }

    func testLongTextIsCut() {
        let list = addItem([], text: String(repeating: "x", count: maxTextLength + 20))
        XCTAssertEqual(list[0].text.count, maxTextLength)
    }

    func testToggleAndOpenCount() {
        let list = toggleItem(addItem(addItem([], text: "a"), text: "b"), id: 1)
        XCTAssertEqual(openCount(list), 1)
        XCTAssertEqual(toggleItem(list, id: 99), list)
    }

    func testRemove() {
        let list = removeItem(addItem(addItem([], text: "a"), text: "b"), id: 1)
        XCTAssertEqual(list.map(\.text), ["b"])
    }
}
