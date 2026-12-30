// Watching the apps (T103b, #1203). A plain program opens the app, no AI, so it costs no tokens. How often depends on how important the app is; every app is checked after a change.
// "Not known" is a state of its own and never looks like "works". The administrator hears about every repair of a published app, whatever its importance.
import { allApps, saveSetting, setting } from '../data.mjs';
import { mailTo, oneLine } from '../mail.mjs';
import { part } from '../part.mjs';
import { secretApps } from '../shared.mjs';
import { LET_IN, SHOWED, openApps, strangerSays, tryOnApp, tryStrangers } from '../stranger.mjs';
import { check, esc, field, form, button, safeUrl, section, waitingApps, when } from '../ui.mjs';
import { NEWS_MAIL, OFFICE, words } from '../words.mjs';
import { deploys, putBack } from '../workers-api.mjs';

const T = words({
  ok: ['Běží', 'Works', 'Läuft'], bad: ['Nefunguje od {since}', 'Not working since {since}', 'Funktioniert nicht seit {since}'], unknown: ['Nevíme, kontrola neprošla dovnitř', 'Not known, the check could not get in', 'Nicht bekannt, die Prüfung kam nicht hinein'],
  outage: ['přestala fungovat', 'stopped working', 'funktioniert nicht mehr'], outageNote: ['Zkusili jsme to dvakrát po sobě. Data jsou v pořádku na svém místě.', 'We tried twice in a row. The data stay where they are.', 'Wir haben es zweimal hintereinander versucht. Die Daten bleiben, wo sie sind.'],
  back: ['zase funguje', 'works again', 'funktioniert wieder'], backNote: ['Nefungovala {minutes} min. Nemusíte nic dělat.', 'It did not work for {minutes} min. You do not have to do anything.', 'Sie funktionierte {minutes} Min. nicht. Sie müssen nichts tun.'],
  changed: ['byla změněna a funguje', 'was changed and works', 'wurde geändert und läuft'], changedNote: ['Nemusíte nic dělat.', 'You do not have to do anything.', 'Sie müssen nichts tun.'],
  reverted: ['se vrátila k předchozí verzi', 'went back to the previous version', 'ging zur vorigen Version zurück'], revertedNote: ['Nová verze nefungovala. Lidé pracují s tou, která funguje; data zůstala.', 'The new version did not work. People use the one that does; the data stayed.', 'Die neue Version funktionierte nicht. Die Leute nutzen die funktionierende; die Daten blieben.'],
  repaired: ['byla opravena', 'was repaired', 'wurde repariert'], repairedNote: ['Oprava prošla schválením a kontrolou.', 'The repair was approved and checked.', 'Die Reparatur wurde freigegeben und geprüft.'],
  badMany: ['Nefungují: {n}', 'Apps that do not work: {n}', 'Apps, die nicht funktionieren: {n}'], badNote: ['Otevřete appku: uvidíte, od kdy nejde, a můžete ji zavřít.', 'Open the app to see since when, and close it if you want.', 'Öffnen Sie die App: Sie sehen, seit wann, und können sie schließen.'],
  oldMany: ['Vrátily se na starší verzi: {n}', 'Apps back on an older version: {n}', 'Apps wieder mit älterer Version: {n}'], oldNote: ['Nová verze nefungovala, je potřeba ji opravit. Zmizí to s další verzí, která funguje, nebo když dole dáte Přečteno.', 'The new version did not work and needs a repair. This goes away with the next version that works, or when you press Read below.', 'Die neue Version funktionierte nicht und muss repariert werden. Das verschwindet mit der nächsten funktionierenden Version oder mit Gelesen unten.'], more: ['a další: {n}', 'and more: {n}', 'und weitere: {n}'],
  hours: ['Pracovní doba', 'Working hours', 'Arbeitszeit'], from: ['Od (hodina)', 'From (hour)', 'Von (Stunde)'], to: ['Do (hodina)', 'To (hour)', 'Bis (Stunde)'], weekend: ['Pracujeme i o víkendu', 'We work at the weekend too', 'Wir arbeiten auch am Wochenende'], hoursNote: ['V této době hlídáme běžné appky a píšeme o nich.', 'We watch normal apps and write about them in this time.', 'In dieser Zeit überwachen wir normale Apps und schreiben darüber.'], paid: ['Máme placený Cloudflare Workers (pak zvládneme hlídat a číst víc najednou)', 'We have the paid Cloudflare Workers (then we can watch and read more at once)', 'Wir haben das bezahlte Cloudflare Workers (dann können wir mehr auf einmal überwachen und lesen)'], save: ['Uložit', 'Save', 'Speichern'],
  mail: ['Zprávy e-mailem', 'Messages by e-mail', 'Nachrichten per E-Mail'], mailOn: ['Chodí všem správcům.', 'They go to all administrators.', 'Sie gehen an alle Administratoren.'], mailOff: ['Odesílání ještě není nastavené. Zprávy zatím najdete na stránce Přehled.', 'Sending is not set up yet. You find the messages on the page Overview for now.', 'Der Versand ist noch nicht eingerichtet. Sie finden die Nachrichten vorerst auf der Seite Übersicht.'],
});

