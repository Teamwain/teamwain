// What the apps do by themselves (T171, #1373): an administrator chooses when a job of an app runs and who gets the result, the core starts it and sends the e-mail. The app itself sends nothing.
// Three promises: only people who may enter the app get anything, of an app with sensitive data only a link leaves the office (not even the name of the job, also not to an administrator), and nothing is sent twice (the next time is moved before the app is asked).
// SWITCHED OFF until the setting `app_jobs` is true. No page can do that: the key of the watcher is one for all apps, and it must first be proved that an app cannot read it and start the jobs of another one.
import { isAud } from '../../access-jwt.mjs';
import { isAdmin } from '../../people.mjs';
import { oneApp, peopleOf, setting } from '../data.mjs';
import { mailPeople, oneLine } from '../mail.mjs';
import { part } from '../part.mjs';
import { ADMIN, SECRET } from '../shared.mjs';
import { act, button, check, esc, form, fromZone, head, link, page, row, rows, safeUrl, section, when } from '../ui.mjs';
import { words } from '../words.mjs';
import { HOURS, looksOf } from './watch.mjs';

const T = words({
  title: ['Co dělá sama', 'What it does by itself', 'Was sie von selbst macht'], note: ['Appka připraví zprávu a nástěnka ji v určenou dobu pošle e-mailem lidem, které vyberete.', 'The app prepares a message and the desk sends it by e-mail at the chosen time to the people you choose.', 'Die App bereitet eine Nachricht vor, die Startseite sendet sie zur gewählten Zeit per E-Mail an die Personen, die Sie auswählen.'],
  load: ['Načíst z appky', 'Read from the app', 'Aus der App lesen'], none: ['Zatím nic. Appka možná žádnou takovou práci nenabízí.', 'Nothing yet. The app may offer no such job.', 'Noch nichts. Vielleicht bietet die App keine solche Aufgabe an.'], notNow: ['Appka teď neběží, je zavřená, nebo nemá vyplněnou adresu. Její práce stojí.', 'The app does not run now, is closed, or has no address filled in. Its jobs stand still.', 'Die App läuft gerade nicht, ist geschlossen oder hat keine Adresse. Ihre Aufgaben ruhen.'],
  settings: ['Co appky dělají samy', 'What the apps do by themselves', 'Was die Apps von selbst machen'], off: ['Zatím vypnuté. Zapne se to, až bude ověřené, že jedna appka nemůže spustit práci v jiné.', 'Switched off for now. It will be switched on once it is verified that one app cannot start a job in another one.', 'Vorerst ausgeschaltet. Es wird eingeschaltet, sobald geprüft ist, dass eine App keine Aufgabe in einer anderen starten kann.'], ready: ['Zapnuté. Každou práci zapínáte zvlášť na stránce její appky.', 'Switched on. You switch each job on separately on the page of its app.', 'Eingeschaltet. Jede Aufgabe schalten Sie einzeln auf der Seite ihrer App ein.'],
  isOn: ['Zapnutá', 'On', 'Ein'], isOff: ['Vypnutá', 'Off', 'Aus'], gets: ['příjemců: {n}', 'people who get it: {n}', 'Empfänger: {n}'], last: ['naposledy {at}: {how}', 'last time {at}: {how}', 'zuletzt {at}: {how}'], next: ['příště {at}', 'next time {at}', 'nächstes Mal {at}'], waits: ['měla běžet {at}, čeká na volné místo', 'was to run {at}, waits for free room', 'sollte {at} laufen, wartet auf freien Platz'],
  every: ['Každý den', 'Every day', 'Jeden Tag'], at: ['{day} v {hour}:00', '{day} at {hour}:00', '{day} um {hour}:00'], day: ['Kdy', 'When', 'Wann'], hour: ['V kolik hodin', 'At what hour', 'Um wie viel Uhr'], who: ['Kdo to dostane (jen lidé, kteří do appky smějí, nejvýš {n})', 'Who gets it (only people who may enter the app, {n} at most)', 'Wer sie bekommt (nur Personen mit Zugang zur App, höchstens {n})'], set: ['Rozvrh a příjemci', 'Schedule and people', 'Zeitplan und Empfänger'], save: ['Uložit', 'Save', 'Speichern'], nobodyIn: ['Do appky zatím nikdo nesmí.', 'Nobody may enter the app yet.', 'Noch hat niemand Zugang zur App.'],
  try: ['Vyzkoušet nanečisto', 'Dry run', 'Probelauf'], on: ['Zapnout', 'Switch on', 'Einschalten'], stop: ['Zastavit', 'Stop', 'Anhalten'], now: ['Spustit teď', 'Run now', 'Jetzt starten'], tryFirst: ['Zapnout jde až po běhu nanečisto. Po změně názvu nebo příjemců ho zopakujte.', 'It can be switched on only after a dry run. Repeat it after a change of the name or of the people.', 'Einschalten geht erst nach einem Probelauf. Wiederholen Sie ihn nach einer Änderung des Namens oder der Empfänger.'], tooMany: ['Vyberte aspoň jednoho a nejvýš {n} lidí.', 'Choose at least one person and {n} at most.', 'Wählen Sie mindestens eine und höchstens {n} Personen.'], stale: ['Nic se nespustilo: práce mezitím běžela, běží, nebo ji někdo zastavil. Takhle je to teď.', 'Nothing was started: the job has run in the meantime, is running, or somebody stopped it. This is how it is now.', 'Nichts wurde gestartet: Die Aufgabe lief inzwischen, läuft gerade oder wurde angehalten. So ist es jetzt.'],
  dry: ['Nanečisto: nic se neposlalo', 'Dry run: nothing was sent', 'Probelauf: Nichts wurde gesendet'], dryNote: ['Tohle by teď odešlo.', 'This would be sent now.', 'Das würde jetzt gesendet.'], dryNothing: ['Appka teď nemá co poslat, nikdo by nic nedostal.', 'The app has nothing to send now, nobody would get anything.', 'Die App hat gerade nichts zu senden, niemand bekäme etwas.'], to: ['Komu', 'To', 'An'], subject: ['Předmět', 'Subject', 'Betreff'], back: ['Zpět na appku', 'Back to the app', 'Zurück zur App'],
  secret: ['Je připravený přehled', 'The overview is ready', 'Die Übersicht ist fertig'], open: ['Otevřít appku', 'Open the app', 'App öffnen'], footer: ['Poslala nástěnka vaší firmy, text napsala appka {app}. Dostáváte to, protože vás vybral správce.', 'Sent by the desk of your company, the text was written by the app {app}. You get it because an administrator chose you.', 'Gesendet von der Startseite Ihrer Firma, den Text schrieb die App {app}. Sie erhalten dies, weil ein Administrator Sie ausgewählt hat.'], footerOwner: ['Poslala nástěnka vaší firmy. Dostáváte to, protože za appku {app} odpovídáte.', 'Sent by the desk of your company. You get it because you are responsible for the app {app}.', 'Gesendet von der Startseite Ihrer Firma. Sie erhalten dies, weil Sie für die App {app} verantwortlich sind.'],
  failed: ['práce, kterou dělá sama, se nepovedla', 'a job it does by itself did not work', 'eine Aufgabe, die sie von selbst macht, ist fehlgeschlagen'], stopped: ['práce, kterou dělá sama, se vypnula', 'a job it does by itself was switched off', 'eine Aufgabe, die sie von selbst macht, wurde ausgeschaltet'], stoppedNote: ['Znovu ji zapnete na stránce appky.', 'You switch it on again on the page of the app.', 'Sie schalten sie auf der Seite der App wieder ein.'],
  limit: ['Na bezplatném účtu Cloudflare má přednost hlídání: za pět minut zkusí nejvýš {n} appek, a když jich je s důležitostí Kritická víc, střídají se. Když jich je přes {many}, nemusí se vejít práce pro víc lidí než {few}. Pomůže méně příjemců nebo placený účet.', 'On the free Cloudflare the watching goes first: it tries {n} apps in five minutes at most, and when more of them have the importance Critical, they take turns. With more than {many} of these there may be no room for a job for more people than {few}. Fewer people or the paid account help.', 'Beim kostenlosen Cloudflare hat die Überwachung Vorrang: Sie prüft in fünf Minuten höchstens {n} Apps, und wenn mehr davon die Wichtigkeit Kritisch haben, wechseln sie sich ab. Bei mehr als {many} solchen Apps passt eine Aufgabe für mehr Personen als {few} vielleicht nicht hinein. Weniger Empfänger oder das bezahlte Konto helfen.'],
  'w-started': ['právě běží', 'running now', 'läuft gerade'], 'w-sent': ['odesláno', 'sent', 'gesendet'], 'w-some': ['část příjemců zprávu nedostala', 'some of the people did not get the message', 'ein Teil der Empfänger bekam die Nachricht nicht'], 'w-nothing': ['nebylo co poslat', 'nothing to send', 'nichts zu senden'], 'w-held': ['neběžela, appka nebo práce byla zastavená', 'did not run, the app or the job was stopped', 'lief nicht, die App oder die Aufgabe war angehalten'], 'w-missed': ['nestihlo se; když se to opakuje, pomůže placený účet Cloudflare, méně příjemců jen u práce, která jich má hodně', 'there was no room for it in time; if it happens again, the paid Cloudflare will help, fewer people only for a job that has many of them', 'nicht rechtzeitig geschafft; wenn es wieder passiert, hilft das bezahlte Cloudflare, weniger Empfänger nur bei einer Aufgabe mit vielen'], 'w-lost': ['přerušilo se to, nevíme, jestli zpráva odešla', 'it was interrupted, we do not know whether the message was sent', 'es wurde unterbrochen, wir wissen nicht, ob die Nachricht gesendet wurde'],
  'w-nobody': ['nemá komu psát', 'there is nobody to write to', 'es gibt keine Empfänger'], 'w-no-mail': ['e-mail se nepodařilo odeslat, nebo odesílání není nastavené', 'the e-mail could not be sent, or sending is not set up', 'die E-Mail konnte nicht gesendet werden, oder der Versand ist nicht eingerichtet'], 'w-no-way-in': ['appka nás nepustila dovnitř, nebo práce ještě neumí', 'the app did not let us in, or it knows no jobs yet', 'die App ließ uns nicht hinein, oder sie kennt noch keine Aufgaben'], 'w-unreached': ['appka neodpověděla', 'the app did not answer', 'die App antwortete nicht'], 'w-bad-jobs': ['appka má seznam prací špatně napsaný', 'the list of jobs in the app is wrong', 'die Aufgabenliste der App ist fehlerhaft'], 'w-gone': ['appka ji už nenabízí', 'the app no longer offers it', 'die App bietet sie nicht mehr an'], 'w-changed': ['v appce se změnil její název, načtěte ji z appky znovu', 'its name in the app has changed, read it from the app again', 'ihr Name in der App hat sich geändert, lesen Sie sie neu aus der App'], 'w-failed': ['v appce skončila chybou', 'it ended with an error in the app', 'sie endete in der App mit einem Fehler'], 'w-bad-result': ['appka vrátila něco, co se nedá poslat', 'the app returned something that cannot be sent', 'die App lieferte etwas, das nicht gesendet werden kann'], 'w-too-late': ['nedoběhla včas, nevíme, jestli v appce něco udělala', 'it did not finish in time, we do not know whether it did something in the app', 'sie wurde nicht rechtzeitig fertig, wir wissen nicht, ob sie in der App etwas getan hat'],
});

