// Copies of data and the way back (T103c, #1203; Filip 26. 12. 2026: "either the cloud or their server"). Every night the core copies the database of each app into the storage of the company; the storage deletes it by age (COPY_DAYS). Nothing locks it: the company must be able to delete a copy when a person asks for it.
// A server of the company may take the copies by itself (server/pull-backups.mjs); nothing is opened into the company. Going back to a minute is done by the database itself, and it can be undone.
import { isAud } from '../../access-jwt.mjs';
import { COPY_DAYS } from '../../retention.mjs';
import { D1_ID, exportStep, goBack } from '../d1-api.mjs';
import { allApps, oneApp, setting } from '../data.mjs';
import { part } from '../part.mjs';
import { ADMIN } from '../shared.mjs';
import { act, button, esc, field, form, fromZone, head, link, row, rows, section, when } from '../ui.mjs';
import { words } from '../words.mjs';

const T = words({
  title: ['Zálohy', 'Copies of data', 'Datensicherung'], last: ['{at}, uloženo ve vašem cloudu', '{at}, stored in your cloud', '{at}, in Ihrer Cloud gespeichert'], pulled: ['a na vašem serveru', 'and on your server', 'und auf Ihrem Server'], never: ['Zatím žádná. První vznikne v noci.', 'None yet. The first one is made at night.', 'Noch keine. Die erste entsteht in der Nacht.'], noBase: ['Appka si nic neukládá, nebo neznáme její databázi.', 'The app stores nothing, or we do not know its database.', 'Die App speichert nichts, oder wir kennen ihre Datenbank nicht.'],
  back: ['Vrátit data', 'Take data back', 'Daten zurückholen'], base: ['Číslo databáze appky', 'Number of the database of the app', 'Nummer der Datenbank der App'], save: ['Uložit', 'Save', 'Speichern'],
  to: ['Kam se vrátit', 'Where to go back', 'Wohin zurück'], hour: ['O hodinu zpět', 'An hour ago', 'Vor einer Stunde'], morning: ['Dnes ráno', 'This morning', 'Heute Morgen'], yesterday: ['Včera v tuhle dobu', 'Yesterday at this time', 'Gestern um diese Zeit'], own: ['Jiný čas', 'Another time', 'Anderer Zeitpunkt'],
  sure: ['Vrátit data appky {name}?', 'Take the data of {name} back?', 'Daten von {name} zurückholen?'], returns: ['Vrátí se: všechno, jak to bylo {at}', 'Comes back: everything as it was {at}', 'Kommt zurück: alles, wie es war {at}'], goes: ['Zmizí: co lidé v appce udělali potom', 'Goes away: what people did in the app after that', 'Verschwindet: was danach in der App gemacht wurde'], undoNote: ['Dnešní stav si odložíme. Jde to vzít zpět.', 'We keep the present state. It can be undone.', 'Den jetzigen Stand heben wir auf. Es lässt sich rückgängig machen.'], cancel: ['Zpět', 'Back', 'Zurück'],
  done: ['Data jsou zpátky ze {at}.', 'The data are back from {at}.', 'Die Daten sind zurück vom {at}.'], undo: ['Vzít to zpět', 'Undo it', 'Rückgängig machen'],
  notice: ['záloha se nepovedla', 'the copy of data did not work', 'die Sicherung hat nicht geklappt'], noticeNote: ['Zkusíme to znovu příští noc. Poslední dobrá záloha zůstává.', 'We try again next night. The last good copy stays.', 'Wir versuchen es nächste Nacht erneut. Die letzte gute Sicherung bleibt.'], stale: ['firemní server si tři dny nevzal zálohy', 'the server of the company has not taken the copies for three days', 'der Firmenserver hat seit drei Tagen keine Sicherungen geholt'], staleNote: ['V cloudu jsou v pořádku. Zkontrolujte, že server běží.', 'They are fine in the cloud. Check that the server runs.', 'In der Cloud sind sie in Ordnung. Prüfen Sie, ob der Server läuft.'], returned: ['má data vrácená v čase', 'has its data taken back in time', 'hat zurückgeholte Daten'], returnedNote: ['Udělal to správce. Jde to vzít zpět na stránce appky.', 'An administrator did it. It can be undone on the page of the app.', 'Ein Administrator hat das gemacht. Es lässt sich auf der Seite der App rückgängig machen.'],
  'e-setup': ['Zálohy ještě nejsou nastavené. Postup je v README.', 'Copies of data are not set up yet. The README says how.', 'Die Sicherung ist noch nicht eingerichtet. Wie, steht im README.'], 'e-key': ['Cloudflare odmítl klíč pro zálohy. Vytvořte nový podle README.', 'Cloudflare refused the key for copies. Make a new one by the README.', 'Cloudflare hat den Schlüssel für die Sicherung abgelehnt. Erstellen Sie laut README einen neuen.'], 'e-away': ['Teď se to nepovedlo, data zůstala, jak jsou. Zkuste to za chvíli.', 'It did not work now, the data stayed as they are. Try again in a moment.', 'Es hat gerade nicht geklappt, die Daten bleiben unverändert. Versuchen Sie es gleich noch einmal.'], 'e-time': ['Tak daleko se vrátit nejde. Vyberte čas v posledních {days} dnech.', 'It is not possible to go back that far. Choose a time in the last {days} days.', 'So weit zurück geht es nicht. Wählen Sie einen Zeitpunkt der letzten {days} Tage.'],
  'e-base': ['Tahle databáze patří správě firmy nebo jiné appce.', 'This database belongs to the administration or to another app.', 'Diese Datenbank gehört der Verwaltung oder einer anderen App.'],
  'e-plan': ['Cloudflare tak daleko nevrátil, data zůstala, jak jsou. Na bezplatném tarifu jde jen posledních 7 dní.', 'Cloudflare did not go back that far, the data stayed as they are. On the free plan only the last 7 days are possible.', 'Cloudflare ging nicht so weit zurück, die Daten bleiben unverändert. Im kostenlosen Tarif gehen nur die letzten 7 Tage.'],
  storage: ['Úložiště záloh', 'Storage of the copies', 'Speicher der Sicherungen'], storageOn: ['Každou noc, drží se {n} dní. Dřív je může smazat ten, kdo spravuje váš účet Cloudflare.', 'Every night, kept for {n} days. Whoever manages your Cloudflare account can delete them earlier.', 'Jede Nacht, {n} Tage aufbewahrt. Wer Ihr Cloudflare-Konto verwaltet, kann sie früher löschen.'], storageOpen: ['Každou noc. Jestli a kdy se staré smažou, odtud nevíme, zkontrolujte pravidlo mazání u úložiště v Cloudflare.', 'Every night. We cannot tell from here whether and when old ones are deleted, check the deletion rule of the storage in Cloudflare.', 'Jede Nacht. Ob und wann alte gelöscht werden, sehen wir von hier nicht, prüfen Sie die Löschregel des Speichers in Cloudflare.'], storageOff: ['Zálohy ještě nejsou nastavené, postup je v README. Vrátit data o pár dní zpět jde i bez nich.', 'Copies are not set up yet, the README says how. Going back a few days works even without them.', 'Die Sicherung ist noch nicht eingerichtet, wie, steht im README. Ein paar Tage zurück geht auch ohne sie.'],
});
export const DAYS_BACK = 30, DAYS_FREE = 7, STALE_DAYS = 3; // the free plan of Cloudflare keeps the history of a database only for a week
const IN_MEMORY = 60 * 1024 * 1024;
const HOUR = 3_600_000, NIGHT = { from: 1, to: 5 }; // hours in Prague when nobody works
const hourIn = (ms, zone) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(new Date(ms)));
const iso = (ms) => new Date(ms).toISOString();
const hex = async (b) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');

