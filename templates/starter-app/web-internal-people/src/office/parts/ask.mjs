// "The AI of employees may ask this app" (T210, #1421): the state on the page of an app, switching off, and what a colleague reads on the desk. A row in `asking` = on; the gate asks for it at every question (`mayAsk` in people.mjs), so off holds at the next one.
// Switching on is only in `teamwain office ask`: it needs the key of an administrator to Cloudflare, which the office does not have.
import { isAud } from '../../access-jwt.mjs';
import { allApps, appsOf } from '../data.mjs';
import { part } from '../part.mjs';
import { isRepo } from '../repair.mjs';
import { ADMIN, SECRET, secretApps } from '../shared.mjs';
import { act, esc, head, link, row, rows, safeUrl, section, when } from '../ui.mjs';
import { words } from '../words.mjs';

const T = words({
  title: ['Smí se na ni ptát AI zaměstnanců', 'May the AI of employees ask it', 'Darf die KI der Mitarbeiter sie fragen'],
  sees: ['Odpověď uvidí i firma, jejíž AI člověk používá.', 'The company whose AI the person uses sees the answer too.', 'Die Antwort sieht auch die Firma, deren KI die Person nutzt.'],
  on: ['Zapnuto', 'On', 'Eingeschaltet'], onNote: ['Ptát se smí jen ten, kdo do appky smí, a dostane jen to, co smí vidět on. Vypnutí tady zastaví otázky hned. Přihlášení AI v Cloudflare pak ještě vypne správce příkazem, ukážeme ho tady.', 'Only who may enter the app may ask, and they get only what they may see. Switching off here stops the questions at once. Then an administrator still has to end the sign-in for AI tools in Cloudflare with a command, it will be shown here.', 'Fragen darf nur, wer in die App darf, und bekommt nur, was er sehen darf. Das Ausschalten hier stoppt die Fragen sofort. Danach muss ein Administrator noch die Anmeldung für KI-Werkzeuge in Cloudflare mit einem Befehl beenden, er wird hier angezeigt.'], stop: ['Vypnout', 'Switch off', 'Ausschalten'],
  off: ['Vypnuto', 'Off', 'Ausgeschaltet'], offNote: ['Zapne to správce příkazem níže, má k tomu klíč do Cloudflare. Napřed ukáže, co se změní.', 'An administrator switches it on with the command below, with their key to Cloudflare. First it shows what would change.', 'Ein Administrator schaltet es mit dem Befehl unten ein, mit seinem Schlüssel zu Cloudflare. Zuerst zeigt er, was sich ändert.'],
  secret: ['Appka pracuje s citlivými údaji, zapnout to u ní nejde.', 'The app works with sensitive data, it cannot be switched on here.', 'Die App arbeitet mit sensiblen Daten, hier lässt es sich nicht einschalten.'],
  left: ['Přihlášení AI v Cloudflare může být ještě zapnuté', 'The sign-in for AI tools in Cloudflare may still be on', 'Die Anmeldung für KI-Werkzeuge in Cloudflare ist vielleicht noch eingeschaltet'], leftNote: ['Otázky už appka odmítá, ale AI by se pod přihlášením člověka mohla dostat k jejím ostatním stránkám. Správce to dokončí tímhle příkazem.', 'The app refuses questions already, but under the sign-in of a person an AI could get to its other pages. An administrator finishes it with this command.', 'Fragen lehnt die App schon ab, aber mit der Anmeldung einer Person könnte eine KI ihre anderen Seiten erreichen. Ein Administrator beendet es mit diesem Befehl.'],
  questions: ['Na co se jde ptát', 'What can be asked', 'Was gefragt werden kann'], questionsNote: ['Seznam otázek odsud zatím nevidíme. Je v projektu appky, v souboru src/app.mjs pod slovem questions.', 'We cannot see the list of questions from here yet. It is in the project of the app, in the file src/app.mjs under the word questions.', 'Die Liste der Fragen sehen wir von hier noch nicht. Sie steht im Projekt der App, in der Datei src/app.mjs unter dem Wort questions.'], show: ['Otevřít soubor', 'Open the file', 'Datei öffnen'],
  address: ['Adresa pro AI', 'Address for the AI', 'Adresse für die KI'], part: ['cast-adresy', 'part-of-the-address', 'teil-der-adresse'],
  ended: ['AI zaměstnanců se appky už neptá', 'The AI of employees no longer asks the app', 'Die KI der Mitarbeiter fragt die App nicht mehr'], endedNote: ['Vypnuli jsme to, protože appka teď pracuje s citlivými údaji. Přihlášení AI v Cloudflare ale může být ještě zapnuté, stav a příkaz jsou na stránce appky. Dokončí to teamwain office ask --app … off. Co AI dostala dřív, zůstává v jejích chatech.', 'We switched it off because the app works with sensitive data now. But the sign-in for AI tools in Cloudflare may still be on, the state and the command are on the page of the app. This finishes it: teamwain office ask --app … off. What an AI got before stays in its chats.', 'Wir haben es ausgeschaltet, weil die App jetzt mit sensiblen Daten arbeitet. Die Anmeldung für KI-Werkzeuge in Cloudflare ist aber vielleicht noch eingeschaltet, Stand und Befehl stehen auf der Seite der App. So wird es beendet: teamwain office ask --app … off. Was eine KI vorher bekommen hat, bleibt in ihren Chats.'],
  yourAi: ['Zeptat se své AI', 'Ask your AI', 'Die eigene KI fragen'], deskNote: ['AI se ptá pod vaším přihlášením a dostane jen to, co smíte vidět vy.', 'The AI asks under your sign-in and gets only what you may see.', 'Die KI fragt mit Ihrer Anmeldung und bekommt nur, was Sie sehen dürfen.'], deskSees: ['Odpověď uvidí i firma, jejíž AI používáte.', 'The company whose AI you use sees the answer too.', 'Die Antwort sieht auch die Firma, deren KI Sie nutzen.'],
  how: ['Jak ji přidat', 'How to add it', 'So fügen Sie sie hinzu'], step1: ['Zkopírujte tuhle adresu:', 'Copy this address:', 'Kopieren Sie diese Adresse:'], step2: ['V nastavení své AI přidejte vlastní konektor a adresu do něj vložte.', 'In the settings of your AI add a custom connector and paste the address into it.', 'Fügen Sie in den Einstellungen Ihrer KI einen eigenen Konnektor hinzu und setzen Sie die Adresse ein.'], step3: ['Přihlaste se stejně jako do appky a zeptejte se.', 'Sign in the same way as to the app and ask.', 'Melden Sie sich wie bei der App an und stellen Sie Ihre Frage.'],
  which: ['S kterou AI to jde', 'Which AI it works with', 'Mit welcher KI es geht'], tried: ['vyzkoušeno {at}', 'tried {at}', 'ausprobiert {at}'], notTried: ['připravujeme', 'in preparation', 'in Vorbereitung'], none: ['Postup pro jednotlivé AI připravujeme.', 'We are preparing the steps for each AI.', 'Die Schritte für die einzelnen KIs bereiten wir vor.'], back: ['Zpět', 'Back', 'Zurück'],
});

