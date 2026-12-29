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
  done: ['Data jsou zpátky ze {at}.', 'The data are back from {at}.', 'Die Daten sind zurück vom {at}.'], undo: ['Vzít to zpět', 'Undo it', 'Rückgängig machen'], reopen: ['Otevřít stránku appky znovu', 'Open the page of the app again', 'Seite der App neu öffnen'],
  notice: ['záloha se nepovedla', 'the copy of data did not work', 'die Sicherung hat nicht geklappt'], noticeNote: ['Zkusíme to znovu příští noc. Poslední dobrá záloha zůstává.', 'We try again next night. The last good copy stays.', 'Wir versuchen es nächste Nacht erneut. Die letzte gute Sicherung bleibt.'], stale: ['firemní server si tři dny nevzal zálohy', 'the server of the company has not taken the copies for three days', 'der Firmenserver hat seit drei Tagen keine Sicherungen geholt'], staleNote: ['V cloudu jsou v pořádku. Zkontrolujte, že server běží.', 'They are fine in the cloud. Check that the server runs.', 'In der Cloud sind sie in Ordnung. Prüfen Sie, ob der Server läuft.'], returned: ['má data vrácená v čase', 'has its data taken back in time', 'hat zurückgeholte Daten'], returnedNote: ['Udělal to správce. Jde to vzít zpět na stránce appky.', 'An administrator did it. It can be undone on the page of the app.', 'Ein Administrator hat das gemacht. Es lässt sich auf der Seite der App rückgängig machen.'],
  'e-setup': ['Zálohy ještě nejsou nastavené. Postup je v README.', 'Copies of data are not set up yet. The README says how.', 'Die Sicherung ist noch nicht eingerichtet. Wie, steht im README.'], 'e-key': ['Cloudflare odmítl klíč pro zálohy. Vytvořte nový podle README.', 'Cloudflare refused the key for copies. Make a new one by the README.', 'Cloudflare hat den Schlüssel für die Sicherung abgelehnt. Erstellen Sie laut README einen neuen.'], 'e-away': ['Teď se to nepovedlo, data zůstala, jak jsou. Zkuste to za chvíli.', 'It did not work now, the data stayed as they are. Try again in a moment.', 'Es hat gerade nicht geklappt, die Daten bleiben unverändert. Versuchen Sie es gleich noch einmal.'], 'e-time': ['Tak daleko se vrátit nejde. Vyberte čas v posledních {days} dnech.', 'It is not possible to go back that far. Choose a time in the last {days} days.', 'So weit zurück geht es nicht. Wählen Sie einen Zeitpunkt der letzten {days} Tage.'],
  'e-unsure': ['Cloudflare neodpověděl a nevíme, jestli se data vrátila. Podívejte se do appky. Za {n} minut půjde na stránce appky vzít to zpět.', 'Cloudflare did not answer and we do not know whether the data came back. Look into the app. In {n} minutes it can be undone on the page of the app.', 'Cloudflare hat nicht geantwortet, und wir wissen nicht, ob die Daten zurück sind. Sehen Sie in der App nach. In {n} Minuten lässt es sich auf der Seite der App rückgängig machen.'],
  'e-unsaved': ['Data jsou vrácená, jen se to nepodařilo zapsat. Nevracejte je znovu. Za {n} minut půjde na stránce appky vzít to zpět.', 'The data are back, only writing it down did not work. Do not take them back again. In {n} minutes it can be undone on the page of the app.', 'Die Daten sind zurück, nur das Aufschreiben hat nicht geklappt. Holen Sie sie nicht noch einmal zurück. In {n} Minuten lässt es sich auf der Seite der App rückgängig machen.'],
  'e-undo-unsure': ['Cloudflare neodpověděl a nevíme, jestli se vrácení dat zrušilo. Podívejte se do appky, než to zkusíte znovu.', 'Cloudflare did not answer and we do not know whether it was undone. Look into the app before you try again.', 'Cloudflare hat nicht geantwortet, und wir wissen nicht, ob es rückgängig gemacht wurde. Sehen Sie in der App nach, bevor Sie es noch einmal versuchen.'],
  'e-undo-unsaved': ['Je to vzaté zpět, jen se to nepodařilo zapsat. Nedělejte to znovu, zmizelo by, co lidé v appce udělali potom.', 'It is undone, only writing it down did not work. Do not do it again, what people did in the app after that would go away.', 'Es ist rückgängig gemacht, nur das Aufschreiben hat nicht geklappt. Tun Sie es nicht noch einmal, sonst verschwindet, was danach in der App gemacht wurde.'],
  'e-moved': ['S daty téhle appky se od otevření stránky už něco dělalo, proto se teď nic nestalo. Podívejte se, jak na tom jsou.', 'Something has been done with the data of this app since the page was opened, so nothing happened now. Look at how they are.', 'Mit den Daten dieser App wurde seit dem Öffnen der Seite schon etwas gemacht, deshalb ist jetzt nichts passiert. Sehen Sie nach, wie es um sie steht.'],
  going: ['Data se právě vracejí do stavu {at}.', 'The data are going back to {at} right now.', 'Die Daten werden gerade auf den Stand {at} zurückgeholt.'], undoing: ['Vrácení dat se právě bere zpět.', 'It is being undone right now.', 'Es wird gerade rückgängig gemacht.'],
  unsure: ['Data se měla vrátit do stavu {at}, ale nevíme, jestli se to povedlo. Podívejte se do appky. „Vzít to zpět“ vrátí data, jak byla {before}.', 'The data were to go back to {at}, but we do not know whether it worked. Look into the app. "Undo it" brings the data as they were {before}.', 'Die Daten sollten auf den Stand {at} zurück, aber wir wissen nicht, ob es geklappt hat. Sehen Sie in der App nach. „Rückgängig machen“ holt die Daten, wie sie {before} waren.'],
  unsureUndo: ['Vrácení dat do stavu {at} už někdo {held} bral zpět, ale nevíme, jestli se to povedlo. Podívejte se do appky. Když to uděláte znovu, zmizí, co lidé v appce udělali potom.', 'Somebody began to undo the return to {at} on {held}, but we do not know whether it worked. Look into the app. If you do it again, what people did in the app after that goes away.', 'Das Zurückholen auf den Stand {at} wollte {held} schon jemand rückgängig machen, aber wir wissen nicht, ob es geklappt hat. Sehen Sie in der App nach. Wenn Sie es noch einmal tun, verschwindet, was danach in der App gemacht wurde.'],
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
    // `mark` led through the export; from now on it says which database this is a copy of (data.mjs asks before an app with sensitive data starts)
    await db.prepare("UPDATE backups SET state = 'ok', mark = ?, key = ?, size = ?, sha256 = ? WHERE id = ?").bind(id, key, size, sha, row.id).run();
  } catch (e) { if (e.why === 'setup' || e.why === 'key') return failed(); throw e; } // anything else is tried again in five minutes
}
/** The server of the company once took copies and now a copy waits for it longer than three days: said once in three days. A week without anything new to take is no fault of the server. */
async function stale(ctx) {
  const waits = await ctx.db.prepare("SELECT MIN(at) AS at FROM backups WHERE state = 'ok' AND aud IS NOT NULL AND pulled_at IS NULL AND id > (SELECT MIN(id) FROM backups WHERE pulled_at IS NOT NULL)").first();
  if (!waits?.at || ctx.now - Date.parse(waits.at) < STALE_DAYS * 24 * HOUR) return;
  if (!(await ctx.db.prepare("SELECT 1 AS yes FROM notices WHERE kind = 'backup-stale' AND at > ?").bind(iso(ctx.now - STALE_DAYS * 24 * HOUR)).first())) await ctx.db.prepare("INSERT INTO notices (at, kind, urgent) VALUES (?, 'backup-stale', 0)").bind(iso(ctx.now)).run();
}

