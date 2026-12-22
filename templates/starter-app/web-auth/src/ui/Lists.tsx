// The signed-in screen: the person's lists and the items of the chosen list, read and written through the Supabase client.
// Who may see what is decided by the database (row level security, backend/supabase/migrations), not by this code; this code only asks.
import type { SupabaseClient } from '@supabase/supabase-js';
import { useCallback, useEffect, useState } from 'preact/hooks';
import { countOpen } from '../core/items.ts';
import type { Item } from '../core/items.ts';
import { cleanItemTitle, cleanListName, parseItemRows, parseLists, pickList } from '../core/lists.ts';
import type { ListInfo } from '../core/lists.ts';
import { Sharing } from './Sharing.tsx';

type T = Record<string, string | ((n: number) => string)>;

export function Lists({ t, client, me }: { t: T; client: SupabaseClient; me: { id: string; email: string } }) {
  const [lists, setLists] = useState<ListInfo[] | null>(null);
  const [listId, setListId] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [failed, setFailed] = useState<'load' | 'action' | null>(null);
  const [newList, setNewList] = useState('');
  const [text, setText] = useState('');

  const loadLists = useCallback(async (prefer: string | null) => {
    const { data, error } = await client.from('lists').select('id,name').order('created_at');
    if (error) { setFailed('load'); return; }
    const next = parseLists(data);
    setLists(next); setListId(pickList(next, prefer)); setFailed(null);
  }, [client]);

  const loadItems = useCallback(async (id: string) => {
    const { data, error } = await client.from('items').select('id,title,done').eq('list_id', id).order('created_at');
    if (error) { setFailed('load'); return; }
    setItems(parseItemRows(data)); setFailed(null);
  }, [client]);

  // First the invitations of this e-mail are accepted (the lists shared with the person join them), then the lists are read. A failed accept never blocks the screen.
  useEffect(() => { void Promise.resolve(client.rpc('accept_list_invites')).catch(() => undefined).then(() => loadLists(null)); }, [client, loadLists]);
  useEffect(() => { if (listId) void loadItems(listId); else setItems([]); }, [listId, loadItems]);

  // Runs one write, then reloads from the database (the screen always shows what is really stored). A failure changes nothing on the screen.
  const act = async (run: () => PromiseLike<{ error: unknown }>, after: () => Promise<void>) => {
    try { const { error } = await run(); if (error) { setFailed('action'); return; } await after(); setFailed(null); } catch { setFailed('action'); }
  };

  const createList = (e: Event) => {
    e.preventDefault();
    const name = cleanListName(newList);
    if (name === '') return;
    void act(() => client.from('lists').insert({ name }), async () => { setNewList(''); await loadLists(null); });
  };
  const addItem = (e: Event) => {
    e.preventDefault();
    const title = cleanItemTitle(text);
    if (title === '' || !listId) return;
    void act(() => client.from('items').insert({ list_id: listId, title }), async () => { setText(''); await loadItems(listId); });
  };
  const toggle = (i: Item) => { if (listId) void act(() => client.from('items').update({ done: !i.done }).eq('id', i.id), () => loadItems(listId)); };
  const remove = (i: Item) => { if (listId) void act(() => client.from('items').delete().eq('id', i.id), () => loadItems(listId)); };

  if (lists === null) return failed ? <p role="alert">{t.loadFailed as string} <button type="button" onClick={() => void loadLists(null)}>{t.retry as string}</button></p> : <p>{t.loading as string}</p>;

  return (
    <section>
      <h2>{t.listsTitle as string}</h2>
      {failed && <p role="alert">{(failed === 'load' ? t.loadFailed : t.actionFailed) as string}</p>}
      {lists.length === 0 ? <p>{t.noLists as string}</p> : (
        <label>{t.chooseList as string}{' '}
          <select value={listId ?? ''} onChange={(e) => setListId(e.currentTarget.value)}>{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        </label>
      )}
      <form onSubmit={createList}>
        <input value={newList} placeholder={t.newList as string} aria-label={t.newList as string} onInput={(e) => setNewList(e.currentTarget.value)} />
        <button type="submit">{t.createList as string}</button>
      </form>
      {listId && (
        <>
          <form onSubmit={addItem}>
            <input value={text} placeholder={t.placeholder as string} onInput={(e) => setText(e.currentTarget.value)} />
            <button type="submit">{t.add as string}</button>
          </form>
          {items.length === 0 ? <p>{t.empty as string}</p> : (
            <ul>
              {items.map((i) => (
                <li key={i.id}>
                  <label><input type="checkbox" checked={i.done} onChange={() => toggle(i)} /> <span class={i.done ? 'done' : ''}>{i.text}</span></label>
                  <button type="button" onClick={() => remove(i)}>{t.remove as string}</button>
                </li>
              ))}
            </ul>
          )}
          <p><small>{(t.open as (n: number) => string)(countOpen(items))}</small></p>
          <Sharing t={t} client={client} listId={listId} meId={me.id} ownEmail={me.email} />
        </>
      )}
    </section>
  );
}