/** Who has a database: every app that said so, and the office itself (its list of people, library and settings). */
async function owners(ctx) {
  const levels = new Map((await allApps(ctx.db)).map((a) => [a.aud, a.level]));
  const list = (await ctx.db.prepare('SELECT aud, id FROM databases').all()).results.filter((r) => r.id !== ctx.env.OFFICE_D1).map((r) => ({ ...r, level: levels.get(r.aud) ?? 'normal' }));
  return ctx.env.OFFICE_D1 ? [...list, { aud: null, id: ctx.env.OFFICE_D1, level: 'normal' }] : list;
}
/** Does the storage really delete old copies? `office setup` writes it down only when the rule is there. */
export const copiesEnd = async (db) => await setting(db, 'copies_days') === COPY_DAYS;
const lastOf = (db, aud, state) => db.prepare('SELECT * FROM backups WHERE aud IS ? AND (? IS NULL OR state = ?) ORDER BY id DESC LIMIT 1').bind(aud, state ?? null, state ?? null).first();

/** Copies at night: starts one database at a time (a database waits while it is copied), goes on every five minutes. */
async function round(ctx) {
  const { env, db, now } = ctx;
  if (!env.BACKUPS || !env.CF_DATA) return;
  const zone = (await setting(db, 'hours'))?.zone ?? 'Europe/Prague', hour = hourIn(now, zone), night = hour >= NIGHT.from && hour < NIGHT.to;
  const list = await owners(ctx), running = await db.prepare("SELECT * FROM backups WHERE state = 'running' ORDER BY id LIMIT 1").first();
  if (running) return void await step(ctx, running, list.find((o) => o.aud === running.aud)?.id);
  if (!night) return;
  for (const o of list) {
    const last = await lastOf(db, o.aud), age = last ? now - Date.parse(last.at) : Infinity;
    if (age < (o.level === 'tool' ? 6.5 * 24 : 20) * HOUR) continue;
    await db.prepare("INSERT INTO backups (aud, at, state) VALUES (?, ?, 'running')").bind(o.aud, iso(now)).run();
    return void await step(ctx, await lastOf(db, o.aud, 'running'), o.id);
  }
  await db.prepare("DELETE FROM backups WHERE at < ? AND state <> 'running'").bind(iso(now - COPY_DAYS * 24 * HOUR)).run();
}
async function step(ctx, row, id) {
  const { db, env, now } = ctx;
  const failed = async () => { await db.batch([db.prepare("UPDATE backups SET state = 'failed' WHERE id = ?").bind(row.id), db.prepare("INSERT INTO notices (at, aud, kind, urgent) VALUES (?, ?, 'backup-failed', 0)").bind(iso(now), row.aud)]); };
  if (!id || now - Date.parse(row.at) > 2 * HOUR) return failed();
  try {
    const got = await exportStep(ctx, id, row.mark);
    if (got.failed) return failed();
    if (!got.url) return void await db.prepare('UPDATE backups SET mark = ? WHERE id = ?').bind(got.mark, row.id).run();
    const file = await ctx.fetch(got.url), length = Number(file.headers.get('Content-Length') ?? 0), key = `${row.aud ?? 'office'}/${row.at.slice(0, 10)}-${row.id}.sql`;
    if (!file.ok) return failed();
    let size = length, sha = '';
    if (length > IN_MEMORY) await env.BACKUPS.put(key, file.body); // too big to hold: it flows through, the storage checks it
    else {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!bytes.length) return failed(); // an empty copy is no copy
      size = bytes.length; sha = await hex(bytes);
      await env.BACKUPS.put(key, bytes, { customMetadata: { sha256: sha } });
    }
    await db.prepare("UPDATE backups SET state = 'ok', key = ?, size = ?, sha256 = ? WHERE id = ?").bind(key, size, sha, row.id).run();
  } catch (e) { if (e.why === 'setup' || e.why === 'key') return failed(); throw e; } // anything else is tried again in five minutes
}
/** The server of the company once took copies and now a copy waits for it longer than three days: said once in three days. A week without anything new to take is no fault of the server. */
async function stale(ctx) {
  const waits = await ctx.db.prepare("SELECT MIN(at) AS at FROM backups WHERE state = 'ok' AND aud IS NOT NULL AND pulled_at IS NULL AND id > (SELECT MIN(id) FROM backups WHERE pulled_at IS NOT NULL)").first();
  if (!waits?.at || ctx.now - Date.parse(waits.at) < STALE_DAYS * 24 * HOUR) return;
  if (!(await ctx.db.prepare("SELECT 1 AS yes FROM notices WHERE kind = 'backup-stale' AND at > ?").bind(iso(ctx.now - STALE_DAYS * 24 * HOUR)).first())) await ctx.db.prepare("INSERT INTO notices (at, kind, urgent) VALUES (?, 'backup-stale', 0)").bind(iso(ctx.now)).run();
}