// ---- What the administration asks the core for (core.mjs, ForAdmin). The key never leaves the core.
export const HOLD = 5 * 60_000; // Cloudflare is given half a minute to answer; whoever has not written the end down in this time never will
const some = (r) => (r.meta?.changes ?? r.changes) > 0;
const RIGHT = ADMIN.replace('?', '?1');
/** What has happened with the data of an app so far: a page opened before another return or before an undo shows another one. */
const SEEN = "SELECT COALESCE(MAX(id), 0) || ':' || COUNT(undone_at) || ':' || COALESCE(MAX(held_at), '') AS seen FROM returns WHERE aud =";
const seenOf = async (db, aud) => (await db.prepare(`${SEEN} ?`).bind(aud).first()).seen;
/** Nobody works with the data of the app `r.aud` right now; ?2 = the end of the time a row is held. */
const isFree = (aud) => `NOT EXISTS (SELECT 1 FROM returns o WHERE o.aud = ${aud} AND ((o.state = 'going' AND o.at > ?2) OR (o.undone_at IS NULL AND o.held_at > ?2)))`;
/** The end is written down, on a second try when the first one fails. @returns {Promise<boolean>} */
async function written(db, list) {
  for (let i = 0; i < 2; i += 1) try { await db.batch(list()); return true; } catch (e) { console.log(JSON.stringify({ event: 'return-unwritten', error: String(e?.name) })); }
  return false;
}
/** What Cloudflare said to a change: `{ mark }`, or `{ why }`; `unsure` = it may have been done. */
const asked = async (work) => { try { return { mark: await work() }; } catch (e) { return { why: e.name === 'CloudflareApi' ? e.why : 'unsure' }; } };

