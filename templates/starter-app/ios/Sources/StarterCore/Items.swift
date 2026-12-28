// The logic of the app. NO SwiftUI / UIKit import here (checked by scripts/check-starter.mjs): it runs in plain unit tests and moves unchanged to another UI.
import Foundation

/// One entry of the list.
public struct Item: Equatable, Identifiable {
    public let id: Int
    public var text: String
    public var done: Bool

    public init(id: Int, text: String, done: Bool = false) {
        self.id = id
        self.text = text
        self.done = done
    }
}

/// Longest text of one entry; longer input is cut (a limit in one place).
public let maxTextLength = 80

/// Adds an entry with the next free id; blank text changes nothing.
public func addItem(_ items: [Item], text: String) -> [Item] {
    let clean = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(maxTextLength))
    if clean.isEmpty { return items }
    let nextId = (items.map(\.id).max() ?? 0) + 1
    return items + [Item(id: nextId, text: clean)]
}

/// Flips done / not done of the entry with this id; an unknown id changes nothing.
public func toggleItem(_ items: [Item], id: Int) -> [Item] {
    items.map { $0.id == id ? Item(id: $0.id, text: $0.text, done: !$0.done) : $0 }
}

/// Removes the entry with this id.
public func removeItem(_ items: [Item], id: Int) -> [Item] {
    items.filter { $0.id != id }
}

/// How many entries are not done yet.
public func openCount(_ items: [Item]) -> Int {
    items.filter { !$0.done }.count
}