export const HOURS = Object.freeze({ from: 7, to: 18, weekend: false, zone: 'Europe/Prague' });
const HEALTH = '/__teamwain/health', LIMIT_MS = 10_000, TWICE = 2, AGAIN_MS = 5000;
/** The part of the questions of one round the watching may use for its first looks: 38 of the 50 on the free Cloudflare. The apps over it take turns, and the files, the copies of data, the try of a stranger and the jobs of the apps still get their share (T244, #1540). */
const SHARE = 0.76;
export const looksOf = (most) => Math.floor(most * SHARE);
/** Questions about a new version that fails, after the first look: the second look, which version was before, and the way back to it. */
const FALLS = 3;

/** Is it working time of the company at `now`? */
export function atWork(now, hours) {
  const h = { ...HOURS, ...hours }, p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: h.zone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  return Number(p.hour) >= h.from && Number(p.hour) < h.to && (h.weekend || !['Sat', 'Sun'].includes(p.weekday));
}

/** Should this app be checked now? `row` = what is known, `changed` = a new version is out. */
export function isDue(app, row, { now, hours, changed }) {
  if (app.state !== 'running' || !app.url) return false;
  if (!row || changed || (row.fails > 0 && app.level !== 'tool')) return true; // the first look does not wait for Monday, the second one after a failure does not wait an hour
  const age = now - Date.parse(row.checked_at);
  if (app.level === 'critical') return age >= 4 * 60_000;
  return app.level === 'normal' && age >= 58 * 60_000 && atWork(now, hours);
}

/** One look at an app: `ok`, `bad`, or `unknown` when the lock did not let the watcher in (nothing is known about the app then). */
export async function look(ctx, app) {
  const { WATCH_ID: id, WATCH_SECRET: secret } = ctx.env;
  if (!id || !secret) return { state: 'unknown' };
  try {
    const res = await ctx.fetch(new URL(HEALTH, safeUrl(app.url)).href, { redirect: 'manual', headers: { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret }, signal: AbortSignal.timeout(LIMIT_MS) });
    if ([301, 302, 303, 307, 308, 401, 403, 404].includes(res.status)) { await res.body?.cancel(); return { state: 'unknown' }; }
    const said = res.ok ? await res.json().catch(() => null) : (await res.body?.cancel(), null);
    return said?.ok === true ? { state: 'ok', version: String(said.version ?? '').slice(0, 64) } : { state: 'bad' };
  } catch { return { state: 'bad' }; }
}

/** `sklad.firma.workers.dev` -> `sklad`; an app on its own domain is known by the name written in its card. */
const scriptOf = (app) => { const host = URL.parse(app.url)?.host ?? ''; return host.endsWith('.workers.dev') ? host.split('.')[0] : ''; };

/** What a look says. Two failures in a row = an outage; one may be only a lost packet. `falls` = it worked until the last change: people get the version from before it, whatever the importance of the app. */
function read({ row, seen, deployedAt }) {
  const fails = seen.state === 'bad' ? (row?.fails ?? 0) + 1 : 0, before = row?.state, state = seen.state === 'bad' && fails < TWICE ? before ?? 'unknown' : seen.state;
  const isNew = Boolean(deployedAt && row?.deployed_at && deployedAt !== row.deployed_at);
  return { fails, before, state, isNew, falls: state === 'bad' && before === 'ok' && isNew };
}