const PATH = '/__teamwain/jobs', ASK_MS = 10_000, RUN_MS = 25_000, ANSWER_MAX = 128 * 1024; // the lock of an app gives a job 20 s
const JOBS_MAX = 5, PEOPLE_MAX = 20, LINE_MAX = 120, TEXT_MAX = 10_000, JOB_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HOUR = 3_600_000, DAY = 24 * HOUR, STUCK_MS = 10 * 60_000, OFF_AFTER = 3;
const ROUND = { free: 5, paid: 50 }, FREE_MOST = 50, AT_ONCE = 5, SPARE = 2, START = 3;
/** What Settings say about the free plan, counted from the same numbers as the round (measured in office-watch-many.mjs): `few` = the most people of a job that fits also when the watching takes all it may, `many` = the most critical apps next to which even a job for PEOPLE_MAX fits. The 1 is the question when the apps were put out. */
const FREE = { n: looksOf(FREE_MOST), few: FREE_MOST - SPARE - 1 - START - looksOf(FREE_MOST), many: FREE_MOST - SPARE - 1 - START - PEOPLE_MAX };
/** The most questions to the database one job can need, up to the last word about it. run = claim, readers, `settle` (3), its owner. What does not fit is not even begun, so nothing breaks off without a result. */
const ASKS = { run: 6, missed: 5, lost: 4, held: 1 };
const REFUSED = [301, 302, 303, 307, 308, 401, 403, 404, 405];
/** What the lock of an app may say; everything else is a plain failure. */
const SAID = { 'too-late': 'too-late', 'bad-result': 'bad-result', 'bad-jobs': 'bad-jobs', 'unknown-job': 'gone' };

