// Persistence of the list behind a tiny interface: the UI passes `localStorage`, tests pass a Map-backed fake. No DOM access here.
import type { Item } from './items.ts';

export interface KeyValueStore { getItem(key: string): string | null; setItem(key: string, value: string): void }

/** The name of the repository. At the address `<owner>.github.io` all apps of one owner share one storage of the browser, so without it two apps would overwrite each other's list. */
export const APP = '__APP_REPO__';
/** The key under which this app stores `name`. A preview of a change (`…/preview/pr-7/`) has its own, so it never touches the data of the app. It keeps apps apart, it hides nothing (README). */
export const keyOf = (name: string, path = ''): string => [APP, /\/preview\/(pr-\d+)(?:\/|$)/.exec(path)?.[1], name].filter(Boolean).join(':');
/**
 * Keys this app used before. Its list is copied from the first one that has it, the old one stays. Empty in a new app: `app.items.v1` of an older starter may belong to another app of the same owner.
 * An older app that takes over this file writes `['app.items.v1']` here, otherwise people lose their list.
 */
export const OLD_KEYS: readonly string[] = [];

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

export function loadItems(store: KeyValueStore, path = '', oldKeys = OLD_KEYS): Item[] {
  const own = store.getItem(keyOf('items', path));
  return parseItems(own ?? oldKeys.map((k) => store.getItem(k)).find((raw) => raw !== null) ?? null);
}

/** Saves the list; returns false when the store refuses (full, private mode) so the UI can say so. */
export function saveItems(store: KeyValueStore, items: readonly Item[], path = ''): boolean {
  try { store.setItem(keyOf('items', path), JSON.stringify(items)); return true; } catch { return false; }
}
