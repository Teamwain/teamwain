// Who is responsible for each app (T139, #1295): a person from the list and a deputy, requests to be let in, and what waits for an administrator because of them.
import { cleanEmail, isAud } from '../../access-jwt.mjs';
import { allApps } from '../data.mjs';
import { answerRequest, saveOwners } from '../decide.mjs';
import { part } from '../part.mjs';
import { ownersOf, shownOwners, waitingAll } from '../requests.mjs';
import { act, button, check, esc, form, link, section, waiting } from '../ui.mjs';
import { words } from '../words.mjs';

const T = words({
  title: ['Kdo za ni odpovídá', 'Who is responsible', 'Wer verantwortlich ist'], note: ['Vlastník a zástupce pouštějí do appky kolegy, kteří o to požádají. Nic jiného tím nedostanou, ani přístup do ní.', 'The owner and the deputy let in colleagues who ask. They get nothing else by it, not even access to the app.', 'Verantwortliche und Vertretung lassen Kollegen hinein, die darum bitten. Mehr bekommen sie dadurch nicht, auch keinen Zugang zur App.'],
  secret: ['Pracuje s citlivými údaji, proto o žádostech rozhoduje vždy správce.', 'It works with sensitive data, so an administrator always decides about requests.', 'Sie arbeitet mit sensiblen Daten, deshalb entscheidet über Anfragen immer ein Administrator.'],
  owner: ['Vlastník', 'Owner', 'Verantwortlich'], deputy: ['Zástupce', 'Deputy', 'Vertretung'], nobody: ['Nikdo', 'Nobody', 'Niemand'], save: ['Uložit', 'Save', 'Speichern'],
  before: ['Dosud tu bylo napsáno: {text}. Vyberte člověka ze seznamu a uložte.', 'Written here so far: {text}. Choose a person from the list and save.', 'Bisher stand hier: {text}. Wählen Sie eine Person aus der Liste und speichern Sie.'],
  offered: ['Kolegové, kteří do ní nesmějí, uvidí její název a k čemu je, a můžou o přístup požádat', 'Colleagues who may not enter see its name and what it is for, and may ask to be let in', 'Kollegen ohne Zugang sehen den Namen und den Zweck und können um Zugang bitten'],
  needs: ['Potřebuje vlastníka', 'Needs an owner', 'Braucht einen Verantwortlichen'], needsMany: ['Potřebují vlastníka: {n}', 'Apps that need an owner: {n}', 'Apps ohne Verantwortliche: {n}'], needsNote: ['Otevřete appku a vyberte, kdo za ni odpovídá. Do té doby o ní rozhoduje zástupce nebo správce.', 'Open the app and choose who is responsible. Until then the deputy or an administrator decides.', 'Öffnen Sie die App und wählen Sie, wer verantwortlich ist. Bis dahin entscheidet die Vertretung oder ein Administrator.'], more: ['a další: {n}', 'and more: {n}', 'und weitere: {n}'],
  owned: ['odpovídá {who}', 'responsible: {who}', 'verantwortlich: {who}'],
  starts: ['{name}: nová appka čeká na spuštění', '{name}: a new app waits to be started', '{name}: eine neue App wartet auf den Start'], start: ['Spustit', 'Start', 'Starten'], look: ['Podívat se', 'Have a look', 'Ansehen'],
  wants: ['{who} chce do appky {name}', '{who} wants to enter {name}', '{who} möchte in die App {name}'], decides: ['Rozhodnout může i vlastník appky.', 'The owner of the app may decide too.', 'Auch die verantwortliche Person kann entscheiden.'], own: ['O vlastní žádosti rozhodne někdo jiný.', 'Somebody else decides about your own request.', 'Über die eigene Anfrage entscheidet jemand anderes.'],
  stale: ['Nic se neuložilo, mezitím to změnil někdo jiný. Takhle je to teď.', 'Nothing was saved, somebody else changed it in the meantime. This is how it is now.', 'Nichts wurde gespeichert, jemand anderes hat es inzwischen geändert. So ist es jetzt.'],
  letIn: ['Pustit', 'Let in', 'Hineinlassen'], refuse: ['Nepustit', 'Refuse', 'Ablehnen'], late: ['O téhle žádosti už někdo rozhodl, nebo o ní rozhodnout nemůžete.', 'Somebody has already decided about this request, or you may not decide about it.', 'Über diese Anfrage wurde schon entschieden, oder Sie dürfen darüber nicht entscheiden.'],
});
const SHOWN = 12;

