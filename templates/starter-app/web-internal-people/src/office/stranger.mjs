// The try of a stranger (T199, #1410): every app is opened as anybody on the internet would do it, without the key of the watcher and without cookies, and it has to refuse.
// The worst mistake here is a false "refused": everything that is not surely a refusal is "not known", and an app nobody could ask is "not tried". What an app answers is never read.
import { allApps } from './data.mjs';
import { row, rows, safeUrl, waitingApps, when } from './ui.mjs';
import { words } from './words.mjs';

const T = words({
  label: ['Naposledy zkoušeno bez přihlášení', 'Last tried without a sign-in', 'Zuletzt ohne Anmeldung versucht'],
  refused: ['odmítla', 'it refused', 'abgelehnt'], open: ['pustila', 'it let us in', 'hineingelassen'], unknown: ['nevíme', 'not known', 'nicht bekannt'],
  page: ['ukázala stránku, možná jen přihlášení', 'it showed a page, maybe only a sign-in', 'zeigte eine Seite, vielleicht nur eine Anmeldung'], signIn: ['ukázala stránku, podle správce jen přihlášení', 'it showed a page, only a sign-in as an administrator says', 'zeigte eine Seite, laut Administrator nur eine Anmeldung'],
  notYet: ['ještě ne', 'not yet', 'noch nicht'], noUrl: ['ne, chybí adresa appky', 'no, the address of the app is missing', 'nein, die Adresse der App fehlt'],
  before: ['naposledy pustila {at}', 'it let us in the last time {at}', 'zuletzt hineingelassen {at}'], pageBefore: ['stránku ukázala naposledy {at}', 'it showed a page the last time {at}', 'zeigte zuletzt eine Seite {at}'],
  where: ['zkoušeno na {hosts}', 'tried at {hosts}', 'versucht unter {hosts}'], noDev: ['Adresu appky na workers.dev neznáme, tam jsme to nezkusili.', 'We do not know the address of the app at workers.dev, so we did not try it there.', 'Die Adresse der App bei workers.dev kennen wir nicht, dort haben wir es nicht versucht.'],
  letIn: ['Appku {name} otevřel i někdo bez přihlášení', 'Somebody without a sign-in opened the app {name} too', 'Die App {name} ließ sich auch ohne Anmeldung öffnen'],
  letInNote: ['Byli jsme to my, na adrese {host}, dvakrát po sobě. Stejně ji otevře kdokoli na internetu. Zkontrolujte v Cloudflare Access, že appka má pravidlo.', 'It was us, at {host}, twice in a row. Anybody on the internet can do the same. Check in Cloudflare Access that the app has a rule.', 'Das waren wir, unter {host}, zweimal hintereinander. Jeder im Internet kann das auch. Prüfen Sie in Cloudflare Access, dass die App eine Regel hat.'],
  showed: ['{name}: Ukázala stránku. Je to jen přihlášení?', '{name}: It showed a page. Is it only a sign-in?', '{name}: Sie zeigte eine Seite. Ist es nur eine Anmeldung?'],
  showedNote: ['Zkusili jsme ji otevřít bez přihlášení na adrese {host}. Podívejte se na ni v anonymním okně. Když uvidíte víc než přihlášení, uvidí to kdokoli na internetu a opravit se to musí tam, kde appka běží.', 'We tried to open it without a sign-in at {host}. Look at it in a private window. If you see more than a sign-in, so does anybody on the internet, and it has to be repaired where the app runs.', 'Wir haben sie ohne Anmeldung unter {host} geöffnet. Sehen Sie sie in einem privaten Fenster an. Sehen Sie mehr als eine Anmeldung, sieht es jeder im Internet, und behoben wird es dort, wo die App läuft.'],
  many: ['Otevřely se i bez přihlášení: {n}', 'Opened without a sign-in too: {n}', 'Auch ohne Anmeldung geöffnet: {n}'], manyNote: ['Otevře je kdokoli na internetu. Zkontrolujte v Cloudflare Access, že každá z nich má pravidlo. Zmizí to, až je při další zkoušce odmítnou. Zkoušíme jednou denně a po úpravě karty, na adresách workers.dev i po každé nové verzi.', 'Anybody on the internet can open them. Check in Cloudflare Access that each of them has a rule. This goes away when they refuse at a next try. We try once a day and after a change of the card, at addresses of workers.dev also after every new version.', 'Jeder im Internet kann sie öffnen. Prüfen Sie in Cloudflare Access, dass jede eine Regel hat. Das verschwindet, wenn sie bei einem nächsten Versuch ablehnen. Wir versuchen es einmal täglich und nach einer Änderung der Karte, bei Adressen von workers.dev auch nach jeder neuen Version.'],
  more: ['a další: {n}', 'and more: {n}', 'und weitere: {n}'],
});
const LIMIT_MS = 10_000, AGAIN_MS = 5000, DAY = 86_400_000, REDIRECTS = [301, 302, 303, 307, 308];
/** At most so many apps in one round (it comes every five minutes), and so many questions of the round stay unused. */
const PER_ROUND = 3, SPARE = 1;
/** Questions to the database one more app needs up to its end: the result with the news about it (2), and the e-mail (4). Without them the message could go out and not be marked as sent. */
const ASKS = 6;
/** Notices of this file; they do not wait for working hours. */
export const LET_IN = 'let-in', SHOWED = 'let-in-elsewhere';

