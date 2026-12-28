// Pure logic of the starter (a simple list). No React, no React Native, no storage: it runs under plain Node in the tests and can move to another app unchanged.
export interface Item { id: string; text: string; done: boolean }

export const MAX_TEXT = 200;

/** Adds an item; blank text is ignored. `id` comes from the caller (the UI), so this function stays deterministic. */
export function addItem(items: readonly Item[], text: string, id: string): Item[] {
  const clean = text.trim().slice(0, MAX_TEXT);
  return clean === '' ? [...items] : [...items, { id, text: clean, done: false }];
}

export const toggleItem = (items: readonly Item[], id: string): Item[] => items.map((i) => (i.id === id ? { ...i, done: !i.done } : i));
export const removeItem = (items: readonly Item[], id: string): Item[] => items.filter((i) => i.id !== id);
export const countOpen = (items: readonly Item[]): number => items.filter((i) => !i.done).length;
