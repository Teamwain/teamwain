// Pure mapping of the database rows (tables `lists` and `items` of templates/backend-supabase) to what the UI shows. No browser, no network, no framework.
// A row that does not look as expected is dropped, never thrown on: a broken row must not break the whole screen.
import { MAX_TEXT } from './items.ts';
import type { Item } from './items.ts';

export interface ListInfo { id: string; name: string }

/** Limits of the database (check constraints of the migration): list name 1–120, item title 1–200. */
export const MAX_LIST_NAME = 120;
export const MAX_ITEM_TITLE = MAX_TEXT;

const clean = (raw: unknown, max: number): string => (typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ').slice(0, max) : '');

/** List name as the database accepts it; '' = blank (nothing is sent). */
export const cleanListName = (raw: unknown): string => clean(raw, MAX_LIST_NAME);
/** Item title as the database accepts it; '' = blank (nothing is sent). */
export const cleanItemTitle = (raw: unknown): string => clean(raw, MAX_ITEM_TITLE);

const rowsOf = (raw: unknown): Record<string, unknown>[] => (Array.isArray(raw) ? raw.filter((r): r is Record<string, unknown> => r !== null && typeof r === 'object') : []);

export const parseLists = (raw: unknown): ListInfo[] =>
  rowsOf(raw).flatMap((r) => (typeof r.id === 'string' && r.id !== '' && typeof r.name === 'string' ? [{ id: r.id, name: r.name }] : []));

/** Item rows (`title`) -> items of the starter (`text`), so the counting of ../core/items.ts is shared. */
export const parseItemRows = (raw: unknown): Item[] =>
  rowsOf(raw).flatMap((r) => (typeof r.id === 'string' && r.id !== '' && typeof r.title === 'string' && typeof r.done === 'boolean' ? [{ id: r.id, text: r.title, done: r.done }] : []));

/** The list to show: the chosen one while it still exists, else the first, else null. */
export const pickList = (lists: readonly ListInfo[], chosen: string | null): string | null => (lists.some((l) => l.id === chosen) ? chosen : (lists[0]?.id ?? null));