/** The line about one app for `write`: what is known now and at most one piece of news (`kind`). `was` = the check it follows, `went` = the versions when people have the previous one again. */
function lineOf(ctx, looked, went = false) {
  const { app, row, seen, deployedAt, back } = looked, { fails, before, state, isNew } = read(looked), at = new Date(ctx.now).toISOString();
  const line = { aud: app.aud, was: row?.checked_at ?? '', at, version: row?.version ?? '' }, news = (kind, urgent, facts = {}) => ({ kind, urgent: Number(urgent), facts: JSON.stringify(facts) });
  if (went) return { ...line, state: 'unknown', since: at, fails: 0, deployed: '', went: 1, ...news('reverted', true, went) }; // what it says next is a new story, so if the old version fails too, that is an outage
  Object.assign(line, { state, since: before === state ? row.since : at, fails, version: seen.version ?? line.version, deployed: seen.state === 'bad' && state !== 'bad' ? row?.deployed_at ?? '' : deployedAt || (row?.deployed_at ?? '') });
  const loud = app.level !== 'tool'; // an outage of a helper is only seen on the page
  if (loud && state === 'bad' && before !== 'bad') return { ...line, ...news('outage', true) };
  const healed = loud && state === 'ok' && before === 'bad';
  // After a way back the number of the version decides too: the repair may come out before the first look at the old version, or while the lock lets nobody in. The one that failed counts only when it was put out again, just after the way back it may still answer for a moment.
  const isAnother = Boolean(back?.to && seen.version && seen.version !== back.from);
  const newer = state === 'ok' && !(back?.to && seen.version === back.to) && ((isNew && ['ok', 'bad'].includes(before)) || isAnother); // the older version itself, also when it failed for a while: no news of a change
  if (healed && !newer) return { ...line, ...news('back', true, { minutes: Math.max(1, Math.round((ctx.now - Date.parse(row.since)) / 60_000)) }) };
  return newer ? { ...line, ...news('changed', healed) } : line; // one piece of news, as fast as the one about the outage
}

const of = (key) => `json_extract(x.value, '$.${key}')`, LINES = `FROM json_each(?1) x JOIN apps a ON a.aud = ${of('aud')}`; // an app removed while it was looked at has no line
/** Nobody has written a newer check of the app since this round read it: of two rounds at once only the first one says the news. */
const FOLLOWS = `COALESCE((SELECT h.checked_at FROM health h WHERE h.aud = a.aud), '') = ${of('was')}`;
/** A way back has really happened, so it is said whatever the other round wrote, only not twice. */
const UNSAID = `NOT EXISTS (SELECT 1 FROM notices n WHERE n.aud = a.aud AND n.kind = 'reverted' AND n.facts = ${of('facts')} AND n.at > ${of('was')})`;
const NEWS = `${of('kind')} IS NOT NULL AND CASE WHEN ${of('went')} THEN ${UNSAID} ELSE ${FOLLOWS} END`;
/** Everything the round has learnt, in one transaction and three questions however many apps there are: the results and the news about them cannot part. */
async function write(ctx, lines) {
  if (!lines.length) return;
  const all = JSON.stringify(lines), run = (sql, ...more) => ctx.db.prepare(sql).bind(all, ...more);
  await ctx.db.batch([
    run(`INSERT INTO history (at, actor, action, app) SELECT ${of('at')}, 'office', 'version-back', a.name ${LINES} WHERE ${of('went')} AND ${UNSAID} ORDER BY x.key`),
    run(`INSERT INTO notices (at, aud, kind, facts, urgent) SELECT ?2, a.aud, CASE WHEN ${of('kind')} = 'changed' AND EXISTS (SELECT 1 FROM messages m WHERE m.aud = a.aud AND m.kind = 'problem' AND m.state = 'work') THEN 'repaired' ELSE ${of('kind')} END, ${of('facts')}, ${of('urgent')}
      ${LINES} WHERE ${NEWS} ORDER BY x.key`, new Date().toISOString()), // repaired = an administrator had it repaired
    run(`INSERT INTO health (aud, state, since, checked_at, fails, version, deployed_at) SELECT a.aud, ${['state', 'since', 'at', 'fails', 'version', 'deployed'].map(of).join(', ')} ${LINES} WHERE ${of('went')} OR ${FOLLOWS}
      ON CONFLICT (aud) DO UPDATE SET state = excluded.state, since = excluded.since, checked_at = excluded.checked_at, fails = excluded.fails, version = excluded.version, deployed_at = excluded.deployed_at`),
  ]);
}