/** What an answer to somebody without a sign-in means. `team` = the sign-in of the company (`<team>.cloudflareaccess.com`); a way to any other place, also a short one without a host, says nothing.
 * `mitigated` = the header `cf-mitigated`: the protection against robots stopped the program and a person in a browser may go on. `outside` = made elsewhere: there is no lock of ours and a bare 403 may be only about our country, address or program. @returns {'refused'|'open'|'unknown'} */
export function judge(status, location, team, { mitigated = null, outside = false } = {}) {
  if (mitigated !== null) return 'unknown';
  if (status === 401 || (status === 403 && !outside)) return 'refused';
  if (status >= 200 && status <= 299) return 'open';
  return team && REDIRECTS.includes(status) && URL.parse(location ?? '')?.origin === `https://${team}` ? 'refused' : 'unknown';
}

const hostOf = (url) => URL.parse(url)?.hostname ?? '', isDev = (url) => hostOf(url).endsWith('.workers.dev');
const roomFor = (ctx, questions) => !ctx.spent || ctx.spent.n + questions <= ctx.spent.most - SPARE;
const canWrite = ({ spent }, more = 0) => !spent || (spent.db ?? 0) + more + ASKS <= spent.most;
/** What the round asks before it looks at the first app: the tries before, the news of removed apps, the apps. */
const READS = 4;

/** One question without a key, a cookie or any header of ours. (Cloudflare itself adds `CF-Worker` with the name of a zone to what a Worker asks; so its documentation says, we have not tried it.) 'gone' = 404, which says something only about an address the app has left. null = there was no question left, so it was not tried. */
async function knock(ctx, url, outside) {
  if (!roomFor(ctx, 1)) return null;
  try {
    const res = await ctx.fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(LIMIT_MS) });
    await res.body?.cancel().catch(() => {});
    if (res.status === 404) return 'gone';
    return judge(res.status, res.headers.get('Location'), ctx.env.TEAM_DOMAIN, { mitigated: res.headers.get('cf-mitigated'), outside });
  } catch { return 'unknown'; }
}
/** "Open" is said only after two in a row; once open and once refused is neither. */
async function tryAt(ctx, url, outside) {
  const first = await knock(ctx, url, outside);
  if (first !== 'open') return first;
  await ctx.wait(AGAIN_MS);
  const second = await knock(ctx, url, outside);
  return ['refused', 'gone'].includes(second) ? 'unknown' : second;
}

/** How the last tries ended: of our apps by their number, of those from elsewhere by theirs. null = a database without migration 0018. */
export async function tries(db) {
  const list = await db.prepare('SELECT s.*, h.deployed_at AS deployed FROM stranger s LEFT JOIN health h ON h.aud = s.aud').all().then((r) => r.results, (e) => { if (/no such table: (?:main\.)?stranger/.test(String(e?.message))) return null; throw e; });
  return list && { ours: new Map(list.filter((r) => r.aud).map((r) => [r.aud, r])), outside: new Map(list.filter((r) => r.outside).map((r) => [r.outside, r])) };
}
/** Was it tried as it is now? The address may be another one since the last change, and a new version may have come; a change in the very same moment counts as a later one. */
const isFresh = (last, changed) => Boolean(last) && !(Date.parse(changed ?? '') >= Date.parse(last.at)) && !(Date.parse(last.deployed ?? '') > Date.parse(last.at));

