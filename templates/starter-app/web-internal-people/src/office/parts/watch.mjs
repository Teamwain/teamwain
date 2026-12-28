// Watching the apps (T103b, #1203). A plain program opens the app, no AI, so it costs no tokens. How often depends on how important the app is; every app is checked after a change.
// "Not known" is a state of its own and never looks like "works". The administrator hears about every repair of a published app, whatever its importance.
import { allApps, notice, saveSetting, setting } from '../data.mjs';
import { mailTo } from '../mail.mjs';
import { part } from '../part.mjs';
import { check, esc, field, form, button, safeUrl, section } from '../ui.mjs';
import { words } from '../words.mjs';
import { deploys, putBack } from '../workers-api.mjs';

const T = words({
  ok: ['Běží', 'Works', 'Läuft'], bad: ['Nefunguje od {since}', 'Not working since {since}', 'Funktioniert nicht seit {since}'], unknown: ['Nevíme, kontrola neprošla dovnitř', 'Not known, the check could not get in', 'Nicht bekannt, die Prüfung kam nicht hinein'],
  outage: ['přestala fungovat', 'stopped working', 'funktioniert nicht mehr'], outageNote: ['Zkusili jsme to dvakrát po sobě. Data jsou v pořádku na svém místě.', 'We tried twice in a row. The data stay where they are.', 'Wir haben es zweimal hintereinander versucht. Die Daten bleiben, wo sie sind.'],
  back: ['zase funguje', 'works again', 'funktioniert wieder'], backNote: ['Nefungovala {minutes} min. Nemusíte nic dělat.', 'It did not work for {minutes} min. You do not have to do anything.', 'Sie funktionierte {minutes} Min. nicht. Sie müssen nichts tun.'],
  changed: ['byla změněna a funguje', 'was changed and works', 'wurde geändert und läuft'], changedNote: ['Nemusíte nic dělat.', 'You do not have to do anything.', 'Sie müssen nichts tun.'],
  reverted: ['se vrátila k předchozí verzi', 'went back to the previous version', 'ging zur vorigen Version zurück'], revertedNote: ['Nová verze nefungovala. Lidé pracují s tou, která funguje; data zůstala.', 'The new version did not work. People use the one that does; the data stayed.', 'Die neue Version funktionierte nicht. Die Leute nutzen die funktionierende; die Daten blieben.'],
  repaired: ['byla opravena', 'was repaired', 'wurde repariert'], repairedNote: ['Oprava prošla schválením a kontrolou.', 'The repair was approved and checked.', 'Die Reparatur wurde freigegeben und geprüft.'],
  hours: ['Pracovní doba', 'Working hours', 'Arbeitszeit'], from: ['Od (hodina)', 'From (hour)', 'Von (Stunde)'], to: ['Do (hodina)', 'To (hour)', 'Bis (Stunde)'], weekend: ['Pracujeme i o víkendu', 'We work at the weekend too', 'Wir arbeiten auch am Wochenende'], hoursNote: ['V této době hlídáme běžné appky a píšeme o nich.', 'We watch normal apps and write about them in this time.', 'In dieser Zeit überwachen wir normale Apps und schreiben darüber.'], paid: ['Máme placený Cloudflare Workers (pak zvládneme hlídat a číst víc najednou)', 'We have the paid Cloudflare Workers (then we can watch and read more at once)', 'Wir haben das bezahlte Cloudflare Workers (dann können wir mehr auf einmal überwachen und lesen)'], save: ['Uložit', 'Save', 'Speichern'],
  mail: ['Zprávy e-mailem', 'Messages by e-mail', 'Nachrichten per E-Mail'], mailOn: ['Chodí všem správcům.', 'They go to all administrators.', 'Sie gehen an alle Administratoren.'], mailOff: ['Odesílání ještě není nastavené. Zprávy zatím najdete na stránce Přehled.', 'Sending is not set up yet. You find the messages on the page Overview for now.', 'Der Versand ist noch nicht eingerichtet. Sie finden die Nachrichten vorerst auf der Seite Übersicht.'],
});

export const HOURS = Object.freeze({ from: 7, to: 18, weekend: false, zone: 'Europe/Prague' });
const HEALTH = '/__teamwain/health', LIMIT_MS = 10_000, TWICE = 2, AGAIN_MS = 5000;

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

