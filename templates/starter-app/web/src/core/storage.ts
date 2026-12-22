// Persistence of the list behind a tiny interface: the UI passes `localStorage`, tests pass a Map-backed fake. No DOM access here.
import type { Item } from './items.ts';

export interface KeyValueStore { getItem(key: string): string | null; setItem(key: string, value: string): void }

export const STORAGE_KEY = 'app.items.v1';

/** Parses stored text defensively: anything unexpected yields an empty list (a broken value must never break the app). */
export function parseItems(raw: string | null): Item[] {
  if (raw === null) return [];
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(data)) return [];
  return data.flatMap((v) => {
    const o = v as Partial<Item> | null;
    return o && typeof o.id === 'string' && typeof o.text === 'string' && typeof o.done === 'boolean' ? [{ id: o.id, text: o.text, done: o.done }] : [];
  });
}

export const loadItems = (store: KeyValueStore): Item[] => parseItems(store.getItem(STORAGE_KEY));

/** Saves the list; returns false when the store refuses (full, private mode) so the UI can say so. */
export function saveItems(store: KeyValueStore, items: readonly Item[]): boolean {
  try { store.setItem(STORAGE_KEY, JSON.stringify(items)); return true; } catch { return false; }
}
