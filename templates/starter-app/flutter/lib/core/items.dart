// Pure logic of the starter (a simple list). No Flutter, no storage, no dart:ui: it runs under plain `dart` and can move to another app unchanged.

/// One entry of the list. Immutable: every change returns a new list.
class Item {
  const Item({required this.id, required this.text, this.done = false});

  final String id;
  final String text;
  final bool done;

  Item copyWith({bool? done}) => Item(id: id, text: text, done: done ?? this.done);
}

/// Longest text of an item (longer text is cut).
const int maxText = 200;

/// Adds an item; blank text is ignored. `id` comes from the caller (the UI), so this function stays deterministic.
List<Item> addItem(List<Item> items, String text, String id) {
  var clean = text.trim();
  if (clean.length > maxText) clean = clean.substring(0, maxText);
  return clean.isEmpty ? List.of(items) : [...items, Item(id: id, text: clean)];
}

List<Item> toggleItem(List<Item> items, String id) => [for (final i in items) i.id == id ? i.copyWith(done: !i.done) : i];

List<Item> removeItem(List<Item> items, String id) => [for (final i in items) if (i.id != id) i];

int countOpen(List<Item> items) => items.where((i) => !i.done).length;