/** Writes what a look said, and a notice when something changed. Two failures in a row = an outage; one may be only a lost packet. */
async function learn(ctx, app, row, seen, deployedAt) {
  const at = new Date(ctx.now).toISOString(), fails = seen.state === 'bad' ? (row?.fails ?? 0) + 1 : 0;
  const state = seen.state === 'bad' && fails < TWICE ? row?.state ?? 'unknown' : seen.state, before = row?.state;
  const since = before === state ? row.since : at, isNew = Boolean(deployedAt && row?.deployed_at && deployedAt !== row.deployed_at);
  // It worked until the last change: people get the version from before it, whatever the importance of the app. What it says next is a new story (`unknown`), so if the old version fails too, that is an outage.
  if (state === 'bad' && before === 'ok' && isNew && await putBack(ctx, scriptOf(app))) {
    await ctx.db.batch([ctx.db.prepare("UPDATE health SET state = 'unknown', since = ?1, checked_at = ?1, fails = 0, deployed_at = '' WHERE aud = ?2").bind(at, app.aud),
      ctx.db.prepare("INSERT INTO history (at, actor, action, app) SELECT ?, 'office', 'version-back', name FROM apps WHERE aud = ?").bind(at, app.aud)]);
    return void await notice(ctx.db, { aud: app.aud, kind: 'reverted', urgent: true });
  }
  await ctx.db.prepare(`INSERT INTO health (aud, state, since, checked_at, fails, version, deployed_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (aud) DO UPDATE SET
    state = excluded.state, since = excluded.since, checked_at = excluded.checked_at, fails = excluded.fails, version = excluded.version, deployed_at = excluded.deployed_at`)
    .bind(app.aud, state, since, at, fails, seen.version ?? row?.version ?? '', seen.state === 'bad' && state !== 'bad' ? row?.deployed_at ?? '' : deployedAt || (row?.deployed_at ?? '')).run();
  const loud = app.level !== 'tool'; // an outage of a helper is only seen on the page
  if (loud && state === 'bad' && before !== 'bad') await notice(ctx.db, { aud: app.aud, kind: 'outage', urgent: true });
  if (loud && state === 'ok' && before === 'bad') await notice(ctx.db, { aud: app.aud, kind: 'back', facts: { minutes: Math.max(1, Math.round((ctx.now - Date.parse(row.since)) / 60_000)) }, urgent: true });
  if (state !== 'ok' || before !== 'ok' || !isNew) return;
  const repair = await ctx.db.prepare("SELECT 1 AS yes FROM messages WHERE aud = ? AND kind = 'problem' AND state = 'work'").bind(app.aud).first(); // an administrator had it repaired
  await notice(ctx.db, { aud: app.aud, kind: repair ? 'repaired' : 'changed' });
}

const known = async (db) => new Map((await db.prepare('SELECT * FROM health').all()).results.map((r) => [r.aud, r]));

async function round(ctx) {
  const [apps, rows, hours] = [await allApps(ctx.db), await known(ctx.db), await setting(ctx.db, 'hours', HOURS)];
  const out = await deploys(ctx).catch(() => new Map());
  const isNew = (a) => { const d = out.get(scriptOf(a)), row = rows.get(a.aud); return Boolean(d && row && d !== row.deployed_at); };
  const lookedAt = (a) => rows.get(a.aud)?.checked_at ?? '';
  const one = async (a) => {
    if (ctx.spent && ctx.spent.n >= ctx.spent.most - 2) return; // no question left in this round: not asked is not "it does not work", and it is the first one next time
    let seen = await look(ctx, a), row = rows.get(a.aud);
    if (seen.state === 'bad' && row?.state === 'ok' && isNew(a)) { // a new version that fails does not wait five minutes for the second look
      await ctx.wait(AGAIN_MS);
      const second = await look(ctx, a);
      if (second.state === 'bad') row = { ...row, fails: row.fails + 1 }; else seen = second;
    }
    await learn(ctx, a, row, seen, out.get(scriptOf(a)) ?? '');
  };
  await Promise.all(apps.filter((a) => isDue(a, rows.get(a.aud), { now: ctx.now, hours, changed: isNew(a) })).sort((a, b) => (lookedAt(a) < lookedAt(b) ? -1 : Number(lookedAt(a) > lookedAt(b)))).map(one));
}

const REPAIRS = ['changed', 'reverted', 'repaired', 'back'], ALL = ['outage', ...REPAIRS];
export const says = (n, lang) => { const t = T(lang); return ALL.includes(n.kind) ? { title: t(n.kind), note: t(`${n.kind}Note`, { minutes: n.facts.minutes ?? '?' }) } : null; };

/** Sends what is waiting: urgent at once (a normal app only in working hours), the rest once a day in the morning, all in one message. */
async function post(ctx) {
  const hours = { ...HOURS, ...await setting(ctx.db, 'hours', HOURS) }, work = atWork(ctx.now, hours);
  const rows = (await ctx.db.prepare(`SELECT n.*, a.name, COALESCE(c.level, 'normal') AS level FROM notices n LEFT JOIN apps a ON a.aud = n.aud LEFT JOIN cards c ON c.aud = n.aud WHERE n.mailed_at IS NULL ORDER BY n.id LIMIT 100`).all()).results;
  const morning = work && !(await ctx.db.prepare('SELECT 1 AS yes FROM notices WHERE mailed_at > ? AND urgent = 0').bind(new Date(ctx.now - 20 * 3_600_000).toISOString()).first());
  const now = rows.filter((n) => (n.urgent ? n.level === 'critical' || work : morning));
  if (!now.length) return;
  const lang = ctx.lang, lines = now.map((n) => ({ ...n, facts: JSON.parse(n.facts) })).map((n) => { const s = ctx.parts.map((p) => p.says(n, lang)).find(Boolean); return s && `${n.name ? `${n.name} ` : ''}${s.title}. ${s.note}`; }).filter(Boolean);
  if (lines.length && !(await mailTo(ctx, { subject: lines[0].split('. ')[0], lines }))) return; // not sent = it waits, it is still on the page
  await ctx.db.batch(now.map((n) => ctx.db.prepare('UPDATE notices SET mailed_at = ? WHERE id = ?').bind(new Date(ctx.now).toISOString(), n.id)));
}

export const watch = part({
  id: 'watch',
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
  jobs: [{ id: 'watch', every: 5, run: round }, { id: 'post', every: 5, run: post }],
});
