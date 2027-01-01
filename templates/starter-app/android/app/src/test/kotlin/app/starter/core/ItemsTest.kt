package app.starter.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

class ItemsTest {
    @Test
    fun addTrimsAndNumbers() {
        val one = addItem(emptyList(), "  milk ")
        val two = addItem(one, "bread")
        assertEquals(listOf(Item(1, "milk"), Item(2, "bread")), two)
    }

    @Test
    fun blankTextChangesNothing() {
        val items = listOf(Item(1, "milk"))
        assertSame(items, addItem(items, "   "))
    }

    @Test
    fun longTextIsCut() {
        val items = addItem(emptyList(), "x".repeat(MAX_TEXT_LENGTH + 20))
        assertEquals(MAX_TEXT_LENGTH, items.single().text.length)
    }

    @Test
    fun toggleAndCount() {
        val items = addItem(addItem(emptyList(), "a"), "b")
        val toggled = toggleItem(items, 1)
        assertEquals(true, toggled.first { it.id == 1 }.done)
        assertEquals(1, openCount(toggled))
        assertEquals(items, toggleItem(toggled, 1))
        assertEquals(items, toggleItem(items, 99))
    }

    @Test
    fun removeDropsOnlyThatItem() {
        val items = addItem(addItem(emptyList(), "a"), "b")
        assertEquals(listOf(Item(2, "b")), removeItem(items, 1))
    }
}