/** Apps in an older version because the new one did not work; nobody has read that yet and no version after it worked. aud -> the versions, `{}` in a notice from before they were written down. */
const older = async (db) => new Map((await db.prepare("SELECT aud, facts FROM (SELECT aud, kind, facts, seen_at, MAX(id) FROM notices WHERE kind IN ('reverted', 'changed', 'repaired') GROUP BY aud) WHERE kind = 'reverted' AND seen_at IS NULL").all()).results.map((r) => [r.aud, JSON.parse(r.facts)]));
const known = async (db) => new Map((await db.prepare('SELECT * FROM health').all()).results.map((r) => [r.aud, r]));

/** Questions to the database `write` asks, once for all looks and once for each way back; `REST` = kept for the jobs after the watching, the e-mail about it first (T254, #1573). */
const WRITE = 3, REST = 16;
async function round(ctx) {
  const [apps, rows, hours] = [await allApps(ctx.db), await known(ctx.db), await setting(ctx.db, 'hours', HOURS)];
  const out = await deploys(ctx).catch(() => new Map()), old = await older(ctx.db);
  const isNew = (a) => { const d = out.get(scriptOf(a)), row = rows.get(a.aud); return Boolean(d && row && d !== row.deployed_at); };
  const lookedAt = (a) => rows.get(a.aud)?.checked_at ?? '';
  const due = apps.filter((a) => isDue(a, rows.get(a.aud), { now: ctx.now, hours, changed: isNew(a) })).sort((a, b) => (lookedAt(a) < lookedAt(b) ? -1 : Number(lookedAt(a) > lookedAt(b))));
  const { n, most } = ctx.spent ?? { n: 0, most: Infinity }, turn = due.slice(0, Math.max(0, Math.min(looksOf(most), most - (due.some(isNew) ? FALLS : 2) - n))); // the longest not looked at go first; not asked is not "it does not work", those are the first ones next time
  let room = most - n - turn.length, asks = most - (ctx.spent?.db ?? 0) - WRITE - REST;
  const one = async (a) => {
    let seen = await look(ctx, a), row = rows.get(a.aud);
    if (seen.state === 'bad' && row?.state === 'ok' && isNew(a)) { // a new version that fails does not wait five minutes for the second look
      if (room < FALLS || asks < WRITE) return null; // no questions left to put the previous version back and to write it down: nothing is written, so it is one of the first next time
      room -= FALLS; asks -= WRITE;
      await ctx.wait(AGAIN_MS);
      const second = await look(ctx, a);
      if (second.state === 'bad') row = { ...row, fails: row.fails + 1 }; else seen = second;
    }
    return { app: a, row, seen, deployedAt: out.get(scriptOf(a)) ?? '', back: old.get(a.aud) };
  };
  const looked = (await Promise.all(turn.map(one))).filter(Boolean), falls = looked.filter((l) => read(l).falls);
  await write(ctx, looked.filter((l) => !falls.includes(l)).map((l) => lineOf(ctx, l)));
  await Promise.all(falls.map(async (l) => write(ctx, [lineOf(ctx, l, await putBack(ctx, scriptOf(l.app)))]))); // each one written at once after it was done: a round cut short in the middle loses no other news
}

const REPAIRS = ['changed', 'reverted', 'repaired', 'back'], ALL = ['outage', ...REPAIRS];
export const says = (n, lang) => { const t = T(lang); return ALL.includes(n.kind) ? { title: t(n.kind), note: t(`${n.kind}Note`, { minutes: n.facts.minutes ?? '?' }) } : strangerSays(n, lang); };

/** Kind of a notice -> how its strip in the e-mail looks. `wait` = a person can do something about it; what is not here is calm. */
const LOST = { kind: 'warn', wait: true };
const STRIPS = { outage: { kind: 'bad', wait: true, word: ['down', OFFICE] }, reverted: { ...LOST, word: ['older', NEWS_MAIL] }, ...Object.fromEntries(['changed', 'repaired', 'back'].map((k) => [k, { kind: 'ok', word: ['runs', OFFICE] }])),
  [LET_IN]: { kind: 'bad', wait: true }, [SHOWED]: LOST, 'source-lost': LOST, 'backup-failed': LOST, 'backup-stale': LOST, 'data-back': { kind: 'ok' }, 'source-back': { kind: 'ok' } };
