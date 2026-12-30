// Apps made somewhere else (T169, #1371): an administrator writes them down so that IT knows about them. Nobody here watches or protects them, and every place that shows them says so. Once a day they are only opened without a sign-in, as by a stranger (T199, stranger.mjs).
// They have a table of their own and never come out of `allApps`: they count nowhere, no part gets them and no colleague sees them.
import { cleanEmail } from '../../access-jwt.mjs';
import { allApps } from '../data.mjs';
import { ask, part } from '../part.mjs';
import { ADMIN } from '../shared.mjs';
import { saidTry, tries, tryLabel, unsaidPages } from '../stranger.mjs';
import { act, button, esc, field, form, head, link, safeUrl, section, waiting, when } from '../ui.mjs';
import { OFFICE, words } from '../words.mjs';

const T = words({
  title: ['Appky odjinud: nehlídáme je a nechráníme', 'Apps from elsewhere: we do not watch or protect them', 'Apps von anderswo: Wir überwachen und schützen sie nicht'],
  what: ['Jen seznam, aby se o nich vědělo. Jestli běží a kdo se do nich dostane, odtud nevíme. Jednou denně jen zkusíme, co uvidí člověk bez přihlášení.', 'Only a list, so that they are known about. Whether they run and who gets in, we do not know from here. Once a day we only try what somebody without a sign-in would see.', 'Nur eine Liste, damit man von ihnen weiß. Ob sie laufen und wer hineinkommt, wissen wir von hier aus nicht. Einmal täglich versuchen wir nur, was jemand ohne Anmeldung sehen würde.'],
  none: ['Zatím žádná. Používá ve firmě někdo appku, která nevznikla tady? Zapište ji sem.', 'None yet. Does somebody in the company use an app that was not made here? Write it down.', 'Noch keine. Nutzt jemand in der Firma eine App, die nicht hier entstanden ist? Tragen Sie sie ein.'], noMatch: ['Tomuhle žádná appka odjinud neodpovídá.', 'No app from elsewhere matches this.', 'Dazu passt keine App von anderswo.'],
  failed: ['Seznam se teď nepodařilo načíst. Nic se neztratilo, zkuste stránku za chvíli obnovit.', 'The list could not be read now. Nothing is lost, try to load the page again in a moment.', 'Die Liste ließ sich gerade nicht laden. Nichts ist verloren, laden Sie die Seite gleich noch einmal.'],
  noFilter: ['Filtr „{name}“ na ně neplatí, tohle o nich nevíme. Proto jsou tu všechny.', 'The filter "{name}" does not work for them, we do not know this about them. So all of them are here.', 'Der Filter „{name}“ gilt für sie nicht, das wissen wir über sie nicht. Deshalb stehen hier alle.'], some: ['U některých to nevíme: {n}.', 'We do not know it about some of them: {n}.', 'Bei einigen wissen wir es nicht: {n}.'],
  app: ['Appka odjinud', 'App from elsewhere', 'App von anderswo'], owner: ['Kdo odpovídá', 'Who is responsible', 'Verantwortlich'], nobody: ['nikdo', 'nobody', 'niemand'], sensitive: ['Citlivé údaje', 'Sensitive data', 'Sensible Daten'], yes: ['ano', 'yes', 'ja'], no: ['ne', 'no', 'nein'], unknown: ['nevíme', 'not known', 'nicht bekannt'],
  built: ['Čím je postavená', 'What it is made with', 'Womit sie gebaut ist'], where: ['Kde běží', 'Where it runs', 'Wo sie läuft'], guard: ['Ochrana', 'Protection', 'Schutz'], unguarded: ['Nehlídáme a nechráníme', 'Not watched, not protected', 'Nicht überwacht, nicht geschützt'], saved: ['Zapsáno', 'Written down', 'Eingetragen'], savedBy: ['Zapsáno {at}, {who}', 'Written down {at}, {who}', 'Eingetragen {at}, {who}'], gone: ['zapsal ji někdo, kdo tu už není', 'by somebody who is no longer here', 'von jemandem, der nicht mehr hier ist'],
  elsewhere: ['jinde, nehlídáme a nechráníme', 'elsewhere, not watched, not protected', 'anderswo, nicht überwacht, nicht geschützt'],
  add: ['Zapsat appku odjinud', 'Write down an app from elsewhere', 'App von anderswo eintragen'], change: ['Upravit zápis', 'Change the entry', 'Eintrag ändern'], save: ['Uložit', 'Save', 'Speichern'], open: ['Otevřít appku', 'Open the app', 'App öffnen'], back: ['Zpět na přehled', 'Back to the overview', 'Zurück zur Übersicht'],
  name: ['Název', 'Name', 'Name'], about: ['K čemu je', 'What it is for', 'Wozu sie dient'], url: ['Adresa', 'Address', 'Adresse'], urlHint: ['Začíná https://. Hesla ani klíče sem nepište.', 'It starts with https://. Do not write passwords or keys here.', 'Beginnt mit https://. Schreiben Sie hier keine Passwörter oder Schlüssel hinein.'], builtHint: ['Třeba Excel, Power Apps nebo Lovable.', 'For example Excel, Power Apps or Lovable.', 'Zum Beispiel Excel, Power Apps oder Lovable.'], note: ['Poznámka', 'Note', 'Notiz'],
  remove: ['Odebrat ze seznamu', 'Remove from the list', 'Aus der Liste entfernen'], removeNote: ['Smaže se jen tenhle zápis a nejde vrátit. S appkou samotnou se nic nestane.', 'Only this entry is deleted and it cannot be taken back. Nothing happens to the app itself.', 'Nur dieser Eintrag wird gelöscht, das lässt sich nicht zurücknehmen. Mit der App selbst passiert nichts.'], sure: ['Opravdu odebrat', 'Yes, remove it', 'Ja, entfernen'],
  badUrl: ['Tohle není adresa, která jde uložit. Musí začínat https:// a nesmí v ní být jméno a heslo.', 'This address cannot be saved. It has to start with https:// and hold no name and password.', 'Diese Adresse kann nicht gespeichert werden. Sie muss mit https:// beginnen und darf weder Namen noch Passwort enthalten.'], ourUrl: ['Tahle adresa patří appce {name}, která už je v přehledu nahoře. Mezi appky odjinud nepatří.', 'This address belongs to the app {name}, which is in the overview already. It is no app from elsewhere.', 'Diese Adresse gehört zur App {name}, die schon oben in der Übersicht steht. Sie ist keine App von anderswo.'], ourPage: ['Tohle je adresa téhle nástěnky.', 'This is the address of this desk.', 'Das ist die Adresse dieser Übersicht.'],
  ourName: ['Appka s tímhle názvem už je v přehledu nahoře. Dejte téhle jiný název, ať se nepletou.', 'An app of this name is in the overview already. Give this one another name so that nobody mixes them up.', 'Eine App mit diesem Namen steht schon oben in der Übersicht. Geben Sie dieser einen anderen Namen, damit man sie nicht verwechselt.'], twice: ['Appka s tímhle názvem už je mezi appkami odjinud.', 'An app of this name is among the apps from elsewhere already.', 'Eine App mit diesem Namen steht schon unter den Apps von anderswo.'],
  clash: ['Pozor, stejnou adresu nebo název má i appka {name} v téhle nástěnce. Tenhle zápis opravte nebo odeberte.', 'Careful, the app {name} in this desk has the same address or name. Correct or remove this entry.', 'Achtung, die App {name} in dieser Übersicht hat dieselbe Adresse oder denselben Namen. Korrigieren oder entfernen Sie diesen Eintrag.'],
  onlySignIn: ['Ano, je to jen přihlášení', 'Yes, it is only a sign-in', 'Ja, nur eine Anmeldung'],
  removed: ['Tenhle zápis mezitím někdo odebral. Co jste napsali, je tady; uložením vznikne nový zápis.', 'Somebody removed this entry in the meantime. What you wrote is here; saving it makes a new entry.', 'Jemand hat diesen Eintrag inzwischen entfernt. Ihr Text steht hier; beim Speichern entsteht ein neuer Eintrag.'],
  stale: ['Nic se neuložilo, mezitím to změnil někdo jiný. Takhle je to teď.', 'Nothing was saved, somebody else changed it in the meantime. This is how it is now.', 'Nichts wurde gespeichert, jemand anderes hat es inzwischen geändert. So ist es jetzt.'],
  noRight: ['Nic se neuložilo, protože už nejste správce.', 'Nothing was saved, because you are no longer an administrator.', 'Nichts wurde gespeichert, weil Sie kein Administrator mehr sind.'],
});
/** The one sentence every list of them starts with, also the papers for IT. */
export const outsideTitle = (lang) => T(lang)('title');
const SENSITIVE = ['unknown', 'yes', 'no'], MAX = { name: 80, about: 120, url: 300, built: 60, note: 500 };

