package app.starter.core

// The logic of the app. NO Android and NO Compose import here (checked by scripts/check-starter.mjs): it runs in plain JVM unit tests, and it moves unchanged to another UI.

/** One entry of the list. */
data class Item(val id: Int, val text: String, val done: Boolean = false)

/** Longest text of one entry; longer input is cut (a limit in one place). */
const val MAX_TEXT_LENGTH = 80

/** Adds an entry with the next free id; blank text changes nothing. */
fun addItem(items: List<Item>, text: String): List<Item> {
    val clean = text.trim().take(MAX_TEXT_LENGTH)
    if (clean.isEmpty()) return items
    val nextId = (items.maxOfOrNull { it.id } ?: 0) + 1
    return items + Item(nextId, clean)
}

/** Flips done / not done of the entry with this id; an unknown id changes nothing. */
fun toggleItem(items: List<Item>, id: Int): List<Item> =
    items.map { if (it.id == id) it.copy(done = !it.done) else it }

/** Removes the entry with this id. */
fun removeItem(items: List<Item>, id: Int): List<Item> = items.filterNot { it.id == id }

/** How many entries are not done yet. */
fun openCount(items: List<Item>): Int = items.count { !it.done }
