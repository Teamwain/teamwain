// Which apps are really used (T134, #1290). The gate counts openings (../../usage.mjs), here they are only read. Nobody is followed: an app that fewer than MIN_PEOPLE may enter has no number and no day, only a month.
// Nothing is stopped by itself, an app nobody opens is only offered. "We do not know" is said whenever it was not counted long enough or with a gap.
import { isAud } from '../../access-jwt.mjs';
import { HISTORY_MONTHS, USAGE_DAYS } from '../../retention.mjs';
import { MIN_PEOPLE, dayOf } from '../../usage.mjs';
import { allApps, oneApp, saveCard, saveSetting, setting } from '../data.mjs';
import { part } from '../part.mjs';
import { ownersOf } from '../requests.mjs';
import { act, esc, head, link, row, rows, section, waiting } from '../ui.mjs';
import { words } from '../words.mjs';

const T = words({
  title: ['Používání', 'Use', 'Nutzung'], note: ['Které appky lidé opravdu otevírají. Kdo to byl, neukládáme. Kde smí dovnitř jediný člověk, je to jasné i tak.', 'Which apps people really open. We do not store who it was. Where only one person may enter, it is clear anyway.', 'Welche Apps wirklich geöffnet werden. Wer es war, speichern wir nicht. Darf nur eine Person hinein, ist es trotzdem klar.'],
  off: ['Počítání je vypnuté. Po zapnutí se uloží, kolikrát se appka ten den otevřela. Kam smí méně než {min} lidí, tam jen měsíc posledního otevření. Lidem ve firmě to napřed řekněte.', 'Counting is off. Once it is on, we store how many times an app was opened that day. Where fewer than {min} people may enter, only the month of the last opening. Tell the people in the company first.', 'Die Zählung ist aus. Nach dem Einschalten speichern wir, wie oft eine App an dem Tag geöffnet wurde. Dürfen weniger als {min} Personen hinein, nur den Monat der letzten Öffnung. Sagen Sie es den Leuten in der Firma vorher.'],
  turnOn: ['Zapnout počítání', 'Switch counting on', 'Zählung einschalten'], turnOff: ['Vypnout počítání', 'Switch counting off', 'Zählung ausschalten'], keeps: ['Uložená čísla zůstanou, dokud jim neuplyne {n} dní.', 'The stored numbers stay until they are {n} days old.', 'Gespeicherte Zahlen bleiben, bis sie {n} Tage alt sind.'], old: ['Databáze firmy ještě není doplněná. Spusťte znovu nastavení nástěnky podle README.', 'The database of the company is not up to date yet. Run the setup of the desk again, the README says how.', 'Die Datenbank der Firma ist noch nicht auf dem neuen Stand. Führen Sie die Einrichtung laut README erneut aus.'],
  week: ['Za 7 dní otevřená asi {n}×', 'Opened about {n}× in 7 days', 'In 7 Tagen etwa {n}× geöffnet'], last: ['Naposledy, co víme, před {n} dny', 'Last opened, as far as we know, {n} days ago', 'Soweit bekannt zuletzt vor {n} Tagen geöffnet'],
  used: ['Používá se', 'In use', 'Wird genutzt'], unused: ['Nepoužívá se', 'Not in use', 'Wird nicht genutzt'], unknown: ['Zatím nevíme, jestli se používá', 'Not known yet whether it is used', 'Noch nicht bekannt, ob sie genutzt wird'],
  offer: ['Tyhle appky {n} dní nikdo neotevřel', 'Nobody has opened these apps for {n} days', 'Diese Apps hat seit {n} Tagen niemand geöffnet'], offerNote: ['Sama se žádná nezastaví. Data po zastavení zůstanou a appku zase spustíte jedním klepnutím.', 'None stops by itself. The data stay after stopping and one tap starts the app again.', 'Keine hält von selbst an. Nach dem Anhalten bleiben die Daten, ein Tippen startet die App wieder.'], stop: ['Zastavit', 'Stop', 'Anhalten'],
  apps: ['Appky', 'Apps', 'Apps'], after: ['Po {n} dnech', 'After {n} days', 'Nach {n} Tagen'], sum: ['Appek založených aspoň před {n} dny: {all}. Používá se: {used}. Nepoužívá se: {unused}. Zatím nevíme: {unknown}.', 'Apps added at least {n} days ago: {all}. In use: {used}. Not in use: {unused}. Not known yet: {unknown}.', 'Vor mindestens {n} Tagen angelegte Apps: {all}. Genutzt: {used}. Nicht genutzt: {unused}. Noch nicht bekannt: {unknown}.'],
  how: ['Používá se = někdo ji otevřel v posledních {n} dnech a zároveň nejdřív {n} dní po založení. Zastavená se nepoužívá. Když neznáme žádné otevření, píšeme „zatím nevíme“: appka možná nemá náš zámek.', 'In use = somebody opened it in the last {n} days and at least {n} days after it was added. A stopped one is not in use. With no opening known at all we say "not known yet": the app may be without our lock.', 'Genutzt = jemand hat sie in den letzten {n} Tagen und frühestens {n} Tage nach dem Anlegen geöffnet. Eine angehaltene gilt als nicht genutzt. Ohne jede bekannte Öffnung sagen wir „noch nicht bekannt“: Die App hat vielleicht unser Schloss nicht.'], gone: ['Odebrané appky v součtu nejsou, za posledních {m} měsíců: {n}.', 'Removed apps are not in the sum, in the last {m} months: {n}.', 'Entfernte Apps sind nicht in der Summe, in den letzten {m} Monaten: {n}.'],
  get: ['Stáhnout souhrn', 'Download the summary', 'Übersicht herunterladen'], at: ['Stav k {at}', 'State on {at}', 'Stand vom {at}'], app: ['Appka', 'App', 'App'], added: ['Založená', 'Added', 'Angelegt'], state: ['Po {n} dnech', 'After {n} days', 'Nach {n} Tagen'], opens: ['Otevření, asi', 'Openings, about', 'Öffnungen, etwa'],
  few: ['Otevření jsou za posledních {n} dní včetně dneška, který ještě neskončil, a sčítají jen dny, kdy do appky smělo aspoň {min} lidí. Pomlčka = teď jich smí méně, nebo za tu dobu žádné otevření nemáme.', 'Openings are for the last {n} days with today, which is not over yet, and add up only days when at least {min} people were allowed in. A dash = fewer are allowed now, or we have no opening from that time.', 'Öffnungen gelten für die letzten {n} Tage einschließlich heute, der Tag läuft noch, und zählen nur Tage, an denen mindestens {min} Personen hineindurften. Ein Strich = jetzt dürfen weniger hinein, oder wir haben aus dieser Zeit keine Öffnung.'], older: ['před víc než {m} měsíci', 'more than {m} months ago', 'vor mehr als {m} Monaten'],
  grown: ['{name}: lidé ji otevírají skoro denně. Přepnout na běžnou appku?', '{name}: people open it almost every day. Switch it to a normal app?', '{name}: Sie wird fast täglich geöffnet. Auf normale App umstellen?'],
  grownNote: ['Budeme ji hlídat v pracovní době a o výpadku napíšeme správcům. Pokud se její data zálohují, bude to každou noc místo jednou za týden.', 'We will watch it in working hours and write to the administrators about an outage. If its data are copied, it will be every night instead of once a week.', 'Wir überwachen sie dann in der Arbeitszeit und schreiben den Administratoren bei einem Ausfall. Falls ihre Daten gesichert werden, dann jede Nacht statt einmal pro Woche.'],
  grownYes: ['Přepnout', 'Switch', 'Umstellen'], grownNo: ['Nechat jako pomůcku', 'Keep as a helper', 'Als Hilfsmittel lassen'], grownAlone: ['Zatím nemá vlastníka.', 'It has no owner yet.', 'Sie hat noch keine verantwortliche Person.'], grownOwner: ['Vybrat vlastníka', 'Choose the owner', 'Verantwortliche Person wählen'],
});