// ---- What the administration asks the core for (core.mjs, ForAdmin). The key never leaves the core.
/** @returns {Promise<{ ok: true }|{ error: string }>} */
export async function restore(ctx, { aud, to, actor }) {
  const base = await ctx.db.prepare('SELECT id FROM databases WHERE aud = ?').bind(String(aud)).first();
  const admin = await ctx.db.prepare("SELECT 1 AS yes FROM people WHERE email = ? AND role = 'admin'").bind(String(actor)).first(), at = Date.parse(to);
  if (!base || base.id === ctx.env.OFFICE_D1 || !admin) return { error: 'setup' };
  if (!(at <= ctx.now) || at < ctx.now - DAYS_BACK * 24 * HOUR) return { error: 'time' };
  try {
    const before = await goBack(ctx, base.id, iso(at));
    await ctx.db.batch([ctx.db.prepare('INSERT INTO returns (aud, at, actor, to_time, before) VALUES (?, ?, ?, ?, ?)').bind(aud, iso(ctx.now), actor, iso(at), before),
      ctx.db.prepare("INSERT INTO history (at, actor, action, app) SELECT ?, ?, 'data-back', name FROM apps WHERE aud = ?").bind(iso(ctx.now), actor, aud), ctx.db.prepare("INSERT INTO notices (at, aud, kind, urgent) VALUES (?, ?, 'data-back', 1)").bind(iso(ctx.now), aud)]);
    return { ok: true };
  } catch (e) { if (e.name === 'CloudflareApi') return { error: e.why === 'id' ? 'setup' : e.why === 'away' && at < ctx.now - DAYS_FREE * 24 * HOUR ? 'plan' : e.why }; throw e; }
}
export async function undo(ctx, { id, actor }) {
  const row = await ctx.db.prepare("SELECT r.*, d.id AS base FROM returns r JOIN databases d ON d.aud = r.aud WHERE r.id = ? AND r.undone_at IS NULL AND EXISTS (SELECT 1 FROM people WHERE email = ? AND role = 'admin')").bind(Number(id), String(actor)).first();
  if (!row) return { error: 'setup' };
  try { await goBack(ctx, row.base, row.before); } catch (e) { if (e.name === 'CloudflareApi') return { error: e.why }; throw e; }
  await ctx.db.batch([ctx.db.prepare('UPDATE returns SET undone_at = ? WHERE id = ?').bind(iso(ctx.now), row.id), ctx.db.prepare("INSERT INTO history (at, actor, action, app) SELECT ?, ?, 'data-undo', name FROM apps WHERE aud = ?").bind(iso(ctx.now), actor, row.aud)]);
  return { ok: true };
}