/** Where the lock of an app answers an AI. The same as ASK in web-internal/src/ask.mjs, a test compares them. */
export const ASK_PATH = '/__teamwain/ask';
/** `tried` = when somebody really asked an app from this AI; empty = nobody has, and the desk says so instead of giving steps. Fill it in only after a live try. */
export const AIS = Object.freeze([{ name: 'Claude', tried: '' }, { name: 'ChatGPT', tried: '' }, { name: 'Gemini', tried: '' }, { name: 'Microsoft Copilot', tried: '' }]);
const addressOf = (app) => { const url = safeUrl(app.url); return url && new URL(ASK_PATH, url).href; };

/** An older database has no switch: `older` instead of an error. */
const orOlder = (work, older) => work.catch((e) => { if (/no such table: (?:main\.)?ask(?:ing|_sign_in)\b/.test(String(e?.message))) return older; throw e; });
const numbers = (db, table) => orOlder(db.prepare(`SELECT aud FROM ${table}`).all().then((r) => new Set(r.results.map((x) => x.aud))), null);
/** Without those that have got sensitive data a moment ago: `mayAsk` refuses them already. */
async function listOf(db) { const list = await numbers(db, 'asking'), secret = list?.size ? await secretApps(db) : null; return secret ? new Set([...list].filter((aud) => !secret.has(aud))) : list; }
/** The apps an AI may ask, by their numbers. */
export const askedOf = async (db) => await listOf(db) ?? new Set();

/** Apps nobody may ask from an AI any more, but AI tools may still be allowed to sign in there in Cloudflare: only the command with the key of an administrator can look and switch it off. */
export const leftOf = async (db) => { const on = await askedOf(db); return new Set([...await numbers(db, 'ask_sign_in') ?? []].filter((aud) => !on.has(aud))); };