/** Every app from elsewhere. null = a database without migration 0017; any other error is an error, nobody may think that there are none. */
export const allOutside = (db) => db.prepare('SELECT * FROM outside_apps ORDER BY name COLLATE NOCASE').all().then((r) => r.results, (e) => { if (/no such table: (?:main\.)?outside_apps/.test(String(e?.message))) return null; throw e; });
/** The same for the overview, which has to be shown in any case: false = they could not be read. */
export const readOutside = ({ db }) => ask('outside', () => allOutside(db), false);

const same = (s) => s.normalize('NFKC').toLowerCase(), hostOf = (url) => URL.parse(url)?.hostname.replace(/\.$/, '') || null;
/** Our app that has this address (one address = one app, whatever stands behind the slash) or this name. An entry must never look like an app behind our lock. */
const twinOf = (apps, { url, name }) => { const host = hostOf(url); return { url: host && apps.find((a) => hostOf(a.url) === host), name: apps.find((a) => same(a.name) === same(name)) }; };
/** The sentence about such an app of ours, the same wherever an entry is shown; '' = there is none. */
const clashOf = (lang, apps, a) => { const twin = twinOf(apps, a), clash = twin.url ?? twin.name; return clash ? T(lang)('clash', { name: clash.name }) : ''; };
/** All of ours, the desk itself too. */
const ours = async (db) => (await db.prepare("SELECT a.name, COALESCE(c.url, '') AS url FROM apps a LEFT JOIN cards c ON c.aud = a.aud").all()).results;