const iso = (ms) => new Date(ms).toISOString(), some = (r) => (r.meta?.changes ?? r.changes) > 0;
/** Letters that turn the direction of a text or cannot be seen: a name could pretend to be another one. */
const plain = (s) => s.normalize('NFC').replace(/[\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, '');
const lineOf = (v) => (typeof v === 'string' && v.length <= LINE_MAX ? oneLine(plain(v)) : '');
const textOf = (v) => (typeof v === 'string' && v.length <= TEXT_MAX ? plain(v).replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').trim() : '');

export const jobsAllowed = async (db) => await setting(db, 'app_jobs', false) === true;
/** A database without migration 0022 has no jobs and everything else works as before. */
const hasJobs = async (db) => Boolean(await db.prepare("SELECT 1 AS yes FROM sqlite_master WHERE type = 'table' AND name = 'app_jobs'").first());
/** May the app of the job `j` do anything now? The lock of an app does not ask this for a machine, so it is asked here. */
const MAY_RUN = "NOT EXISTS (SELECT 1 FROM cards c WHERE c.aud = j.aud AND c.state <> 'running') AND EXISTS (SELECT 1 FROM stop WHERE closed = 0)";
/** The people of the job who may enter its app right now. */
const GETS = 'FROM app_job_people r JOIN people p ON p.email = r.email JOIN grants g ON g.email = r.email AND g.aud = j.aud WHERE r.job_id = j.id';
const JOB = `SELECT j.*, a.name, COALESCE((SELECT url FROM cards WHERE aud = j.aud), '') AS url, ${MAY_RUN} AS may, (SELECT COUNT(*) ${GETS}) AS people FROM app_jobs j JOIN apps a ON a.aud = j.aud`;

const zoneOf = async (db) => (await setting(db, 'hours', HOURS))?.zone ?? HOURS.zone;
/** The first `hour`:00 on the clock of the company after `now`, on the given day of the week (0 = any); summer and winter time do not move it. `ran` = the time of the run that is just being used up: its day is over, so a schedule moved to a later hour does not send twice in one day. */
export function nextAt(now, day, hour, zone, ran = null) {
  const dateOf = (ms) => Date.parse(new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short' }).format(new Date(ms))), today = dateOf(now), used = ran === null ? null : dateOf(Date.parse(ran));
  for (let i = 0; i <= 8; i += 1) {
    const date = new Date(today + i * DAY), at = fromZone(`${iso(date).slice(0, 10)}T${String(hour).padStart(2, '0')}:00`, zone);
    if (at > now && date.getTime() !== used && (day === 0 || (date.getUTCDay() || 7) === day)) return at;
  }
  throw new Error('no-time');
}
/** The time of the last run, when people may have got something then: its day is used up for a schedule somebody changes later that day. */
const sentAt = (job) => (['started', 'sent', 'some', 'nothing', 'lost'].includes(job.result) ? job.last_at : null);
const dayName = (lang, day) => (day === 0 ? T(lang)('every') : new Intl.DateTimeFormat(lang, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 4 + day)))); // 4 January 2026 was a Sunday
export const timeOf = (lang, { day, hour }) => T(lang)('at', { day: dayName(lang, day), hour });

/** One question to the app as the machine of the company. @returns {Promise<{ said: object }|{ why: string }>} */
async function askApp(ctx, app, id) {
  const { WATCH_ID, WATCH_SECRET } = ctx.env, base = safeUrl(app.url);
  if (!WATCH_ID || !WATCH_SECRET || !base) return { why: 'no-way-in' };
  const headers = { 'CF-Access-Client-Id': WATCH_ID, 'CF-Access-Client-Secret': WATCH_SECRET }, starts = id !== undefined;
  try {
    const res = await ctx.fetch(new URL(PATH, base).href, { redirect: 'manual', signal: AbortSignal.timeout(starts ? RUN_MS : ASK_MS), ...(starts ? { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) } : { headers }) });
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body ?? []) { size += chunk.byteLength; if (size > ANSWER_MAX) return { why: 'bad-result' }; chunks.push(chunk); }
    let said = null;
    try { said = JSON.parse(await new Blob(chunks).text()); } catch { /* the page "Locked", or an app that answers everything with its own page */ }
    if (typeof said?.error === 'string') return { why: Object.hasOwn(SAID, said.error) ? SAID[said.error] : 'failed' };
    if (REFUSED.includes(res.status) || (res.ok && !said)) return { why: 'no-way-in' };
    return res.ok ? { said } : { why: 'failed' };
  } catch { return { why: starts ? 'too-late' : 'unreached' }; } // started and not answered: nobody knows whether it ran
}