/** After this long without an opening an app is offered to be stopped; the summary of the pilot asks about the same time. */
export const IDLE_DAYS = 30;
/** Longer than this without a sign that the gate counts, and nobody may say that an app was not opened. */
export const GAP_DAYS = 2;
const WEEK = 7, DAY = 86_400_000;
const between = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY); // whole days of the calendar: a day with 23 or 25 hours is one day too
const endOf = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10); // the last day of `2026-12`
const later = (a, b) => (!a || (b && b > a) ? b : a), sooner = (a, b) => (a < b ? a : b);
/** An older database (without migration 0014) has nothing to read, and that is no error. */
export const hasUse = async (db) => Boolean(await db.prepare("SELECT 1 AS yes FROM sqlite_master WHERE type = 'table' AND name = 'usage_months'").first());

/** When a helper has grown into an app people rely on (T203, #1414): in the last `of` working days it was opened at least `opens` times on at least `days` of them. `back` = how many days of the calendar may be searched for them; `rest` = for how many days "keep it as a helper" holds. */
export const GROWN = Object.freeze({ of: 20, days: 12, opens: 3, back: 42, rest: 90 });
/** Only whole days are asked: not today, not the day the counting or the app began. A weekend and a day when nobody knows whether the gate counted are left out, they are no "nobody came". `opens` = Map(day -> openings), `signs` = Set of days with a sign of the gate, `added` '' = before anybody remembers. */
export function hasGrown({ today, since, added, signs, opens }) {
  const days = [];
  for (let n = 1; n <= GROWN.back && days.length < GROWN.of; n += 1) {
    const at = new Date(Date.parse(`${today}T12:00:00Z`) - n * DAY), day = at.toISOString().slice(0, 10);
    if (![0, 6].includes(at.getUTCDay()) && day > since && day > added && (signs.has(day) || opens.has(day))) days.push(day);
  }
  return days.length === GROWN.of && days.filter((d) => opens.get(d) >= GROWN.opens).length >= GROWN.days;
}