/** What the filters of the overview mean here; one that is missing (does it work, is it used) cannot be answered. */
const FILTERS = { all: () => true, alone: (a) => !a.owner, sensitive: (a) => ({ yes: true, no: false })[a.sensitive] ?? null };
/** The section under the table of our apps. `view` = { show, label, fits } of the search above, `apps` = ours, `tools` = the search and the file when there is no table of ours to carry them. */
export function outsideList({ lang }, list, { show, label, fits, apps, tools = '' }) {
  const t = T(lang);
  if (list === null) return '';
  if (list === false) return section(t('title'), `<p>${esc(t('failed'))}</p>`);
  const filter = Object.hasOwn(FILTERS, show) ? FILTERS[show] : null, found = list.filter(fits), shown = found.filter((a) => !filter || filter(a)), unsure = filter ? found.filter((a) => filter(a) === null).length : 0;
  const cell = (k, ...lines) => `<td data-label="${esc(t(k))}">${lines.filter(Boolean).map((l) => `<span>${esc(l)}</span>`).join('')}</td>`;
  const line = (a) => `<tr><th scope="row"><a href="/outside?id=${a.id}">${esc(a.name)}</a>${a.about ? `<span>${esc(a.about)}</span>` : ''}</th>${cell('guard', t('unguarded'), clashOf(lang, apps, a))}${cell('owner', a.owner ?? t('nobody'))}${cell('sensitive', t(a.sensitive))}${cell('built', a.built || t('unknown'))}${cell('where', hostOf(a.url) ?? t('unknown'))}${cell('saved', when(a.at, lang))}</tr>`;
  const said = `${filter ? '' : `<p>${esc(t('noFilter', { name: label }))}</p>`}${unsure ? `<p>${esc(t('some', { n: unsure }))}</p>` : ''}`;
  return section(t('title'), (list.length ? tools : '') + said + (shown.length ? `<table class="apps"><thead><tr>${['app', 'guard', 'owner', 'sensitive', 'built', 'where', 'saved'].map((k) => `<th scope="col">${esc(t(k))}</th>`).join('')}</tr></thead><tbody>${shown.map(line).join('')}</tbody></table>` : unsure ? '' : `<p>${esc(t(list.length ? 'noMatch' : 'none'))}</p>`) + `<div class="buttons">${link('/outside', t('add'))}</div>`, t('what'));
}
/** The words of one of them for a file: every one says that nobody here protects it. `apps` = ours, `clash` = the warning that one of them has the same address or name. */
export const outsideWords = (lang, a, apps) => { const t = T(lang); return { owner: a.owner ?? t('nobody'), sensitive: t(a.sensitive), built: a.built || t('unknown'), guard: t('unguarded'), where: a.url ? `${t('elsewhere')}: ${a.url}` : t('elsewhere'), clash: clashOf(lang, apps, a) }; };