/** What the app offers now, checked again here: the code of an app can say anything. */
async function offered(ctx, app) {
  const { said, why } = await askApp(ctx, app);
  if (why) return { why };
  const jobs = Array.isArray(said.jobs) ? said.jobs.map((j) => ({ id: j?.id, title: lineOf(j?.title) })) : null;
  const right = jobs && jobs.length <= JOBS_MAX && new Set(jobs.map((j) => j.id)).size === jobs.length && jobs.every((j) => typeof j.id === 'string' && JOB_ID.test(j.id) && j.title);
  return right ? { jobs } : { why: 'bad-jobs' };
}

/** Starts one job, only while the app still calls it what the administrator saw. @returns {Promise<{ made: { subject: string, text: string }|null }|{ why: string }>} */
async function wake(ctx, job) {
  const { jobs, why } = await offered(ctx, job);
  if (why) return { why };
  const now = jobs.find((j) => j.id === job.job);
  if (!now) return { why: 'gone' };
  if (now.title !== job.title) return { why: 'changed' };
  const done = await askApp(ctx, job, job.job);
  if (done.why) return done;
  if (done.said.result === null) return { made: null };
  const subject = lineOf(done.said.result?.subject), text = textOf(done.said.result?.text);
  return subject && text ? { made: { subject, text } } : { why: 'bad-result' };
}

/** The message as people get it. Of an app with sensitive data nothing the app wrote is in it. */
function messageOf(lang, job, made, sensitive) {
  const t = T(lang), app = oneLine(job.name), said = sensitive ? { subject: t('secret'), text: t('secret') } : made;
  return { subject: `${app}: ${said.subject}`, heading: said.subject, plain: said.text, footer: [t('footer', { app })], cta: { label: t('open'), url: safeUrl(job.url) } };
}
/** Who gets it and whether the data are sensitive, read after the app has answered: a lot may change while it works. */
const readers = async (db, id, isOn) => (await db.prepare(`${SECRET}SELECT r.email, j.aud IN (SELECT aud FROM secret) AS sensitive FROM app_jobs j, app_job_people r JOIN people p ON p.email = r.email JOIN grants g ON g.email = r.email AND g.aud = j.aud WHERE r.job_id = j.id AND j.id = ? AND j.is_on >= ? AND ${MAY_RUN} ORDER BY r.email`).bind(id, Number(isOn)).all()).results;