// ---- Pages
async function onApp(ctx, app) {
  const t = T(ctx.lang), base = await ctx.db.prepare('SELECT id FROM databases WHERE aud = ?').bind(app.aud).first(), last = await lastOf(ctx.db, app.aud, 'ok'), ret = await ctx.db.prepare('SELECT * FROM returns WHERE aud = ? AND undone_at IS NULL AND at > ? ORDER BY id DESC LIMIT 1').bind(app.aud, iso(ctx.now - 7 * 24 * HOUR)).first();
  const note = !base ? t('noBase') : last ? `${t('last', { at: when(last.at, ctx.lang) })}${last.pulled_at ? ` ${t('pulled')}` : ''}` : t('never');
  return rows([row(t('title'), note, base ? link(`/data-back?id=${app.aud}`, t('back')) : '')])
    + (ret ? `<div class="wait"><p>${esc(t('done', { at: when(ret.to_time, ctx.lang) }))}</p>${act('data-undo', { id: ret.id }, t('undo'))}</div>` : '')
    + `<details><summary>${esc(t('base'))}</summary>${form('data-base', { aud: app.aud }, field(t('base'), 'base', { value: base?.id ?? '', max: 36 }) + button(t('save')))}</details>`;
}
async function backPage(ctx) {
  const { url, lang, now } = ctx, t = T(lang), aud = url.searchParams.get('id'), app = isAud(aud) ? await oneApp(ctx.db, aud) : null;
  if (!app) return null;
  const asked = url.searchParams.get('to') ?? '', zone = 'Europe/Prague', to = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(asked) ? fromZone(asked, zone) : Date.parse(asked); // the field of the form has no zone: people mean their own time
  if (Number.isFinite(to)) return { title: t('back'), body: head(t('sure', { name: app.name }), t('undoNote')) + rows([row(t('returns', { at: when(iso(to), lang) }), ''), row(t('goes'), '')]) + `<div class="buttons">${act('data-back', { aud, to: iso(to) }, t('back'), { main: true })}${link(`/data-back?id=${aud}`, t('cancel'))}</div>` };
  const morning = fromZone(`${new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short' }).format(new Date(now))}T06:00`, zone);
  const times = [['hour', now - HOUR], ...(morning < now ? [['morning', morning]] : []), ['yesterday', now - 24 * HOUR]];
  return { title: t('back'), body: head(t('to'), app.name) + `<div class="buttons">${times.map(([k, at]) => link(`/data-back?id=${aud}&to=${iso(at)}`, `${t(k)} (${when(iso(at), lang)})`)).join('')}</div><form method="get" class="stack"><input type="hidden" name="id" value="${aud}"><label>${esc(t('own'))}<input type="datetime-local" name="to" required></label>${button(t('back'))}</form>` };
}
const saidBy = (lang, r, back) => (r?.ok ? { go: back } : T(lang)(`e-${['setup', 'key', 'time', 'plan'].includes(r?.error) ? r.error : 'away'}`, { days: DAYS_BACK }));
const actions = {
  'data-base': { run: async ({ db, me, env, lang }, f) => {
    const id = String(f.get('base') ?? '').trim().toLowerCase();
    if (!isAud(f.get('aud')) || (id && !D1_ID.test(id))) return 'invalid';
    if (id && (id === env.OFFICE_D1 || await db.prepare('SELECT 1 AS yes FROM databases WHERE id = ? AND aud <> ?').bind(id, f.get('aud')).first())) return T(lang)('e-base'); // the list of people never belongs to an app: its copy would leave the cloud
    await db.batch([db.prepare(`DELETE FROM databases WHERE aud = ? AND ${ADMIN}`).bind(f.get('aud'), me), ...(id ? [db.prepare(`INSERT INTO databases (aud, id) SELECT ?, ? WHERE ${ADMIN}`).bind(f.get('aud'), id, me)] : [])]);
    return null;
  } },
  'data-back': { run: async (ctx, f) => (isAud(f.get('aud')) && ctx.env.CORE ? saidBy(ctx.lang, await ctx.env.CORE.restore({ aud: f.get('aud'), to: String(f.get('to')), actor: ctx.me }), `/app?id=${f.get('aud')}`) : T(ctx.lang)('e-setup')) },
  'data-undo': { run: async (ctx, f) => { const row1 = /^\d{1,12}$/.test(f.get('id')) && await ctx.db.prepare('SELECT aud FROM returns WHERE id = ?').bind(Number(f.get('id'))).first(); return row1 && ctx.env.CORE ? saidBy(ctx.lang, await ctx.env.CORE.undo({ id: Number(f.get('id')), actor: ctx.me }), `/app?id=${row1.aud}`) : T(ctx.lang)('e-setup'); } },
};
const SAYS = { 'backup-failed': ['notice', 'noticeNote'], 'backup-stale': ['stale', 'staleNote'], 'data-back': ['returned', 'returnedNote'] };