/** Whatever falls before Cloudflare is asked changes nothing, and it is said so; after that nothing here throws (`asked`, `written`). */
const calm = (run) => async (ctx, what) => { try { return await run(ctx, what); } catch (e) { console.log(JSON.stringify({ event: 'return-not-begun', error: String(e?.name) })); return { error: 'away' }; } };

/** `seen` = what the page showed (`seenOf`); a page that does not say it is an old one. The row is there before Cloudflare is asked, with the time as the way back, so whatever falls after that the way back stays. @returns {Promise<{ ok: true }|{ error: string }>} */
export const restore = calm(async (ctx, { aud, to, actor, seen = '' }) => {
  const { db } = ctx, base = await db.prepare('SELECT id FROM databases WHERE aud = ?').bind(String(aud)).first();
  const admin = await db.prepare("SELECT 1 AS yes FROM people WHERE email = ? AND role = 'admin'").bind(String(actor)).first(), at = Date.parse(to), start = Date.now(), began = iso(start);
  if (!base || base.id === ctx.env.OFFICE_D1 || !admin) return { error: 'setup' };
  if (!(at <= ctx.now) || at < ctx.now - DAYS_BACK * 24 * HOUR) return { error: 'time' };
  const row = await db.prepare(`INSERT INTO returns (aud, at, actor, to_time, before, state) SELECT ?3, ?4, ?1, ?5, ?4, 'going' WHERE ${RIGHT} AND ${isFree('?3')}
    AND ?6 = (${SEEN} ?3) RETURNING id`).bind(actor, iso(start - HOLD), aud, began, iso(at), seen).first();
  if (!row) return { error: 'moved' };
  const { mark, why } = await asked(() => goBack(ctx, base.id, iso(at)));
  if (why === 'unsure') return { error: 'unsure' };
  if (why) {
    await written(db, () => [db.prepare('DELETE FROM returns WHERE id = ?').bind(row.id)]); // nothing happened, so there is nothing to undo
    return { error: why === 'id' ? 'setup' : why === 'away' && at < ctx.now - DAYS_FREE * 24 * HOUR ? 'plan' : why };
  }
  return await written(db, () => [db.prepare("UPDATE returns SET state = 'done', before = COALESCE(?, before) WHERE id = ?").bind(mark, row.id),
    db.prepare("INSERT INTO history (at, actor, action, app) SELECT ?, ?, 'data-back', name FROM apps WHERE aud = ?").bind(began, actor, aud), db.prepare("INSERT INTO notices (at, aud, kind, urgent) VALUES (?, ?, 'data-back', 1)").bind(began, aud)]) ? { ok: true } : { error: 'unsaved' };
});
/** `held` = the try before this one the page told about ('' = none): a page that does not know of it never does the same thing twice. */
export const undo = calm(async (ctx, { id, actor, held = '' }) => {
  const { db } = ctx, start = Date.now(), began = iso(start), known = await db.prepare(`SELECT r.aud, r.before, d.id AS base FROM returns r JOIN databases d ON d.aud = r.aud WHERE r.id = ?2 AND ${RIGHT}`).bind(String(actor), Number(id)).first();
  if (!known) return { error: 'setup' };
  // Taken first, by one of them only: the database goes back once, or what people did between the two would be gone.
  const mine = await db.prepare(`UPDATE returns SET held_at = ?4 WHERE id = ?3 AND undone_at IS NULL AND COALESCE(held_at, '') = ?5 AND ${isFree('returns.aud')} AND NOT EXISTS (SELECT 1 FROM returns n WHERE n.aud = returns.aud AND n.id > returns.id AND n.undone_at IS NULL) AND ${RIGHT}`).bind(String(actor), iso(start - HOLD), Number(id), began, String(held)).run();
  if (!some(mine)) return { error: 'moved' };
  const { why } = await asked(() => goBack(ctx, known.base, known.before));
  if (why === 'unsure') return { error: 'undo-unsure' };
  if (why) { await written(db, () => [db.prepare('UPDATE returns SET held_at = ? WHERE id = ? AND held_at = ?').bind(held || null, Number(id), began)]); return { error: why === 'id' ? 'setup' : why }; }
  return await written(db, () => [db.prepare("UPDATE returns SET undone_at = ?, state = 'done' WHERE id = ?").bind(began, Number(id)), db.prepare("INSERT INTO history (at, actor, action, app) SELECT ?, ?, 'data-undo', name FROM apps WHERE aud = ?").bind(began, actor, known.aud)]) ? { ok: true } : { error: 'undo-unsaved' };
});