/** How a run ended. It counts only for the run that began at `at`, so a second alarm says nothing twice. `off` = the job is switched off at once; three failures in a row do that too. */
async function settle(ctx, job, at, result, { bad = false, off = false } = {}) {
  const fails = bad ? job.fails + 1 : 0, ends = off || fails >= OFF_AFTER, told = bad || off || result === 'some', { db } = ctx, mine = "id = ? AND result = 'started' AND last_at = ?";
  const done = await db.batch([
    ...(told ? [db.prepare(`INSERT INTO notices (at, aud, kind, facts, urgent) ${SECRET}SELECT ?, aud, ?, json_object('job', CASE WHEN aud IN (SELECT aud FROM secret) THEN '' ELSE ? END, 'why', ?), 1 FROM app_jobs WHERE ${mine}`).bind(iso(ctx.now), ends ? 'job-off' : 'job-failed', job.title, result, job.id, at)] : []),
    ...(ends ? [db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, 'office', 'job-off', ? FROM app_jobs WHERE is_on = 1 AND ${mine}`).bind(iso(ctx.now), job.name, job.id, at)] : []),
    db.prepare(`UPDATE app_jobs SET result = ?, fails = ?${ends ? ', is_on = 0, next_at = NULL' : ''} WHERE ${mine}`).bind(result, fails, job.id, at),
  ]);
  if (told && some(done.at(-1))) await tellOwner(ctx, job, result, ends);
}
/** Whoever is responsible for the app hears it too; an administrator gets it with the other news. */
async function tellOwner(ctx, job, why, ends) {
  try {
    const who = await ctx.db.prepare(`${SECRET}SELECT p.email, o.aud IN (SELECT aud FROM secret) AS sensitive FROM owners o JOIN people p ON p.email = COALESCE(o.owner, o.deputy) WHERE o.aud = ? AND p.role <> 'admin'`).bind(job.aud).first();
    if (!who) return;
    const t = T(ctx.lang), app = oneLine(job.name), title = t(ends ? 'stopped' : 'failed'), secret = who.sensitive === 1; // who is responsible need not be let in, so not even the name of the job
    await mailPeople(ctx, [who.email], { subject: `${app}: ${title}`, heading: `${app}: ${title}`, plain: `${secret ? '' : `${job.title}: `}${t(`w-${why}`)}.`, footer: [t('footerOwner', { app })] });
  } catch (e) { console.log(JSON.stringify({ event: 'job-owner-not-told', error: String(e?.name) })); }
}

/** One run that is already written down as started at `at`. */
async function runOne(ctx, job, at) {
  const bad = (why) => settle(ctx, job, at, why, { bad: true, off: ['gone', 'changed'].includes(why) });
  if (!ctx.env.MAIL || !ctx.env.MAIL_FROM) return bad('no-mail');
  if (!job.people) return bad('nobody');
  const { made, why } = await wake(ctx, job);
  if (why) return bad(why);
  if (!made) return settle(ctx, job, at, 'nothing');
  const to = await readers(ctx.db, job.id, true);
  if (!to.length) return settle(ctx, job, at, 'held'); // stopped, or everybody lost their access while the app worked
  const sent = await mailPeople(ctx, to.map((r) => r.email), messageOf(ctx.lang, job, made, to[0].sensitive === 1));
  return sent === 0 ? bad('no-mail') : settle(ctx, job, at, sent < to.length ? 'some' : 'sent');
}

/** What is due now. The last of all jobs of the core, so watching and the copies of data have asked everything they wanted before it (core.mjs). */
export async function round(all) {
  if (all.spent && all.spent.db + ASKS.held + 2 > all.spent.most - SPARE) return; // the office has used the questions of this round itself, not even the two below are left
  const { db } = all, known = Object.fromEntries((await db.prepare("SELECT key, value FROM settings WHERE key IN ('app_jobs', 'hours', 'look') UNION ALL SELECT 'table', 'true' FROM sqlite_master WHERE type = 'table' AND name = 'app_jobs'").all()).results.map((r) => [r.key, JSON.parse(r.value)])); // in one question, they are few
  if (known.app_jobs !== true || !known.table) return;
  const ctx = { ...all, company: known.look ?? {} }, at = iso(ctx.now), zone = known.hours?.zone ?? HOURS.zone, most = ctx.spent?.most ?? FREE_MOST, limit = most > FREE_MOST ? ROUND.paid : ROUND.free;
  const due = (await db.prepare(`${JOB} WHERE (j.is_on = 1 AND j.next_at <= ? AND j.result <> 'started') OR (j.result = 'started' AND j.last_at <= ?) ORDER BY j.next_at <= ?, j.next_at, j.id LIMIT 100`).bind(at, iso(ctx.now - STUCK_MS), iso(ctx.now - HOUR)).all()).results;
  const later = (j) => iso(nextAt(ctx.now, j.day, j.hour, zone, j.next_at));
  /** The next time goes forward first; only one alarm can do it, and a run that breaks off is never repeated. An app stopped since the round began is not woken: the next round says it was held. */
  const claim = async (j) => some(await db.prepare(`UPDATE app_jobs AS j SET next_at = ?, last_at = ?, result = 'started' WHERE id = ? AND is_on = 1 AND next_at = ? AND day = ? AND hour = ? AND result <> 'started' AND ${MAY_RUN}`).bind(later(j), at, j.id, j.next_at, j.day, j.hour).run());
  const runs = [], rest = [];
  let left = most - SPARE - (ctx.spent?.n ?? 0), asks = most - SPARE - (ctx.spent?.db ?? 0);
  for (const j of due) {
    const late = j.is_on === 1 && ctx.now - Date.parse(j.next_at) >= HOUR, need = START + j.people; // the list, the start, a word to the owner, and every e-mail
    if (j.result === 'started') rest.push(['lost', () => settle(ctx, j, j.last_at, 'lost', { bad: true })]);
    else if (!j.may) rest.push(['held', () => db.prepare("UPDATE app_jobs SET next_at = ?, last_at = ?, result = 'held' WHERE id = ? AND is_on = 1 AND next_at = ?").bind(later(j), at, j.id, j.next_at).run()]);
    else if (late) rest.push(['missed', async () => { if (await claim(j)) await settle(ctx, j, at, 'missed', { bad: true }); }]);
    else if (runs.length < limit && need <= left && ASKS.run <= asks) { left -= need; asks -= ASKS.run; runs.push(async () => { if (await claim(j)) await runOne(ctx, j, at); }); } // the others wait five minutes, the oldest first
  }
  const careful = async (work) => { try { await work(); } catch (e) { console.log(JSON.stringify({ event: 'app-job-broke', error: String(e?.name) })); } }; // what stays "started" is said as lost
  for (let i = 0; i < runs.length; i += AT_ONCE) await Promise.all(runs.slice(i, i + AT_ONCE).map(careful));
  for (const [what, work] of rest) if (ASKS[what] <= asks) { asks -= ASKS[what]; await careful(work); }
}

const oneJob = (db, id) => db.prepare(`${JOB} WHERE j.id = ?`).bind(id).first();
const log = (db, actor, action, id, at) => db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, ?, ?, a.name FROM app_jobs j JOIN apps a ON a.aud = j.aud WHERE j.id = ? AND ${ADMIN}`).bind(at, actor, action, id, actor);

async function load(ctx, { aud, actor }) {
  const { db } = ctx, app = isAud(aud) ? await oneApp(db, aud) : null, free = app && await db.prepare(`SELECT ${MAY_RUN} AS may FROM apps j WHERE j.aud = ?`).bind(aud).first();
  if (!free?.may) return { error: 'held' };
  const { jobs, why } = await offered(ctx, app);
  if (why) return { error: why };
  const ids = JSON.stringify(jobs.map((j) => j.id)), names = JSON.stringify(jobs.map((j) => [j.id, j.title])), moved = 'EXISTS (SELECT 1 FROM json_each(?) x WHERE json_extract(x.value, \'$[0]\') = app_jobs.job AND json_extract(x.value, \'$[1]\') <> app_jobs.title)';
  await db.batch([
    db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, ?, 'job-off', ? FROM app_jobs WHERE aud = ? AND is_on = 1 AND (job NOT IN (SELECT value FROM json_each(?)) OR ${moved}) AND ${ADMIN}`).bind(iso(ctx.now), actor, app.name, aud, ids, names, actor),
    db.prepare(`DELETE FROM app_jobs WHERE aud = ? AND is_on = 0 AND job NOT IN (SELECT value FROM json_each(?)) AND ${ADMIN}`).bind(aud, ids, actor),
    db.prepare(`UPDATE app_jobs SET is_on = 0, next_at = NULL, result = 'gone' WHERE aud = ? AND job NOT IN (SELECT value FROM json_each(?)) AND ${ADMIN}`).bind(aud, ids, actor),
    db.prepare(`UPDATE app_jobs SET result = '' WHERE aud = ? AND result = 'gone' AND job IN (SELECT value FROM json_each(?)) AND ${ADMIN}`).bind(aud, ids, actor), // it is back
    ...jobs.map((j) => db.prepare(`INSERT INTO app_jobs (aud, job, title) SELECT ?, ?, ? WHERE ${ADMIN} ON CONFLICT (aud, job) DO UPDATE SET title = excluded.title, is_on = 0, next_at = NULL, version = version + 1 WHERE title <> excluded.title`).bind(aud, j.id, j.title, actor)),
  ]);
  return {};
}

/** Runs the job and sends nothing: what would go now and to whom. */
async function dryRun(ctx, { id, actor }) {
  const { db } = ctx, job = await oneJob(db, id);
  if (!job?.may) return { error: 'held' };
  if (!ctx.env.MAIL || !ctx.env.MAIL_FROM) return { error: 'no-mail' }; // "this would be sent now" would not be true
  if (!job.people) return { error: 'nobody' };
  const { made, why } = await wake(ctx, job);
  if (why) return { error: why };
  const to = await readers(db, id, false);
  if (!to.length) return { error: 'held' };
  await db.prepare(`UPDATE app_jobs SET tried = version WHERE id = ? AND version = ? AND ${ADMIN}`).bind(id, job.version, actor).run(); // changed in the meantime = this is not what the administrator is about to see
  const { subject, plain: text } = made ? messageOf(ctx.lang, job, made, to[0].sensitive === 1) : {};
  return { to: to.map((r) => r.email), nothing: !made, subject, text };
}

/** `was` = the last run the page showed: the second tap of the same button starts nothing. `version` = the title and the people it showed: a job changed meanwhile is not sent from an old page. */
async function runNow(ctx, { id, actor, was, version }) {
  const { db } = ctx, at = iso(ctx.now), job = await oneJob(db, id);
  // Its time has already come and it only waits for the next round: this is that run, the round must not send it again.
  if (!job || !some(await db.prepare(`UPDATE app_jobs AS j SET next_at = CASE WHEN next_at <= ? THEN ? ELSE next_at END, last_at = ?, result = 'started' WHERE id = ? AND is_on = 1 AND result <> 'started' AND COALESCE(last_at, '') = ? AND version = ? AND ${MAY_RUN} AND ${ADMIN}`).bind(at, iso(nextAt(ctx.now, job.day, job.hour, await zoneOf(db), job.next_at <= at ? job.next_at : null)), at, id, was, Number(version) || 0, actor).run())) return { error: 'stale' };
  await log(db, actor, 'job-now', id, at).run();
  await runOne(ctx, job, at);
  return {};
}

const DOES = { load, try: dryRun, now: runNow };
/** Only for the administration, through the core: it alone has the key to the apps and sends e-mails. */
export async function appJobs(ctx, { what, ...rest }) {
  if (!Object.hasOwn(DOES, what) || !await jobsAllowed(ctx.db) || !await hasJobs(ctx.db) || !await isAdmin(ctx.db, rest.actor)) return { error: 'held' };
  return DOES[what](ctx, rest);
}

/** For the papers: what runs by itself and how many people get it; null = an older database. */
export async function jobsOn(db) {
  if (!await hasJobs(db)) return null;
  return await jobsAllowed(db) ? (await db.prepare(`${JOB} WHERE j.is_on = 1 ORDER BY a.name COLLATE NOCASE, j.id`).all()).results : [];
}

const select = (label, name, options, chosen) => `<label>${esc(label)}<select name="${name}">${options.map(([value, text]) => `<option value="${value}"${value === chosen ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
function jobHtml(lang, j, people, chosen, zone, now) {
  const t = T(lang), on = j.is_on === 1, fields = { id: j.id }, tried = j.tried === j.version;
  const note = [t(on ? 'isOn' : 'isOff'), timeOf(lang, j), t('gets', { n: chosen.length }), on && j.may && t(j.next_at <= iso(now) ? 'waits' : 'next', { at: when(j.next_at, lang, zone) }), j.last_at ? t('last', { at: when(j.last_at, lang, zone), how: t(`w-${j.result}`) }) : j.result && t(`w-${j.result}`)].filter(Boolean).join(' · ');
  const buttons = `<div class="buttons">${j.may && j.url ? act('job-try', fields, t('try')) : ''}${on ? (j.may ? act('job-now', { ...fields, was: j.last_at ?? '', version: j.version }, t('now')) : '') + act('job-stop', fields, t('stop')) : tried ? act('job-on', fields, t('on'), { main: true }) : ''}</div>`;
  const hours = Array.from({ length: 24 }, (_, h) => [h, `${h}:00`]), days = Array.from({ length: 8 }, (_, d) => [d, dayName(lang, d)]);
  const who = people.length ? `<p>${esc(t('who', { n: PEOPLE_MAX }))}</p>${people.map((p) => check(p, 'who', chosen.includes(p)).replace('value="yes"', () => `value="${esc(p)}"`)).join('')}` : `<p>${esc(t('nobodyIn'))}</p>`;
  return `${rows([row(j.title, note, buttons)])}<details><summary>${esc(t('set'))}</summary>${form('job-save', fields, select(t('day'), 'day', days, j.day) + select(t('hour'), 'hour', hours, j.hour) + who + button(t('save')))}</details>`;
}
async function onApp({ db, lang, now }, app) {
  if (!await jobsAllowed(db) || !await hasJobs(db)) return '';
  const t = T(lang), jobs = (await db.prepare(`${JOB} WHERE j.aud = ? ORDER BY j.id`).bind(app.aud).all()).results, people = await peopleOf(db, app.aud), zone = await zoneOf(db);
  const free = await db.prepare(`SELECT ${MAY_RUN} AS may FROM apps j WHERE j.aud = ?`).bind(app.aud).first(), open = free?.may === 1 && Boolean(safeUrl(app.url));
  const chosen = Map.groupBy((await db.prepare('SELECT r.job_id, r.email FROM app_job_people r JOIN app_jobs j ON j.id = r.job_id WHERE j.aud = ?').bind(app.aud).all()).results, (r) => r.job_id);
  const list = jobs.map((j) => jobHtml(lang, j, people, (chosen.get(j.id) ?? []).map((r) => r.email), zone, now)).join('');
  return section(t('title'), `${open ? '' : `<p>${esc(t('notNow'))}</p>`}${list || `<p>${esc(t('none'))}</p>`}${jobs.length ? `<p>${esc(t('tryFirst'))}</p>` : ''}${open ? act('job-load', { aud: app.aud }, t('load')) : ''}`, t('note'));
}

const idOf = (f) => (/^\d{1,12}$/.test(f.get('id')) ? Number(f.get('id')) : null);
/** Every change is refused while the whole thing is off; only stopping always works. */
const change = (run, always = false) => ({ run: async (ctx, f) => (await hasJobs(ctx.db) && (always || await jobsAllowed(ctx.db)) ? run(ctx, f, idOf(f)) : T(ctx.lang)('off')) });
const core = async (ctx, what) => { const said = ctx.env.CORE ? await ctx.env.CORE.appJobs({ ...what, actor: ctx.me }) : { error: 'no-way-in' }; const t = T(ctx.lang); return said.error === 'stale' ? { stale: t('stale') } : said.error ? t(`w-${said.error}`) : said; };
const failed = (said) => typeof said === 'string' || Boolean(said.stale);

const actions = {
  'job-load': change(async (ctx, f) => { if (!isAud(f.get('aud'))) return 'invalid'; const said = await core(ctx, { what: 'load', aud: f.get('aud') }); return failed(said) ? said : null; }),
  'job-now': change(async (ctx, f, id) => { if (id === null) return 'invalid'; const said = await core(ctx, { what: 'now', id, was: String(f.get('was') ?? ''), version: Number(f.get('version')) }); return failed(said) ? said : null; }),
  'job-try': change(async (ctx, f, id) => {
    const job = id !== null && await oneJob(ctx.db, id);
    if (!job) return 'invalid';
    const said = await core(ctx, { what: 'try', id }), t = T(ctx.lang);
    if (failed(said)) return said;
    const shown = said.nothing ? '' : `${rows([row(t('subject'), said.subject), row(t('to'), said.to.join(', '))])}<pre>${esc(said.text)}</pre>`;
    return { file: page({ lang: ctx.lang, title: t('dry'), look: ctx.look, body: head(t('dry'), t(said.nothing ? 'dryNothing' : 'dryNote')) + shown + `<div class="buttons">${link(`/app?id=${job.aud}`, t('back'))}</div>` }) };
  }),
  'job-save': change(async ({ db, me, lang, now }, f, id) => {
    const job = id !== null && await oneJob(db, id), [day, hour] = ['day', 'hour'].map((k) => (/^\d{1,2}$/.test(f.get(k)) ? Number(f.get(k)) : -1)), who = [...new Set(f.getAll('who'))];
    if (!job || day < 0 || day > 7 || hour < 0 || hour > 23) return 'invalid';
    if (!who.length || who.length > PEOPLE_MAX) return T(lang)('tooMany', { n: PEOPLE_MAX });
    const may = await peopleOf(db, job.aud), chosen = JSON.stringify(who);
    if (who.some((p) => !may.includes(p))) return 'invalid';
    await db.batch([
      log(db, me, 'job-set', id, iso(now)),
      db.prepare(`UPDATE app_jobs SET day = ?, hour = ?, next_at = CASE WHEN is_on = 1 AND (next_at <= ? OR (day = ? AND hour = ?)) THEN next_at WHEN is_on = 1 THEN ? END WHERE id = ? AND ${ADMIN}`).bind(day, hour, iso(now), day, hour, iso(nextAt(now, day, hour, await zoneOf(db), sentAt(job))), id, me), // a run that is already due still happens and the same day and hour move nothing; one that has gone out today is not sent again today
      db.prepare(`DELETE FROM app_job_people WHERE job_id = ? AND email NOT IN (SELECT value FROM json_each(?)) AND ${ADMIN}`).bind(id, chosen, me),
      db.prepare(`INSERT INTO app_job_people (job_id, email) SELECT j.id, g.email FROM app_jobs j JOIN grants g ON g.aud = j.aud WHERE j.id = ? AND g.email IN (SELECT value FROM json_each(?)) AND NOT EXISTS (SELECT 1 FROM app_job_people r WHERE r.job_id = j.id AND r.email = g.email) AND ${ADMIN}`).bind(id, chosen, me),
      db.prepare(`UPDATE app_jobs SET is_on = 0, next_at = NULL WHERE id = ? AND version <> ? AND ${ADMIN}`).bind(id, job.version, me), // other people = another dry run
    ]);
    return null;
  }),
  'job-on': change(async ({ db, me, lang, now }, f, id) => {
    const job = id !== null && await oneJob(db, id);
    if (!job) return 'invalid';
    const [, done] = await db.batch([
      db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, ?, 'job-on', ? FROM app_jobs WHERE id = ? AND is_on = 0 AND tried = version AND day = ? AND hour = ? AND ${ADMIN}`).bind(iso(now), me, job.name, id, job.day, job.hour, me),
      db.prepare(`UPDATE app_jobs SET is_on = 1, fails = 0, next_at = ? WHERE id = ? AND is_on = 0 AND tried = version AND day = ? AND hour = ? AND ${ADMIN}`).bind(iso(nextAt(now, job.day, job.hour, await zoneOf(db), sentAt(job))), id, job.day, job.hour, me),
    ]);
    return some(done) || job.is_on === 1 ? null : T(lang)('tryFirst');
  }),
  'job-stop': change(async ({ db, me, now }, f, id) => {
    if (id === null) return 'invalid';
    await db.batch([log(db, me, 'job-off', id, iso(now)), db.prepare(`UPDATE app_jobs SET is_on = 0, next_at = NULL WHERE id = ? AND ${ADMIN}`).bind(id, me)]);
    return null;
  }, true),
};

export const appJobsPart = part({
  id: 'app-jobs', onApp, actions,
  settings: async ({ db, lang }) => {
    if (!await hasJobs(db)) return '';
    const t = T(lang), free = await setting(db, 'paid', false) !== true;
    return section(t('settings'), `<p>${esc(t(await jobsAllowed(db) ? 'ready' : 'off'))}</p>${free ? `<p>${esc(t('limit', FREE))}</p>` : ''}`);
  },
  says: (n, lang) => { const t = T(lang); return ['job-failed', 'job-off'].includes(n.kind) ? { title: t(n.kind === 'job-off' ? 'stopped' : 'failed'), note: `${n.facts.job ? `${n.facts.job}: ` : ''}${t(`w-${n.facts.why}`)}.${n.kind === 'job-off' ? ` ${t('stoppedNote')}` : ''}` } : null; },
  jobs: [{ id: 'app-jobs', every: 5, run: round }],
});