/** The core asks the gate for a sign that it runs and counts. People have no part in it, so the sign tells nothing about them. */
async function round({ db, env, fetch }) {
  const gate = URL.parse(env.GATE_URL ?? '');
  if (gate?.protocol !== 'https:' || (await setting(db, 'usage'))?.on !== true) return;
  await (await fetch(`${gate.origin}/alive`, { signal: AbortSignal.timeout(10_000) })).body?.cancel();
}

// ---- What the pages say
/** The longest row of days without a sign of the gate, in the last IDLE_DAYS days that are over. */
function longestGap(days, back) {
  let most = 0, now = 0;
  for (let n = 1; n <= IDLE_DAYS; n += 1) { now = days.has(back(n)) ? 0 : now + 1; most = Math.max(most, now); }
  return most;
}
/** -> { ready, on, sure = counted long enough to say that an app was not opened, apps: Map(aud -> { name, state, added, ago, week, opens, idle, after }) }; `ago` = days, null = no opening is known; numbers are null where they may not be said; `after` = used | unused | unknown, or null = not old enough for the summary. */
export async function readUse({ db, now }) {
  if (!await hasUse(db)) return { ready: false, on: false, apps: new Map() };
  const today = dayOf(now), back = (n) => dayOf(Date.parse(`${today}T12:00:00Z`) - n * DAY), cfg = await setting(db, 'usage'), on = cfg?.on === true;
  const all = async (sql, ...v) => (await db.prepare(sql).bind(...v).all()).results;
  const more = new Map((await all(`SELECT a.aud, (SELECT s.at FROM app_since s WHERE s.aud = a.aud) AS added_at, (SELECT COUNT(*) FROM grants g WHERE g.aud = a.aud) AS allowed, (SELECT MAX(h.at) FROM history h WHERE h.action = 'start-app' AND h.app = a.name) AS started,
    (SELECT MAX(u.day) FROM usage u WHERE u.aud = a.aud) AS day, (SELECT m.month FROM usage_months m WHERE m.aud = a.aud) AS month,
    (SELECT SUM(u.opens) FROM usage u WHERE u.aud = a.aud AND u.day > ?) AS week, (SELECT SUM(u.opens) FROM usage u WHERE u.aud = a.aud AND u.day > ?) AS opens FROM apps a`, back(WEEK), back(IDLE_DAYS))).map((r) => [r.aud, r]));
  const ageOf = (at) => (at ? between(dayOf(Date.parse(at)), today) : Infinity), apps = new Map(), list = await allApps(db);
  // The last opening was not after `ago` and not before `most` days ago; `known` = its day is stored. On the first day of a month the two are the same also for a month only.
  const lastOf = ({ aud }) => {
    const { day, month } = more.get(aud); if (!day && !month) return { ago: null, most: null, known: false };
    const last = later(day, month && sooner(endOf(month), today));
    return { ago: between(last, today), known: last === day, most: between(later(day, month && `${month}-01`), today) };
  };
  // Counted long enough, without a longer gap, and an opening of at least one app arrived: with none at all the apps may not ask this gate.
  const signs = new Set((await all('SELECT day FROM usage_alive WHERE day >= ?', back(IDLE_DAYS))).map((r) => r.day));
  const sure = on && between(cfg.since, today) >= IDLE_DAYS && longestGap(signs, back) <= GAP_DAYS && list.some((a) => { const { ago } = lastOf(a); return ago !== null && ago < IDLE_DAYS; });
  for (const a of list) {
    const r = more.get(a.aud), { ago, most, known } = lastOf(a), age = ageOf(r.added_at), rested = ago === null || ago >= IDLE_DAYS, small = r.allowed < MIN_PEOPLE;
    const idle = a.state === 'running' && sure && ago !== null && rested && age >= IDLE_DAYS && ageOf(r.started) >= IDLE_DAYS; // one that was started again gets its time; one with no opening at all may be without our lock, then the gate never counts it
    const used = !rested && age - most >= IDLE_DAYS, early = !rested && age - ago < IDLE_DAYS; // opened surely after its first days, or surely only in them
    const after = a.state === 'waiting' || age < IDLE_DAYS ? null : a.state === 'stopped' ? 'unused' : used ? 'used' : idle || (sure && early && age >= IDLE_DAYS + WEEK) ? 'unused' : 'unknown';
    apps.set(a.aud, { name: a.name, state: a.state, added: r.added_at && dayOf(Date.parse(r.added_at)), ago, exact: !small && known, week: small ? null : r.week, opens: small ? null : r.opens, idle, after });
  }
  return { ready: true, on, sure, apps };
}
/** One sentence about an app. */
function sentence(t, u) {
  if (u.ago === null) return t('unknown');
  if (!u.exact) return t(u.ago < IDLE_DAYS ? 'used' : u.idle ? 'unused' : 'unknown');
  return u.ago < WEEK ? t('week', { n: u.week }) : t('last', { n: u.ago });
}
export const saidUse = (lang, u) => sentence(T(lang), u);