// ---- Pages
const lastReturn = (ctx, aud) => ctx.db.prepare('SELECT * FROM returns WHERE aud = ? AND undone_at IS NULL AND at > ? ORDER BY id DESC LIMIT 1').bind(aud, iso(ctx.now - 7 * 24 * HOUR)).first();
/** Does somebody work with the data right now, as far as a page can tell? (`isFree` decides.) */
const isBusy = (r, now) => { const at = r.held_at ?? (r.state === 'going' ? r.at : null); return at !== null && now - Date.parse(at) < HOLD; };
/** The last return of an app: done, still going, or nobody knows. The way back is offered when nobody works with the data. After an undo that was refused or is not sure no page offers it: the button would belong to an older return, only a page opened again (`reopen`) has it. */
function returned({ lang, now, moved }, t, r) {
  const say = (at) => when(at, lang), isGoing = r.state === 'going';
  if (isBusy(r, now)) return `<div class="wait"><p>${esc(r.held_at ? t('undoing') : t('going', { at: say(r.to_time) }))}</p></div>`;
  const said = r.held_at ? t('unsureUndo', { at: say(r.to_time), held: say(r.held_at) }) : isGoing ? t('unsure', { at: say(r.to_time), before: say(r.at) }) : t('done', { at: say(r.to_time) });
  return `<div class="wait"><p>${esc(said)}</p>${moved === 'undo' ? '' : act('data-undo', { id: r.id, held: r.held_at ?? '' }, t('undo'))}</div>`;
}
const reopen = (ctx, aud) => `<div class="buttons">${link(`/app?id=${aud}`, T(ctx.lang)('reopen'))}</div>`;
async function onApp(ctx, app) {
  const t = T(ctx.lang), base = await ctx.db.prepare('SELECT id FROM databases WHERE aud = ?').bind(app.aud).first(), last = await lastOf(ctx.db, app.aud, 'ok'), ret = await lastReturn(ctx, app.aud);
  const note = !base ? t('noBase') : last ? `${t('last', { at: when(last.at, ctx.lang) })}${last.pulled_at ? ` ${t('pulled')}` : ''}` : t('never');
  return rows([row(t('title'), note, base ? link(`/data-back?id=${app.aud}`, t('back')) : '')])
    + (ret ? returned(ctx, t, ret) : '')
    + (ctx.moved === 'undo' ? reopen(ctx, app.aud) : '')
    + `<details><summary>${esc(t('base'))}</summary>${form('data-base', { aud: app.aud }, field(t('base'), 'base', { value: base?.id ?? '', max: 36 }) + button(t('save')))}</details>`;
}
async function backPage(ctx) {
  const { url, lang, now } = ctx, t = T(lang), aud = url.searchParams.get('id'), app = isAud(aud) ? await oneApp(ctx.db, aud) : null;
  if (!app) return null;
  const ret = await lastReturn(ctx, aud), state = ret ? returned(ctx, t, ret) : '';
  if (ctx.moved) return { title: t('back'), body: head(t('back'), app.name) + state + (ctx.moved === 'undo' ? reopen(ctx, aud) : `<div class="buttons">${link(`/app?id=${aud}`, t('cancel'))}</div>`) }; // never the same button once more: it would go back a second time
  const asked = url.searchParams.get('to') ?? '', zone = 'Europe/Prague', to = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(asked) ? fromZone(asked, zone) : Date.parse(asked); // the field of the form has no zone: people mean their own time
  if (Number.isFinite(to)) return { title: t('back'), body: head(t('sure', { name: app.name }), t('undoNote')) + state + rows([row(t('returns', { at: when(iso(to), lang) }), ''), row(t('goes'), '')]) + `<div class="buttons">${ret && isBusy(ret, now) ? '' : act('data-back', { aud, to: iso(to), seen: await seenOf(ctx.db, aud) }, t('back'), { main: true })}${link(`/data-back?id=${aud}`, t('cancel'))}</div>` };
  const morning = fromZone(`${new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short' }).format(new Date(now))}T06:00`, zone);
  const times = [['hour', now - HOUR], ...(morning < now ? [['morning', morning]] : []), ['yesterday', now - 24 * HOUR]];
  return { title: t('back'), body: head(t('to'), app.name) + `<div class="buttons">${times.map(([k, at]) => link(`/data-back?id=${aud}&to=${iso(at)}`, `${t(k)} (${when(iso(at), lang)})`)).join('')}</div><form method="get" class="stack"><input type="hidden" name="id" value="${aud}"><label>${esc(t('own'))}<input type="datetime-local" name="to" required></label>${button(t('back'))}</form>` };
}
const PLAIN = ['setup', 'key', 'time', 'plan'], NOW = ['moved', 'unsure', 'unsaved', 'undo-unsure', 'undo-unsaved']; // after these the page shows what holds now
/** Asks the core and says what it said. A core that fell in the middle may have done it: `lost` = what to say then. */
async function byCore(ctx, ask, back, lost) {
  const r = await ask().catch((e) => { console.log(JSON.stringify({ event: 'return-lost', error: String(e?.name) })); return { error: lost }; }), t = T(ctx.lang);
  if (r?.ok) return { go: back };
  if (NOW.includes(r?.error)) { ctx.moved = lost === 'undo-unsure' ? 'undo' : 'back'; return { stale: t(`e-${r.error}`, { n: HOLD / 60_000 }) }; } // `moved` = what was refused or is not sure, for the pages
  return t(`e-${PLAIN.includes(r?.error) ? r.error : 'away'}`, { days: DAYS_BACK });
}
const actions = {
  'data-base': { run: async ({ db, me, env, lang }, f) => {
    const id = String(f.get('base') ?? '').trim().toLowerCase();
    if (!isAud(f.get('aud')) || (id && !D1_ID.test(id))) return 'invalid';
    if (id && (id === env.OFFICE_D1 || await db.prepare('SELECT 1 AS yes FROM databases WHERE id = ? AND aud <> ?').bind(id, f.get('aud')).first())) return T(lang)('e-base'); // the list of people never belongs to an app: its copy would leave the cloud
    const aud = f.get('aud'), other = "COALESCE((SELECT id FROM databases WHERE aud = ?1), '') <> ?2"; // saved again as it was = nothing happened
    await db.batch([
      db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?4, ?3, ?5, name FROM apps WHERE aud = ?1 AND ${other} AND ${ADMIN.replace('?', '?3')}`).bind(aud, id, me, iso(Date.now()), id ? 'base-set' : 'base-gone'),
      db.prepare(`DELETE FROM backups WHERE aud = ?1 AND state = 'running' AND ${other} AND ${ADMIN.replace('?', '?3')}`).bind(aud, id, me), // half a copy of the old database never becomes one of the new
      db.prepare(`DELETE FROM databases WHERE aud = ? AND ${ADMIN}`).bind(aud, me),
      ...(id ? [db.prepare(`INSERT INTO databases (aud, id) SELECT ?, ? WHERE ${ADMIN}`).bind(aud, id, me)] : []),
    ]);
    return null;
  } },
  'data-back': { run: async (ctx, f) => (isAud(f.get('aud')) && ctx.env.CORE ? byCore(ctx, async () => ctx.env.CORE.restore({ aud: f.get('aud'), to: String(f.get('to')), actor: ctx.me, seen: f.get('seen') }), `/app?id=${f.get('aud')}`, 'unsure') : T(ctx.lang)('e-setup')) },
  'data-undo': { run: async (ctx, f) => { const row1 = /^\d{1,12}$/.test(f.get('id')) && await ctx.db.prepare('SELECT aud FROM returns WHERE id = ?').bind(Number(f.get('id'))).first(); return row1 && ctx.env.CORE ? byCore(ctx, async () => ctx.env.CORE.undo({ id: Number(f.get('id')), actor: ctx.me, held: String(f.get('held') ?? '') }), `/app?id=${row1.aud}`, 'undo-unsure') : T(ctx.lang)('e-setup'); } },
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