/** The copies the server of the company has not taken yet (admin.mjs lets only its machine sign-in here). The copy of the office stays in the cloud: the key that lets people into the apps is in it. */
/** Not the copy of the office itself (`aud` empty): it holds the key that opens every app, so it never leaves the cloud. */
export const toPull = async (db) => (await db.prepare("SELECT id, key, size, sha256, at FROM backups WHERE state = 'ok' AND pulled_at IS NULL AND aud IS NOT NULL ORDER BY id LIMIT 50").all()).results;
export const markPulled = (db, id) => db.prepare('UPDATE backups SET pulled_at = ? WHERE id = ? AND pulled_at IS NULL').bind(new Date().toISOString(), id).run();

export const backups = part({
  id: 'backups', pages: { '/data-back': backPage }, actions, onApp,
  settings: async (ctx) => { const t = T(ctx.lang), any = await ctx.db.prepare("SELECT 1 AS yes FROM backups WHERE state = 'ok' LIMIT 1").first(); return section(t('storage'), `<p>${esc(t(!any ? 'storageOff' : await copiesEnd(ctx.db) ? 'storageOn' : 'storageOpen', { n: COPY_DAYS }))}</p>`); },
  says: (n, lang) => (Object.hasOwn(SAYS, n.kind) ? { title: T(lang)(SAYS[n.kind][0]), note: T(lang)(SAYS[n.kind][1]) } : null),
  jobs: [{ id: 'backups', every: 5, run: round }, { id: 'backups-stale', every: 720, run: stale }],
});
