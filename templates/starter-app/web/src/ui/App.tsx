// The only place that touches the browser: state, localStorage and the form. The logic lives in ../core.
import { useState } from 'preact/hooks';
import { addItem, countOpen, removeItem, toggleItem } from '../core/items.ts';
import type { Item } from '../core/items.ts';
import { isPaidReturn } from '../core/payments.ts';
import { loadItems, saveItems } from '../core/storage.ts';
import { PayButton } from './PayButton.tsx';
import { TEXTS, pickLang } from './texts.ts';

const t = TEXTS[pickLang(navigator.languages ?? [navigator.language])];

export function App() {
  const [items, setItems] = useState<Item[]>(() => loadItems(localStorage, location.pathname));
  const [text, setText] = useState('');
  const [saved, setSaved] = useState(true);
  const [thanks, setThanks] = useState(() => isPaidReturn(location.search)); // Stripe sent the person back with ?paid=1
  const update = (next: Item[]) => { setItems(next); setSaved(saveItems(localStorage, next, location.pathname)); };

  return (
    <main>
      <h1>{t.title}</h1>
      {thanks && <div class="thanks-box" role="status"><p><strong>{t.thanks}</strong></p><p>{t.thanksHint}</p><button type="button" onClick={() => setThanks(false)}>{t.dismiss}</button></div>}
      <form onSubmit={(e) => { e.preventDefault(); update(addItem(items, text, crypto.randomUUID())); setText(''); }}>
        <input value={text} placeholder={t.placeholder} onInput={(e) => setText(e.currentTarget.value)} />
        <button type="submit">{t.add}</button>
      </form>
      {!saved && <p role="alert">{t.saveFailed}</p>}
      {items.length === 0 ? <p>{t.empty}</p> : (
        <ul>
          {items.map((i) => (
            <li key={i.id}>
              <label><input type="checkbox" checked={i.done} onChange={() => update(toggleItem(items, i.id))} /> <span class={i.done ? 'done' : ''}>{i.text}</span></label>
              <button type="button" onClick={() => update(removeItem(items, i.id))}>{t.remove}</button>
            </li>
          ))}
        </ul>
      )}
      <p><small>{t.open(countOpen(items))}</small></p>
      <PayButton label={t.pay} />
    </main>
  );
}