const stripOf = (n) => (Object.hasOwn(STRIPS, n.kind) ? STRIPS[n.kind] : { kind: 'warn' });
/** Kind that waits -> what ends the waiting when it came later about the same thing. */
const RUNS_AGAIN = ['back', 'repaired', 'changed'], ENDS = { outage: RUNS_AGAIN, reverted: RUNS_AGAIN, 'source-lost': ['source-back'] };
/** How much a piece of news matters now: what waits for a person first, the worst of it in front; when nothing waits, that an app works again. */
const WORST = { [LET_IN]: 5, outage: 4, reverted: 3 }, weightOf = (kind, wait) => (wait ? WORST[kind] ?? 2 : Number(RUNS_AGAIN.includes(kind)));
const byWeight = (a, b) => b.weight - a.weight || b.at - a.at; // the same weight = the newest one
/** What a notice is about: an app (also one named only in the facts), one from elsewhere, or a source of data (it belongs to no app; two may have the same name, so its number decides). */
const aboutOf = (n) => n.aud ?? n.facts.aud ?? (n.kind === SHOWED ? `outside ${n.facts.outside}` : n.kind.startsWith('source-') ? `source ${n.facts.id ?? n.facts.name}` : n.kind);

/**
 * The e-mail about `news` = notices with what their part `said`, the oldest first. One = what happened and since when; more = a strip for each.
 * What is about one app stays together in the order it happened; the thing with the most serious news is the first. That news is the subject and the first sentence (`lead`).
 */
export function newsMail(news, lang) {
  const t = words(NEWS_MAIL)(lang), office = words(OFFICE)(lang);
  const items = news.map((n, at) => {
    const name = oneLine(n.name), title = oneLine(n.said.title), whole = name ? `${name}${ALL.includes(n.kind) ? '' : ':'} ${title}` : title, strip = stripOf(n), about = aboutOf(n);
    const over = news.slice(at + 1).some((later) => aboutOf(later) === about && ENDS[n.kind]?.includes(later.kind));
    const wait = Boolean(strip.wait) && !over;
    return { n, at, strip, about, wait, weight: weightOf(n.kind, wait), note: oneLine(n.said.note), heading: name ? whole : whole[0].toUpperCase() + whole.slice(1) };
  });
  const topOf = (list) => list.toSorted(byWeight)[0], lead = topOf(items), inFront = (a, b) => (a.wait || b.wait ? byWeight(a, b) : b.weight - a.weight); // calm things of the same weight stay in the order they happened
  const sorted = [...Map.groupBy(items, (i) => i.about).values()].sort((a, b) => inFront(topOf(a), topOf(b)));
  const subject = lead.n.said.whole ? lead.heading : `${lead.n.name ? `${lead.n.name} ` : ''}${lead.n.said.title.split('. ')[0]}`, waits = items.some((i) => i.wait), state = ({ strip, wait }, text, note) => ({ type: 'state', kind: strip.kind, wait, text, note });
  if (items.length > 1) return { subject, waits, ...(sorted.length > 1 ? { heading: t('many'), preheader: lead.heading } : { heading: lead.heading, preheader: lead.note }), blocks: sorted.flat().map((i) => state(i, i.heading, i.note)) };
  const { n, note } = lead, [word, table] = lead.strip.word ?? [];
  const rows = [...(n.since ? [{ label: t('since'), value: when(n.since, lang, HOURS.zone) }] : []), ...(n.name ? [{ label: t('level'), value: office(n.level) }] : [])];
  return { subject, waits, heading: lead.heading, preheader: note, blocks: [word ? state(lead, words(table)(lang)(word), note) : state(lead, note), ...(rows.length ? [{ type: 'rows', items: rows }] : [])] };
}