const listOf = (text) => (text ? text.split(' ') : []);
/** Where an app is tried: its address, and for one of ours also the ones at *.workers.dev it had before, as far as they are known. */
const placesOf = (url, last, outside) => [url, ...(outside ? [] : listOf(last?.dev).filter((u) => u !== url))];
/** The addresses of today that let a stranger in and have not refused since. */
const holesOf = (url, last, outside) => { const places = placesOf(safeUrl(url), last, outside); return listOf(last?.open).filter((u) => places.includes(u)); };

/** Everything that has an address, also a stopped app: the lock that stops it may be the one that is missing. */
async function things(db, known) {
  const ours = (await allApps(db)).map((a) => ({ aud: a.aud, name: a.name, url: safeUrl(a.url), changed: a.updated_at, last: known.ours.get(a.aud) }));
  const others = (await db.prepare('SELECT id, name, url, at FROM outside_apps').all()).results.map((a) => ({ outside: a.id, name: a.name, url: safeUrl(a.url), changed: a.at, last: known.outside.get(a.id) }));
  return [...ours, ...others].filter((x) => x.url);
}
const isDue = (x, now) => !isFresh(x.last, x.changed) || now - Date.parse(x.last.at) >= DAY;

/** Writes down how it ended and, in the same transaction, the news about `hole` = an address that lets a stranger in since now. Both or nothing: a result that cannot be written sends no message every five minutes, and of two rounds at once only one tells it. @returns {Promise<boolean>} told? */
async function save(ctx, x, { result, open, hole, dev }) {
  const at = new Date(ctx.now).toISOString(), [column, table, key, id] = x.aud ? ['aud', 'apps', 'aud', x.aud] : ['outside', 'outside_apps', 'id', x.outside];
  const facts = { [column]: id, name: x.name, host: hostOf(hole) }, openAt = result === 'open' ? at : open.length ? x.last.open_at : '';
  const done = await ctx.db.batch([
    ...(hole ? [ctx.db.prepare(`INSERT INTO notices (at, kind, facts, urgent) SELECT ?, ?, ?, 1 FROM ${table} WHERE ${key} = ? AND NOT EXISTS (SELECT 1 FROM stranger WHERE ${column} = ? AND (instr(' ' || open || ' ', ' ' || ? || ' ') > 0 OR sign_in = ?))`).bind(at, x.aud ? LET_IN : SHOWED, JSON.stringify(facts), id, id, hole, hole)] : []),
    ctx.db.prepare(`INSERT INTO stranger (${column}, result, at, dev, open, open_at) SELECT ${key}, ?, ?, ?, ?, ? FROM ${table} WHERE ${key} = ?
      ON CONFLICT (${column}) DO UPDATE SET result = excluded.result, at = excluded.at, dev = excluded.dev, open = excluded.open, open_at = excluded.open_at`).bind(result, at, dev.join(' '), open.join(' '), openAt, id), // removed a moment ago = nothing is written
  ]);
  return Boolean(hole) && (done[0].meta?.changes ?? done[0].changes) === 1;
}
/** News about an app that was removed goes with it (its number is only in the facts, so the database does not do it by itself). */
const forget = (db) => db.prepare(`DELETE FROM notices WHERE (kind = '${LET_IN}' AND json_extract(facts, '$.aud') NOT IN (SELECT aud FROM apps)) OR (kind = '${SHOWED}' AND json_extract(facts, '$.outside') NOT IN (SELECT id FROM outside_apps))`).run();

