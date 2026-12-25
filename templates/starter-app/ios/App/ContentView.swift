import SwiftUI
import StarterCore

// What you see. Texts come from Localizable.xcstrings (en + cs + de); the logic is in the StarterCore package.
struct ContentView: View {
    @State private var items: [Item] = []
    @State private var draft = ""

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack {
                        TextField("new_item", text: $draft)
                        Button("add") {
                            items = addItem(items, text: draft)
                            draft = ""
                        }
                    }
                }
                Section {
                    ForEach(items) { item in
                        Button(item.text) { items = toggleItem(items, id: item.id) }
                            .strikethrough(item.done)
                            .swipeActions { Button("remove", role: .destructive) { items = removeItem(items, id: item.id) } }
                    }
                }
            }
            .navigationTitle("__APP_NAME__")
            .safeAreaInset(edge: .bottom) { Text("open_count \(openCount(items))").padding() }
        }
    }
}