/** Sends what is waiting: urgent at once (a normal app only in working hours, an app that let a stranger in also at night), the rest once a day in the morning, all in one message. */
async function post(ctx) {
  const hours = { ...HOURS, ...await setting(ctx.db, 'hours', HOURS) }, work = atWork(ctx.now, hours);
  const rows = (await ctx.db.prepare(`SELECT n.*, a.name, COALESCE(c.level, 'normal') AS level, CASE WHEN n.kind = 'outage' AND h.state = 'bad' THEN h.since END AS since
    FROM notices n LEFT JOIN apps a ON a.aud = n.aud LEFT JOIN cards c ON c.aud = n.aud LEFT JOIN health h ON h.aud = n.aud WHERE n.mailed_at IS NULL ORDER BY n.kind IN ('${LET_IN}', '${SHOWED}') DESC, n.urgent DESC, n.id LIMIT 100`).all()).results.sort((a, b) => a.id - b.id); // what does not wait for the morning is never behind a hundred others; the message itself goes from the oldest
  const morning = work && !(await ctx.db.prepare('SELECT 1 AS yes FROM notices WHERE mailed_at > ? AND urgent = 0').bind(new Date(ctx.now - 20 * 3_600_000).toISOString()).first());
  const now = rows.filter((n) => (n.urgent ? n.level === 'critical' || work || [LET_IN, SHOWED].includes(n.kind) : morning));
  if (!now.length) return;
  const secret = now.some((n) => n.kind.startsWith('job-')) ? await secretApps(ctx.db) : new Set(); // a job may have failed before its app got sensitive data: its name does not leave the office either
  const news = now.map((n) => ({ ...n, facts: { ...JSON.parse(n.facts), ...(secret.has(n.aud) && { job: '' }) } })).map((n) => ({ ...n, said: ctx.parts.map((p) => p.says(n, ctx.lang)).find(Boolean) })).filter((n) => n.said);
  if (news.length && !(await mailTo(ctx, newsMail(news, ctx.lang)))) return; // not sent = it waits, it is still on the page
  await ctx.db.prepare('UPDATE notices SET mailed_at = ? WHERE id IN (SELECT value FROM json_each(?))').bind(new Date(ctx.now).toISOString(), JSON.stringify(now.map((n) => n.id))).run(); // one question however many they are: when the marking does not fit into the round, the same e-mail goes out again in five minutes
}

/** What let a stranger in, what does not work now, and what runs in an older version because the new one did not work. */
async function waits({ db, lang }) {
  const t = T(lang), apps = (await allApps(db)).filter((a) => a.state === 'running'), health = await known(db), old = await older(db);
  const card = (key, note, list) => (list.length ? [waitingApps(t(key, { n: list.length }), t(note), list, (n) => t('more', { n }))] : []);
  return [...await openApps({ db, lang }), ...card('badMany', 'badNote', apps.filter((a) => health.get(a.aud)?.state === 'bad')), ...card('oldMany', 'oldNote', apps.filter((a) => old.has(a.aud)))];
}

export const watch = part({
  id: 'watch', waiting: waits, onApp: tryOnApp,
  states: async (ctx) => { const t = T(ctx.lang), f = new Intl.DateTimeFormat(ctx.lang, { timeStyle: 'short', dateStyle: 'short', timeZone: HOURS.zone }); return new Map([...(await known(ctx.db)).values()].map((r) => [r.aud, { state: r.state === 'unknown' ? 'off' : r.state, text: t(r.state, { since: f.format(new Date(r.since)) }) }])); },
  settings: async (ctx) => {
    const t = T(ctx.lang), h = { ...HOURS, ...await setting(ctx.db, 'hours', HOURS) };
    return section(t('hours'), form('hours', {}, field(t('from'), 'from', { type: 'number', value: h.from }) + field(t('to'), 'to', { type: 'number', value: h.to }) + check(t('weekend'), 'weekend', h.weekend) + check(t('paid'), 'paid', await setting(ctx.db, 'paid', false) === true) + button(t('save'))), t('hoursNote'))
      + section(t('mail'), `<p>${esc(t(ctx.env.MAIL_FROM ? 'mailOn' : 'mailOff'))}</p>`);
  },
  actions: { hours: { run: async (ctx, f) => {
    const [from, to] = [Number(f.get('from')), Number(f.get('to'))];
    if (![from, to].every(Number.isInteger) || from < 0 || to > 24 || from >= to) return 'invalid';
    await saveSetting(ctx.db, ctx.me, 'hours', { from, to, weekend: f.get('weekend') === 'yes', zone: HOURS.zone });
    await saveSetting(ctx.db, ctx.me, 'paid', f.get('paid') === 'yes');
    return null;
  } } },
  says,
  jobs: [{ id: 'watch', every: 5, run: round }, { id: 'post', every: 5, run: post }, { id: 'stranger', every: 5, run: async (ctx) => { if (await tryStrangers(ctx)) await post(ctx); } }],
});
