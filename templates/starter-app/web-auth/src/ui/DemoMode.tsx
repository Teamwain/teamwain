// Demo mode: shown while the backend is not connected (no values in `.env`, or wrong ones). A human guide + the local list of the starter, so the app is never an empty page.
// Nothing here talks to a database.
import { useState } from 'preact/hooks';
import { addItem, countOpen, removeItem, toggleItem } from '../core/items.ts';
import type { Item } from '../core/items.ts';
import { keyOf, loadItems, saveItems } from '../core/storage.ts';
import type { ConfigProblem } from '../core/auth.ts';
import { demoInvite, demoWithdraw, parseDemoInvites } from '../core/members.ts';
import { SharePanel } from './SharePanel.tsx';

type T = Record<string, string | ((n: number) => string)>;
const REASON_KEY: Record<ConfigProblem, string> = { missing: 'demoMissing', 'bad-url': 'demoBadUrl', 'bad-key': 'demoBadKey', 'secret-key': 'demoSecretKey' };

/** Set by pr-preview.yml: the preview of a change is built without the live database on purpose, so "connect it" would be a wrong advice. */
const PREVIEW = import.meta.env.VITE_TEAMWAIN_PREVIEW === 'true';
const INVITES_KEY = keyOf('demo-invites', location.pathname);

export function DemoMode({ t, reason }: { t: T; reason: ConfigProblem }) {
  const preview = PREVIEW && reason === 'missing';
  const [items, setItems] = useState<Item[]>(() => loadItems(localStorage, location.pathname));
  const [text, setText] = useState('');
  const [saved, setSaved] = useState(true);
  const [invited, setInvited] = useState<string[]>(() => { try { return parseDemoInvites(localStorage.getItem(INVITES_KEY)); } catch { return []; } });
  const keepInvites = (next: string[]) => { setInvited(next); try { localStorage.setItem(INVITES_KEY, JSON.stringify(next)); } catch { /* storage unavailable: the invitations last for this visit only */ } };
  const update = (next: Item[]) => { setItems(next); setSaved(saveItems(localStorage, next, location.pathname)); };
  return (
    <>
      <div class="demo-box" role="status">
        <p><strong>{t.demoTitle as string}</strong></p>
        <p>{(preview ? t.demoPreview : t.demoHint) as string}</p>
        {!preview && <p>{t[REASON_KEY[reason]] as string}</p>}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); update(addItem(items, text, crypto.randomUUID())); setText(''); }}>
        <input value={text} placeholder={t.placeholder as string} onInput={(e) => setText(e.currentTarget.value)} />
        <button type="submit">{t.add as string}</button>
      </form>
      {!saved && <p role="alert">{t.saveFailed as string}</p>}
      {items.length === 0 ? <p>{t.empty as string}</p> : (
        <ul>
          {items.map((i) => (
            <li key={i.id}>
              <label><input type="checkbox" checked={i.done} onChange={() => update(toggleItem(items, i.id))} /> <span class={i.done ? 'done' : ''}>{i.text}</span></label>
              <button type="button" onClick={() => update(removeItem(items, i.id))}>{t.remove as string}</button>
            </li>
          ))}
        </ul>
      )}
      <p><small>{(t.open as (n: number) => string)(countOpen(items))}</small></p>
      <SharePanel
        t={t} members={[]} invited={invited} owner meId={null} ownEmail="" hint={t.demoShareHint as string}
        onInvite={async (email) => { const r = demoInvite(email, '', invited); keepInvites(r.invited); return r.check.ok && r.invited.length > invited.length; }}
        onRemoveMember={() => undefined}
        onWithdraw={(email) => keepInvites(demoWithdraw(invited, email))}
      />
    </>
  );
}