/** Apps that have got sensitive data since: asking ends and the administrators hear about it, all in one transaction. */
export async function endSecret(db) {
  const those = `aud IN (SELECT aud FROM asking) AND aud IN (${SECRET}SELECT aud FROM secret)`, at = new Date().toISOString();
  if (!await orOlder(db.prepare(`SELECT 1 AS yes FROM apps WHERE ${those} LIMIT 1`).first(), null)) return;
  await db.batch([
    db.prepare(`INSERT INTO notices (at, aud, kind) SELECT ?, aud, 'ask-secret' FROM apps WHERE ${those}`).bind(at),
    db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, 'office', 'ask-secret', name FROM apps WHERE ${those}`).bind(at),
    db.prepare(`DELETE FROM asking WHERE ${those}`),
  ]);
}

const stop = (db, me, aud) => db.batch([
  db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, ?, 'ask-off', name FROM apps WHERE aud = ? AND aud IN (SELECT aud FROM asking) AND ${ADMIN}`).bind(new Date().toISOString(), me, aud, me),
  db.prepare(`DELETE FROM asking WHERE aud = ? AND ${ADMIN}`).bind(aud, me),
]);

/** The part of the address `teamwain office ask` wants. An app at an address of the company does not say it. */
const partOf = (app) => { const host = URL.parse(app.url)?.hostname ?? ''; return host.endsWith('.workers.dev') ? host.split('.')[0] : null; };
async function onApp({ db, lang }, app) {
  const t = T(lang), list = await listOf(db);
  if (!list) return '';
  const on = list.has(app.aud), secret = (await secretApps(db)).has(app.aud), left = (await leftOf(db)).has(app.aud), address = addressOf(app);
  const state = on ? row(t('on'), t('onNote'), act('ask-stop', { aud: app.aud }, t('stop'))) : row(t('off'), secret ? t('secret') : left ? '' : t('offNote'));
  const file = isRepo(app.repo) ? link(`https://github.com/${app.repo}/blob/HEAD/src/app.mjs`, t('show')) : '';
  return section(t('title'), rows([state, ...(on && address ? [row(t('address'), address)] : []), ...(on || !secret ? [row(t('questions'), t('questionsNote'), file)] : []), ...(left ? [row(t('left'), t('leftNote'))] : [])])
    + (on || (secret && !left) ? '' : `<pre class="all">${esc(`teamwain office ask --app ${partOf(app) ?? `<${t('part')}>`} ${left ? 'off' : 'on'}`)}</pre>`), t('sees'));
}

/** Under the tile of an app on the desk. */
export const askLink = (lang, a) => `<a class="btn quiet" href="/ask?app=${a.aud}" aria-label="${esc(`${T(lang)('yourAi')}: ${a.name}`)}">${esc(T(lang)('yourAi'))}</a>`;
/** @returns {Promise<{ title: string, body: string }|null>} null = this person may not enter such an app, or an AI may not ask it: the desk answers both in the same way */
export async function askPage({ db, email, lang, url }, ais = AIS) {
  const aud = url.searchParams.get('app'), app = isAud(aud) && (await askedOf(db)).has(aud) ? (await appsOf(db, email)).find((a) => a.aud === aud) : null;
  if (!app) return null;
  const t = T(lang), address = addressOf(app), known = ais.some((a) => a.tried) && address;
  const steps = known ? section(t('how'), `<ol><li>${esc(t('step1'))}<pre class="all">${esc(address)}</pre></li><li>${esc(t('step2'))}</li><li>${esc(t('step3'))}</li></ol>`) : `<p>${esc(t('none'))}</p>`;
  return { title: `${t('yourAi')}: ${app.name}`, body: head(`${t('yourAi')}: ${app.name}`, `${t('deskNote')} ${t('deskSees')}`) + steps + section(t('which'), rows(ais.map((a) => row(a.name, a.tried ? t('tried', { at: when(a.tried, lang) }) : t('notTried'))))) + `<div class="buttons">${link('/', t('back'))}</div>` };
}

export const askPart = part({
  id: 'ask', onApp,
  says: (n, lang) => (n.kind === 'ask-secret' ? { title: T(lang)('ended'), note: T(lang)('endedNote') } : null),
  actions: { 'ask-stop': { run: async ({ db, me }, f) => { const aud = f.get('aud'); if (!isAud(aud) || !(await allApps(db)).some((a) => a.aud === aud)) return 'invalid'; await stop(db, me, aud); return null; } } },
  jobs: [{ id: 'ask', every: 5, run: ({ db }) => endSecret(db) }], // what was marked elsewhere than on the pages, for example by a file that was read again
});