async function summary({ db, lang }, apps) {
  const t = T(lang), old = apps.filter((u) => u.after !== null), n = (what) => old.filter((u) => u.after === what).length;
  const gone = (await db.prepare("SELECT COUNT(*) AS n FROM history WHERE action = 'remove-app'").first()).n;
  return [t('sum', { n: IDLE_DAYS, all: old.length, used: n('used'), unused: n('unused'), unknown: n('unknown') }), t('how', { n: IDLE_DAYS }), ...(gone ? [t('gone', { n: gone, m: HISTORY_MONTHS })] : [])].map((s) => `<p>${esc(s)}</p>`).join('');
}
async function usagePage(ctx) {
  const t = T(ctx.lang), { ready, on, apps } = await readUse(ctx), list = [...apps], top = head(t('title'), t('note'));
  if (!ready) return { title: t('title'), body: `${top}<p>${esc(t('old'))}</p>` };
  if (!on) return { title: t('title'), body: `${top}<p>${esc(t('off', { min: MIN_PEOPLE }))}</p>${act('usage', { on: 'yes' }, t('turnOn'), { main: true })}` };
  const idle = list.filter(([, u]) => u.idle);
  return { title: t('title'), body: top
    + (idle.length ? section(t('offer', { n: IDLE_DAYS }), rows(idle.map(([aud, u]) => row(u.name, sentence(t, u), act('state', { aud, state: 'stopped' }, t('stop'))))), t('offerNote')) : '')
    + section(t('apps'), rows(list.filter(([, u]) => u.state === 'running').map(([aud, u]) => row(u.name, sentence(t, u), '', { href: `/app?id=${aud}` }))))
    + section(t('after', { n: IDLE_DAYS }), await summary(ctx, list.map(([, u]) => u)) + act('usage-file', {}, t('get'), { main: true }))
    + rows([row(t('turnOff'), t('keeps', { n: USAGE_DAYS }), act('usage', { on: 'no' }, t('turnOff')))]) };
}
/** The summary as one file for the management: apps, no person. */
async function file(ctx) {
  const t = T(ctx.lang), { apps } = await readUse(ctx), list = [...apps.values()].filter((u) => u.after !== null), say = (day) => new Intl.DateTimeFormat(ctx.lang, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(day)), cells = (tag, r) => `<tr>${r.map((c) => `<${tag}>${esc(c)}</${tag}>`).join('')}</tr>`;
  return `<!doctype html><html lang="${ctx.lang}"><meta charset="utf-8"><title>${esc(t('title'))}</title><style>body{font:11pt/1.5 Arial,sans-serif;max-width:19cm;margin:2cm auto;color:#1f2a33}h1{font-size:20pt}table{width:100%;border-collapse:collapse}th,td{padding:6px 8px;border:1px solid #c9d2d8;text-align:left}</style>
<h1>${esc(t('title'))}</h1><p>${esc([ctx.look.name, t('at', { at: say(dayOf(ctx.now)) })].filter(Boolean).join(', '))}</p>${await summary(ctx, list)}
<table>${cells('th', [t('app'), t('added'), t('state', { n: IDLE_DAYS }), t('opens')])}${list.map((u) => cells('td', [u.name, u.added ? say(u.added) : t('older', { m: HISTORY_MONTHS }), t(u.after), u.opens ?? '–'])).join('')}</table><p>${esc(t('few', { min: MIN_PEOPLE, n: IDLE_DAYS }))}</p></html>`;
}