async function outsidePage({ db, lang, url, removed }) {
  const t = T(lang), list = await allOutside(db), id = url.searchParams.get('id'), a = id === null ? null : list?.find((x) => String(x.id) === id);
  if (list === null) return { title: t('add'), body: head(t('title'), words(OFFICE)(lang)('notReady')) };
  if (a === undefined && !removed) return null;
  const people = (await db.prepare('SELECT email FROM people ORDER BY email').all()).results.map((p) => p.email), value = (k) => a?.[k] ?? '';
  const pick = (name, label, options, chosen) => `<label>${esc(label)}<select name="${name}">${options.map(([v, s]) => `<option value="${esc(v)}"${v === chosen ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></label>`;
  const fields = [field(t('name'), 'name', { value: value('name'), max: MAX.name, required: true }), field(t('about'), 'about', { value: value('about'), max: MAX.about }), field(t('url'), 'url', { type: 'url', value: value('url'), max: MAX.url, hint: t('urlHint') }),
    pick('owner', t('owner'), [['', t('nobody')], ...people.map((p) => [p, p])], value('owner')), pick('sensitive', t('sensitive'), SENSITIVE.map((v) => [v, t(v)]), a?.sensitive ?? 'unknown'),
    field(t('built'), 'built', { value: value('built'), max: MAX.built, hint: t('builtHint') }), field(t('note'), 'note', { type: 'area', value: value('note'), max: MAX.note }), button(t('save'), { main: true })].join('');
  const ways = `<div class="buttons">${a && safeUrl(a.url) ? link(safeUrl(a.url), t('open')) : ''}${link('/', t('back'))}</div>`;
  const known = a && await tries(db), tried = known ? `<p>${esc(tryLabel(lang))}: ${esc(saidTry(lang, known.outside.get(a.id), { url: a.url, changed: a.at, outside: true }))}</p>` : '';
  const clash = a ? clashOf(lang, await allApps(db), a) : '';
  if (!a) return { title: t('add'), body: head(t('add'), t('title')) + form('outside-add', {}, fields) + ways };
  return { title: a.name, body: `${head(a.name, t('title'))}<p>${esc(t('savedBy', { at: when(a.at, lang), who: a.saved_by ?? t('gone') }))}</p>${clash && `<p>${esc(clash)}</p>`}${tried}${ways}${section(t('change'), form('outside-edit', { id: a.id, was: a.at }, fields))}<details><summary>${esc(t('remove'))}</summary><p>${esc(t('removeNote'))}</p>${act('outside-remove', { id: a.id, was: a.at }, t('sure'))}</details>` };
}

/** What the form says, or `error`. One spelling per name: invisible letters and runs of spaces would make two apps look the same. */
async function entry({ db, env, lang, url: here }, f) {
  const t = T(lang), said = {};
  for (const [k, max] of Object.entries(MAX)) {
    const sent = f.get(k) ?? '', v = typeof sent === 'string' && sent.replace(/\r\n?/g, '\n'); // the browser counts the end of a line as one character and sends two
    if (v === false || v.length > max) return { error: 'invalid' };
    said[k] = v.normalize('NFC').replace(/\p{Cf}/gu, '').replace(k === 'note' ? /[^\S\n]+/g : /\s+/g, ' ').trim();
  }
  const owner = f.get('owner') ? cleanEmail(f.get('owner')) : null, url = said.url && safeUrl(said.url);
  if (!said.name || (f.get('owner') && !owner) || !SENSITIVE.includes(f.get('sensitive'))) return { error: 'invalid' };
  if (said.url && (!url || url.length > MAX.url)) return { error: t('badUrl') };
  if (url && [hostOf(here), hostOf(env?.APPS_URL)].includes(hostOf(url))) return { error: t('ourPage') };
  const twin = twinOf(await ours(db), { url, name: said.name });
  if (twin.url) return { error: t('ourUrl', { name: twin.url.name }) };
  if (twin.name) return { error: t('ourName') };
  if ((await allOutside(db))?.some((a) => a.id !== idOf(f) && same(a.name) === same(said.name))) return { error: t('twice') }; // the database knows only plain letters: "Číselník" and "číselník" are two names to it
  return { values: [said.name, said.about, url, owner, f.get('sensitive'), said.built, said.note] };
}
const COLUMNS = ['name', 'about', 'url', 'owner', 'sensitive', 'built', 'note', 'at', 'saved_by'];
const idOf = (f) => (/^\d{1,12}$/.test(f.get('id')) ? Number(f.get('id')) : null);
/** Two entries of one name, or a person who is no longer in the list. */
const refused = (lang, e) => { const m = String(e?.message); if (/UNIQUE/.test(m)) return T(lang)('twice'); if (/FOREIGN KEY/.test(m)) return 'invalid'; throw e; };
const wrote = (done) => { const last = done.at(-1); return (last.meta?.changes ?? last.changes) === 1; };

/** An app from elsewhere may show only its sign-in to a stranger; an administrator says so once and it holds for this address. */
async function questions(ctx) {
  const t = T(ctx.lang);
  return (await unsaidPages(ctx, await allOutside(ctx.db))).map((a) => waiting(a.title, a.note, link(a.url, t('open')) + act('outside-sign-in', { id: a.id, url: a.url }, t('onlySignIn'))));
}

/** The entry as this person saw it, not what somebody else made of it since; and the right is asked again. */
const STILL = `id = ? AND at = ? AND ${ADMIN}`;
const isThere = async (db, id) => Boolean(await db.prepare('SELECT 1 AS yes FROM outside_apps WHERE id = ?').bind(id).first());
/** The entry is gone, the words of this person are not: the page offers them as a new entry. */
function keepWritten(ctx, f) { ctx.removed = true; f.set('action', 'outside-add'); return T(ctx.lang)('removed'); }

export const outside = part({
  id: 'outside', pages: { '/outside': outsidePage }, waiting: questions,
  actions: {
    'outside-add': { run: async (ctx, f) => {
      const { db, me, now, lang } = ctx, { error, values } = await entry(ctx, f), at = new Date(now).toISOString();
      if (error) return error;
      try {
        return wrote(await db.batch([
          db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, ?, 'outside-add', ? WHERE ${ADMIN}`).bind(at, me, values[0], me),
          db.prepare(`INSERT INTO outside_apps (${COLUMNS.join(', ')}) SELECT ${COLUMNS.map(() => '?').join(', ')} WHERE ${ADMIN}`).bind(...values, at, me, me),
        ])) ? { go: '/' } : T(lang)('noRight'); // nothing but the right is asked there: somebody took the role away a moment ago
      } catch (e) { return refused(lang, e); }
    } },
    'outside-edit': { run: async (ctx, f) => {
      const { db, me, now, lang } = ctx, id = idOf(f), was = String(f.get('was')), { error, values } = await entry(ctx, f);
      if (id === null) return 'invalid'; if (error) return error;
      const at = new Date(Math.max(now, (Date.parse(was) || 0) + 1)).toISOString(), hasTries = Boolean(await tries(db)); // always another time, so of two pages opened at once only one can win
      try {
        return wrote(await db.batch([
          db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, ?, 'outside-edit', ? FROM outside_apps WHERE ${STILL}`).bind(at, me, values[0], id, was, me),
          ...(hasTries ? [db.prepare(`UPDATE stranger SET sign_in = '', open = '', open_at = '' WHERE outside IN (SELECT id FROM outside_apps WHERE url <> ? AND ${STILL})`).bind(values[2], id, was, me)] : []), // what was seen and said was about the old address, also when it comes back one day
          db.prepare(`UPDATE outside_apps SET ${COLUMNS.map((c) => `${c} = ?`).join(', ')} WHERE ${STILL}`).bind(...values, at, me, id, was, me),
        ])) ? { go: '/' } : await isThere(db, id) ? { stale: T(lang)('stale') } : keepWritten(ctx, f);
      } catch (e) { return refused(lang, e); }
    } },
    'outside-sign-in': { run: async ({ db, me, now, lang }, f) => {
      const id = idOf(f), url = safeUrl(f.get('url')), still = `o.id = ? AND o.url = ? AND s.open = o.url AND s.sign_in <> o.url AND ${ADMIN}`; // said about the address this person saw, never about another one
      if (id === null || !url) return 'invalid';
      return wrote(await db.batch([
        db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, ?, 'outside-sign-in', o.name || ' · ' || ? FROM outside_apps o JOIN stranger s ON s.outside = o.id WHERE ${still}`).bind(new Date(now).toISOString(), me, hostOf(url), id, url, me), // with the address, so it never reads as the history of an app of ours
        db.prepare(`UPDATE stranger SET sign_in = ? WHERE outside IN (SELECT o.id FROM outside_apps o JOIN stranger s ON s.outside = o.id WHERE ${still})`).bind(url, id, url, me),
      ])) ? null : { stale: T(lang)('stale') };
    } },
    'outside-remove': { run: async ({ db, me, now, lang }, f) => {
      const id = idOf(f), was = String(f.get('was'));
      if (id === null) return 'invalid';
      const done = wrote(await db.batch([
        db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, ?, 'outside-remove', name FROM outside_apps WHERE ${STILL}`).bind(new Date(now).toISOString(), me, id, was, me),
        db.prepare(`DELETE FROM outside_apps WHERE ${STILL}`).bind(id, was, me),
      ]));
      return done || !await isThere(db, id) ? { go: '/' } : { stale: T(lang)('stale') };
    } },
  },
});