async function waits({ db, me, lang }) {
  const t = T(lang), owners = await ownersOf(db), apps = await allApps(db);
  if (!owners) return [];
  const asked = (await waitingAll(db)).map((r) => waiting(t('wants', { who: r.email, name: r.name }), r.email === me ? t('own') : r.sensitive ? t('secret') : r.open ? t('decides') : '', r.email === me ? '' : act('let-in', { id: r.id }, t('letIn'), { main: true }) + act('refuse', { id: r.id }, t('refuse'))));
  const fresh = apps.filter((a) => a.state === 'waiting').map((a) => waiting(t('starts', { name: a.name }), a.about, act('state', { aud: a.aud, state: 'running' }, t('start')) + link(`/app?id=${a.aud}`, t('look'))));
  const alone = apps.filter((a) => !owners.get(a.aud)?.owner), rest = alone.length - SHOWN;
  return [...asked, ...fresh, ...(alone.length ? [waiting(t('needsMany', { n: alone.length }), `${t('needsNote')}${rest > 0 ? ` (${t('more', { n: rest })})` : ''}`, alone.slice(0, SHOWN).map((a) => link(`/app?id=${a.aud}`, a.name)).join(''))] : [])];
}

async function onApp({ db, lang }, app) {
  const t = T(lang), owners = await ownersOf(db);
  if (!owners) return '';
  const now = owners.get(app.aud) ?? { owner: null, deputy: null, offered: false }, people = (await db.prepare('SELECT email FROM people ORDER BY email').all()).results.map((p) => p.email);
  const before = owners.has(app.aud) ? '' : app.owner, guess = now.owner ?? people.find((p) => p === cleanEmail(before) && p !== now.deputy); // the old text is only offered until an administrator answers, also when the card with it is made later (`office app`)
  const pick = (name, chosen) => `<label>${esc(t(name))}<select name="${name}"><option value="">${esc(t('nobody'))}</option>${people.map((p) => `<option value="${esc(p)}"${p === chosen ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select></label>`;
  return section(t('title'), `${now.owner ? '' : `<p><strong>${esc(t('needs'))}</strong></p>`}${before ? `<p>${esc(t('before', { text: before }))}</p>` : ''}${form('owners', { aud: app.aud, was: shownOwners(owners.get(app.aud)) }, pick('owner', guess) + pick('deputy', now.deputy) + check(t('offered'), 'offered', now.offered) + button(t('save')))}`, t('note'));
}

/** '' = nobody, an e-mail, or undefined = nothing that can be saved. */
const person = (f, name) => { const v = f.get(name); return v === '' ? null : cleanEmail(v) ?? undefined; };
const answer = (yes) => ({ run: async ({ db, me, lang }, f) => (!/^\d{1,12}$/.test(f.get('id')) ? 'invalid' : await answerRequest(db, me, Number(f.get('id')), yes) ? null : T(lang)('late')) });

export const owners = part({
  id: 'owners', waiting: waits, onApp,
  notes: async ({ db, lang }, apps) => { const t = T(lang), known = await ownersOf(db); return new Map(known ? apps.map((a) => [a.aud, known.get(a.aud)?.owner ? t('owned', { who: known.get(a.aud).owner }) : t('needs')]) : []); },
  actions: {
    'let-in': answer(true), refuse: answer(false),
    owners: { run: async ({ db, me, lang }, f) => {
      const aud = f.get('aud'), [owner, deputy] = [person(f, 'owner'), person(f, 'deputy')];
      if (!isAud(aud) || owner === undefined || deputy === undefined) return 'invalid';
      try { return await saveOwners(db, me, aud, { owner, deputy, offered: f.get('offered') === 'yes', was: String(f.get('was')) }) ? null : { stale: T(lang)('stale') }; } catch (e) { if (/FOREIGN KEY|CHECK constraint/.test(String(e?.message))) return 'invalid'; throw e; } // not in the list, or the same person twice
    } },
  },
});