/** Helpers that people open almost every day: an administrator is asked whether to watch them more. Nothing changes by itself, and the other way round nothing is offered. */
async function grownCards({ db, lang, now }) {
  const cfg = await setting(db, 'usage'), helpers = cfg?.on === true ? (await allApps(db)).filter((a) => a.level === 'tool' && a.state === 'running') : [];
  if (!helpers.length || !await hasUse(db)) return [];
  const t = T(lang), today = dayOf(now), from = dayOf(now - (GROWN.back + 1) * DAY), all = async (sql, ...v) => (await db.prepare(sql).bind(...v).all()).results;
  const signs = new Set((await all('SELECT day FROM usage_alive WHERE day >= ?', from)).map((r) => r.day)), owners = await ownersOf(db);
  const kept = `EXISTS (SELECT 1 FROM history h WHERE h.action = 'keep-tool' AND h.app = a.name AND h.at > ? AND h.at >= COALESCE(s.at, ''))`; // an app added again under the same name starts anew
  const facts = new Map((await all(`SELECT a.aud, s.at AS added, (SELECT COUNT(*) FROM grants g WHERE g.aud = a.aud) AS allowed, ${kept} AS kept FROM apps a LEFT JOIN app_since s ON s.aud = a.aud`, new Date(now - GROWN.rest * DAY).toISOString())).map((r) => [r.aud, r]));
  const opens = Map.groupBy(await all("SELECT u.aud, u.day, u.opens FROM cards c JOIN usage u ON u.aud = c.aud AND u.day >= ? WHERE c.level = 'tool'", from), (r) => r.aud);
  return helpers.filter(({ aud }) => {
    const { added, allowed, kept: rests } = facts.get(aud);
    return allowed >= MIN_PEOPLE && !rests && hasGrown({ today, since: cfg.since, added: added ? dayOf(Date.parse(added)) : '', signs, opens: new Map((opens.get(aud) ?? []).map((r) => [r.day, r.opens])) });
  }).map(({ aud, name }) => {
    const alone = owners !== null && !owners.get(aud)?.owner;
    return waiting(t('grown', { name }), `${t('grownNote')}${alone ? ` ${t('grownAlone')}` : ''}`, act('grown', { aud, to: 'normal' }, t('grownYes'), { main: true }) + act('grown', { aud, to: 'tool' }, t('grownNo')) + (alone ? link(`/app?id=${aud}#owner`, t('grownOwner')) : ''));
  });
}
/** The answer to that card. Somebody may have changed the importance meanwhile: then an old page changes nothing. */
async function answerGrown({ db, me }, f) {
  const aud = f.get('aud'), to = f.get('to');
  if (!isAud(aud) || !['normal', 'tool'].includes(to)) return 'invalid';
  if ((await oneApp(db, aud))?.level !== 'tool') return null;
  if (to === 'normal') await saveCard(db, me, aud, { level: to });
  else await db.prepare("INSERT INTO history (at, actor, action, app) SELECT ?, ?, 'keep-tool', name FROM apps WHERE aud = ? AND EXISTS (SELECT 1 FROM people WHERE email = ? AND role = 'admin')").bind(new Date().toISOString(), me, aud, me).run();
  return null;
}

export const usage = part({
  id: 'usage', nav: ['Používání', 'Use', 'Nutzung'], pages: { '/usage': usagePage }, waiting: grownCards,
  actions: {
    usage: { run: async ({ db, me, now, lang }, f) => {
      const on = f.get('on') === 'yes', was = await setting(db, 'usage');
      if (!on && f.get('on') !== 'no') return 'invalid';
      if (on && !await hasUse(db)) return T(lang)('old');
      if ((was?.on === true) !== on) await saveSetting(db, me, 'usage', on ? { on, since: dayOf(now) } : { on }); // pressed twice: the first day stays
      return null;
    } },
    'usage-file': { run: async (ctx) => ({ file: new Response(await file(ctx), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': 'attachment; filename="teamwain-usage.html"', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" } }) }) },
    grown: { run: answerGrown },
  },
  jobs: [{ id: 'usage', every: 360, run: round }],
});