/** One round: the apps that wait for the longest time first. An app without a full answer is not written down and is the first one next time. @returns {Promise<boolean>} is there news for the administrators? */
export async function tryStrangers(ctx) {
  if (!canWrite(ctx, READS)) return false; // the round before the limit stays quiet instead of breaking on it
  const known = await tries(ctx.db);
  if (!known) return false;
  await forget(ctx.db);
  const due = (await things(ctx.db, known)).filter((x) => isDue(x, ctx.now)).sort((a, b) => Date.parse(a.last?.at ?? 0) - Date.parse(b.last?.at ?? 0));
  let news = false, left = PER_ROUND;
  for (const x of due) {
    const outside = Boolean(x.outside), places = placesOf(x.url, x.last, outside), before = listOf(x.last?.open), newest = outside ? null : isDev(x.url) ? x.url : listOf(x.last?.dev)[0];
    if (!left || !canWrite(ctx)) break;
    if (!roomFor(ctx, places.length * 2)) continue; // one with a single address may still fit
    left -= 1;
    const said = [];
    for (const url of places) said.push(await tryAt(ctx, url, outside));
    if (!said.includes('open') && said.includes(null)) break;
    const isOver = (i) => said[i] === 'refused' || (said[i] === 'gone' && places[i] !== x.url), counts = said.filter((s, i) => s !== 'gone' || [x.url, newest].includes(places[i])); // an address it left long ago and that is gone says nothing about the app
    const result = said.includes('open') ? 'open' : counts.every((s) => s === 'refused') ? 'refused' : 'unknown', dev = places.filter((url, i) => url === newest || (!outside && isDev(url) && !isOver(i))).sort((a, b) => Number(b === newest) - Number(a === newest)); // an old address is tried until it refuses or is gone
    const open = places.filter((url, i) => said[i] === 'open' || (!isOver(i) && before.includes(url))); // only a refusal ends it, or that an old address is gone
    if (await save(ctx, x, { result, open, dev, hole: places.find((url, i) => said[i] === 'open' && !before.includes(url)) })) news = true;
  }
  return news;
}

/** The sentence for a notice; `whole` = the name of the app is inside it. */
export function strangerSays(n, lang) {
  const key = { [LET_IN]: 'letIn', [SHOWED]: 'showed' }[n.kind], t = T(lang), facts = { name: n.facts.name ?? '?', host: n.facts.host ?? '?' };
  return key ? { title: t(key, facts), note: t(`${key}Note`, facts), whole: true } : null;
}

export const tryLabel = (lang) => T(lang)('label');
/** The last try in words. `a` = { url, changed, outside }. An old answer is not said about an app that was changed or has a new version since, only that it let us in at an address it still has. About one of ours also where it was tried: a refusal at one address says nothing about another one. */
export function saidTry(lang, last, { url, changed, outside = false }) {
  const t = T(lang), address = safeUrl(url);
  if (!address) return t('noUrl');
  const holes = holesOf(address, last, outside), fresh = isFresh(last, changed);
  if (!last || (!fresh && !holes.length)) return t('notYet');
  const letIn = !outside ? 'open' : last.sign_in === address ? 'signIn' : 'page', isOpen = !fresh || last.result === 'open', places = fresh ? placesOf(address, last, outside) : holes;
  const said = `${when(isOpen ? last.open_at : last.at, lang)}, ${t(isOpen ? letIn : last.result)}${!isOpen && holes.length ? `, ${t(outside ? 'pageBefore' : 'before', { at: when(last.open_at, lang) })}` : ''}`;
  return outside ? said : `${said}, ${t('where', { hosts: places.map(hostOf).join(', ') })}${isDev(address) || last.dev ? '' : `. ${t('noDev')}`}`;
}
/** The line on the page of one of our apps. */
export async function tryOnApp({ db, lang }, app) {
  const known = await tries(db);
  return known ? rows([row(tryLabel(lang), saidTry(lang, known.ours.get(app.aud), { url: app.url, changed: app.updated_at }))]) : '';
}

/** Our apps that let a stranger in: they wait for an administrator. No button to close them, that works through the lock which may be the missing one. */
export async function openApps({ db, lang }) {
  const t = T(lang), known = await tries(db), list = known ? (await allApps(db)).filter((a) => safeUrl(a.url) && holesOf(a.url, known.ours.get(a.aud)).length) : [];
  return list.length ? [waitingApps(t('many', { n: list.length }), t('manyNote'), list, (n) => t('more', { n }))] : [];
}
/** Those from elsewhere that showed a page and nobody has said yet what it is. */
export async function unsaidPages({ db, lang }, list) {
  const known = list?.length ? await tries(db) : null;
  return known ? list.filter((a) => { const last = known.outside.get(a.id); return safeUrl(a.url) && holesOf(a.url, last, true).length && last.sign_in !== a.url; })
    .map((a) => ({ ...a, ...strangerSays({ kind: SHOWED, facts: { name: a.name, host: hostOf(a.url) } }, lang) })) : [];
}
