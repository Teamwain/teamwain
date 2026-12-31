// T171 (#1373): what the apps do by themselves. For the first time something an app wrote leaves the office, so most of this tries to send it to a wrong person, twice, or with sensitive data. OFFLINE, invented people and apps.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP, JANA, OWNER, SIGNERS, createDb } from './internal-helpers.mjs';
import { EN, PETR, change, page } from './office-base.mjs';
import { withApps } from './office-watch.mjs';

const HOST = 'faktury.acme.workers.dev', MINUTE = 60_000, HOUR = 60 * MINUTE, url = `/app?id=${APP}`;
const MONDAY = Date.UTC(2027, 0, 4, 6, 0); // 7:00 in Prague, in winter
const setting = (w, key, value) => w.db.sqlite.prepare("INSERT INTO settings (key, value, at, actor) VALUES (?, ?, 'x', 'setup') ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value));
const job = (w, id = 1) => w.db.rows('SELECT * FROM app_jobs WHERE id = ?', id)[0];
const told = (w) => w.db.rows("SELECT kind, facts FROM notices WHERE kind LIKE 'job-%' ORDER BY id").map((n) => [n.kind, JSON.parse(n.facts).why]);
const act = (w, action, fields = {}) => change(w, url, { action, id: 1, ...(action === 'job-now' && { version: job(w, fields.id).version }), ...fields });
const save = (w, who, more = {}) => change(w, url, [['action', 'job-save'], ['id', more.id ?? 1], ['day', more.day ?? 1], ['hour', more.hour ?? 7], ...who.map((p) => ['who', p])]);
const grant = (w, email, aud = APP) => w.admin({ action: 'allow', email, aud });
/** The app `host` offers `offer.jobs` and answers a start with `offer.run()`; `w.ran` = every start. */
function offers(w, host, offer) {
  const before = w.net[host];
  w.net[host] = async (u, init) => {
    if (!String(u).endsWith('/__teamwain/jobs')) return before ? before(u, init) : Response.json({ ok: true, version: 'v1' });
    assert.deepEqual([init.redirect, init.headers['CF-Access-Client-Secret']], ['manual', 'made-up']);
    if (init.method !== 'POST') return offer.list ? offer.list() : Response.json({ jobs: offer.jobs });
    w.ran.push([host, JSON.parse(init.body).id]);
    return offer.run();
  };
  return offer;
}
/** The office with the jobs switched on, one job of the app Faktury read from it, nobody chosen yet. */
async function world(w) {
  await withApps(w); setting(w, 'app_jobs', true);
  w.ran = []; w.adminEnv.CORE = { appJobs: (x) => w.during(() => new w.core.ForAdmin(w.ctx, w.coreEnv).appJobs(x)) };
  w.offer = offers(w, HOST, { jobs: [{ id: 'overview', title: 'Weekly overview' }], run: () => Response.json({ result: { subject: 'Orders', text: 'Open: 3' } }) });
  await w.admin({ action: 'add', email: PETR, role: 'user' });
  await change(w, url, { action: 'job-load', aud: APP });
  w.at = async (ms) => { w.clock = ms; await w.jobs(); };
  w.toOthers = () => w.mails.filter((m) => /Orders|overview is ready|přehled/.test(m.subject)).map((m) => m.to);
  return w;
}
/** The same with the job chosen for Jana, tried and switched on for Monday 7:00. */
export async function running(w) { await world(w); await save(w, [JANA]); await act(w, 'job-try'); assert.equal((await act(w, 'job-on')).status, 303); w.ran.length = 0; w.mails.length = 0; return w; }

/** `n` more watched apps as Cloudflare would count them. */
export function moreApps(w, n, level) {
  w.watched = [];
  return Array.from({ length: n }, (_, i) => {
    const aud = i.toString(16).padStart(64, '0'), host = `app${i}.acme.workers.dev`; w.scripts[`app${i}`] = '1';
    w.db.sqlite.prepare('INSERT INTO apps VALUES (?, ?)').run(aud, `App ${i}`); w.db.sqlite.prepare("INSERT INTO cards (aud, url, level, updated_at) VALUES (?, ?, ?, 'x')").run(aud, `https://${host}/`, level); w.db.sqlite.prepare('INSERT INTO grants VALUES (?, ?)').run(aud, JANA);
    w.net[host] = async (u) => { if (!String(u).endsWith('/health')) return w.stranger(); w.watched.push(host); return Response.json({ ok: true, version: 'v1' }); }; offers(w, host, w.offer);
    return aud;
  });
}
/** A job that is on and due at `at`, for Jana. */
export const dueJob = (w, aud, at, name = 'overview') => { w.db.sqlite.prepare("INSERT INTO app_jobs (aud, job, title, is_on, tried, next_at) VALUES (?, ?, 'Weekly overview', 1, 2, ?)").run(aud, name, new Date(at).toISOString()); w.db.sqlite.prepare('INSERT INTO app_job_people SELECT id, ? FROM app_jobs WHERE aud = ? AND job = ?').run(JANA, aud, name); };
/** The database of the free Cloudflare: the question after the fiftieth in one round is refused. */
export function freeDb(w) {
  Object.defineProperty(w.db, 'down', { get: () => w.capped && w.db.queries >= 50 });
  w.round = async (ms) => { w.clock = ms; w.db.queries = 0; w.capped = true; try { await w.jobs(); } finally { w.capped = false; } };
}
/** A round now and one five minutes later with that database: of two changed files each has its turn (T254, #1573). */
export const twoRounds = async (w) => { if (!w.round) freeDb(w); for (let i = 0; i < 2; i += 1) { if (i) w.clock += 5 * MINUTE; await w.round(Math.floor(w.clock / (5 * MINUTE)) * 5 * MINUTE); } };

export const APP_JOB_SCENARIOS = {
  'app jobs: a new one is off, and cannot be switched on before a dry run that sends nothing': async (w) => {
    await world(w); assert.deepEqual([job(w).is_on, job(w).title], [0, 'Weekly overview']);
    assert.equal((await act(w, 'job-on')).status, 400); assert.match((await act(w, 'job-try')).text, /nobody to write to/); assert.equal(w.ran.length, 0, 'without people it does not even start');
    await save(w, [JANA]); assert.equal((await act(w, 'job-on')).status, 400); assert.equal(job(w).is_on, 0);
    const dry = await act(w, 'job-try'); assert.equal(dry.status, 200); assert.match(dry.text, /nothing was sent/); assert.match(dry.text, /Faktury: Orders/); assert.ok(dry.text.includes(JANA) && dry.text.includes('Open: 3'));
    assert.deepEqual([w.mails.length, w.ran.length, job(w).last_at], [0, 1, null]);
    assert.equal((await act(w, 'job-on')).status, 303); assert.equal(job(w).next_at, new Date(MONDAY).toISOString()); assert.match((await page(w, url)).text, /What it does by itself[^]*Weekly overview[^]*On · Monday at 7:00 · people who get it: 1/);
    assert.deepEqual(w.db.rows("SELECT action FROM history WHERE action LIKE 'job-%' ORDER BY id").map((r) => r.action), ['job-set', 'job-on']);
  },
  'app jobs: other people or another name switch it off until the next dry run': async (w) => {
    await running(w); await grant(w, PETR); await save(w, [JANA], { hour: 8 }); assert.equal(job(w).is_on, 1, 'another hour is no reason');
    await save(w, [JANA, PETR]); assert.equal(job(w).is_on, 0); assert.equal((await act(w, 'job-on')).status, 400);
    await act(w, 'job-try'); await act(w, 'job-on'); assert.equal(job(w).is_on, 1);
    w.offer.jobs = [{ id: 'overview', title: 'All wages' }]; await change(w, url, { action: 'job-load', aud: APP }); assert.deepEqual([job(w).title, job(w).is_on], ['All wages', 0]); assert.equal((await act(w, 'job-on')).status, 400);
    await act(w, 'job-try'); await act(w, 'job-on'); w.offer.jobs = [{ id: 'overview', title: 'Something else' }]; w.ran.length = 0; await w.at(MONDAY);
    assert.deepEqual([w.ran.length, w.toOthers(), job(w).is_on, told(w)], [0, [], 0, [['job-off', 'changed']]], 'also when nobody has read the new name yet');
  },
  'app jobs: two alarms at once are one message, and a crash after sending is no second one': async (w) => {
    await running(w); w.clock = MONDAY; await Promise.all([w.jobs(), w.jobs()]); assert.deepEqual([w.ran.length, w.toOthers()], [1, [JANA]]);
    await w.tick(30); assert.deepEqual([w.toOthers(), job(w).result], [[JANA], 'sent']);
    const { batch } = w.db, next = MONDAY + 7 * 24 * HOUR; w.mails.length = 0; w.coreEnv.MAIL.send = async (m) => { w.mails.push(m); w.db.batch = async () => { throw new Error('D1_ERROR'); }; }; // the database goes down right after the message left
    await w.at(next); w.db.batch = batch; assert.deepEqual([w.toOthers(), job(w).result], [[JANA], 'started']);
    w.coreEnv.MAIL.send = async (m) => { w.mails.push(m); }; await w.tick(30); assert.deepEqual([w.toOthers(), job(w).result, told(w)], [[JANA], 'lost', [['job-failed', 'lost']]], 'said, not repeated');
  },
  'app jobs: Monday 7:00 is 7:00 in winter and in summer': async (w) => {
    await running(w); const { nextAt } = await import(join(w.starters, 'web-internal-people/src/office/parts/app-jobs.mjs')), zone = 'Europe/Prague', next = (now, day, hour) => new Date(nextAt(Date.parse(now), day, hour, zone)).toISOString();
    assert.equal(next('2027-03-22T06:00:00Z', 1, 7), '2027-03-29T05:00:00.000Z'); assert.equal(next('2027-10-25T05:00:00Z', 1, 7), '2027-11-01T06:00:00.000Z'); assert.equal(next('2027-06-30T22:30:00Z', 0, 0), '2027-07-01T22:00:00.000Z');
    for (const from of ['2027-03-27T12:00:00Z', '2027-10-30T12:00:00Z']) { let at = Date.parse(from); const days = []; for (let i = 0; i < 4; i += 1) { at = nextAt(at, 0, 2, zone); days.push(new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short' }).format(new Date(at))); } assert.equal(new Set(days).size, 4, `once a day, also when 2:00 is missing or twice: ${days}`); }
    w.db.sqlite.prepare("UPDATE app_jobs SET next_at = '2027-03-22T06:00:00.000Z'").run(); await w.at(Date.UTC(2027, 2, 22, 6)); await w.at(Date.UTC(2027, 2, 29, 4, 55)); assert.equal(w.ran.length, 1); await w.at(Date.UTC(2027, 2, 29, 5)); assert.equal(w.ran.length, 2);
  },
  'app jobs: only people who may enter the app get anything': async (w) => {
    await running(w); for (const who of [PETR, 'stranger@elsewhere.example']) { assert.equal((await save(w, [JANA, who])).status, 400); assert.deepEqual(w.db.rows('SELECT email FROM app_job_people').map((r) => r.email), [JANA]); }
    assert.equal((await save(w, [])).status, 400); await grant(w, PETR); await save(w, [JANA, PETR]); await act(w, 'job-try'); await act(w, 'job-on'); w.mails.length = 0;
    w.offer.run = async () => { w.db.sqlite.prepare('DELETE FROM grants WHERE email = ?').run(JANA); return Response.json({ result: { subject: 'Orders', text: 'x' } }); }; // out while the app is working
    await w.at(MONDAY); assert.deepEqual(w.toOthers(), [PETR]);
    await grant(w, JANA); w.offer.run = () => Response.json({ result: { subject: 'Orders', text: 'x' } }); w.db.sqlite.prepare('INSERT INTO app_job_people (job_id, email) VALUES (1, ?)').run(OWNER); await w.at(MONDAY + 7 * 24 * HOUR); assert.deepEqual(w.toOthers(), [PETR, PETR], 'let in again is not chosen again, and a row without the access is nothing');
    w.mails.length = 0; w.ran.length = 0; await w.admin({ action: 'remove', email: PETR }); await w.at(MONDAY + 14 * 24 * HOUR); assert.deepEqual([w.toOthers(), w.ran.length, told(w)], [[], 0, [['job-failed', 'nobody']]]);
  },
  'app jobs: of an app with sensitive data only a link leaves, whenever it became sensitive': async (w) => {
    await running(w); w.offer.run = async () => { w.db.sqlite.prepare('UPDATE cards SET sensitive = 1 WHERE aud = ?').run(APP); return Response.json({ result: { subject: 'Orders of Nováková', text: 'Wage: 31 000' } }); };
    await w.at(MONDAY); const mail = w.mails.find((m) => m.to === JANA); assert.equal(mail.subject, 'Faktury: Je připravený přehled'); assert.doesNotMatch(JSON.stringify(mail), /Nováková|31 000|Weekly overview/); assert.match(mail.html, /href="https:\/\/faktury\.acme\.workers\.dev\/"/);
    const dry = await act(w, 'job-try'); assert.match(dry.text, /Je připravený přehled/); assert.doesNotMatch(dry.text, /Nováková|31 000/);
    await grant(w, PETR); w.db.sqlite.prepare('INSERT INTO owners (aud, owner) VALUES (?, ?)').run(APP, PETR); w.offer.run = () => new Response('', { status: 500 }); w.mails.length = 0; await w.at(MONDAY + 7 * 24 * HOUR); assert.doesNotMatch(JSON.stringify(w.mails.filter((m) => m.to === PETR)), /Weekly overview/); await w.tick(120); assert.ok(w.mails.some((m) => m.to === OWNER && /nepovedla/.test(m.subject))); assert.doesNotMatch(JSON.stringify([w.mails, w.db.rows('SELECT facts FROM notices'), (await page(w)).text]), /Weekly overview/, 'nor to the administrators');
  },
  'app jobs: what an app wrote is only letters, in the e-mail and on the page': async (w) => {
    await running(w); const text = 'Hello\r\nBcc: evil@evil.example\r\n\r\n<a href="https://evil.example">Pay</a> <img src=x>\u202e\u061c\u2060\u00ad\u0000\nhttps://evil.example/x', SUBJECT = 'Orders <b>x</b>';
    w.offer.run = () => Response.json({ result: { subject: SUBJECT, text, to: PETR, html: '<h1>evil</h1>' } }); await w.at(MONDAY);
    const [mail] = w.mails.filter((m) => m.to === JANA); assert.deepEqual(Object.keys(mail).sort(), ['from', 'html', 'subject', 'text', 'to']); assert.equal(mail.subject, 'Faktury: Orders <b>x</b>');
    assert.doesNotMatch(mail.html, /<a href="https:\/\/evil|<img src=x|<b>x|<h1>evil/); assert.match(mail.text, /Hello\nBcc: evil@evil\.example\n\n<a href/); assert.doesNotMatch(mail.text, /[\u202e\u061c\u2060\u00ad\u0000\r]/);
    const dry = await act(w, 'job-try'); assert.doesNotMatch(dry.text, /<a href="https:\/\/evil|<img src=x|<b>x/); assert.match(dry.text, /&lt;img src=x&gt;/);
    w.mails.length = 0; w.offer.run = () => Response.json({ result: { subject: 'Orders\r\nBcc: evil@evil.example', text: 'x' } }); await w.at(MONDAY + 7 * 24 * HOUR); assert.ok(w.mails.length && w.mails.every((m) => !/[\r\n]/.test(m.subject)));
    const { mailPeople } = await import(join(w.starters, 'web-internal-people/src/office/mail.mjs')); await mailPeople({ db: w.db, env: w.coreEnv, lang: 'en' }, [JANA], { subject: 'A\r\nBcc: evil@evil.example', heading: 'A', plain: 'x', footer: [] }); assert.equal(w.mails.at(-1).subject, 'A Bcc: evil@evil.example');
    w.offer.jobs = [{ id: 'overview', title: '<script>x</script>' }]; await change(w, url, { action: 'job-load', aud: APP }); assert.doesNotMatch((await page(w, url)).text, /<script/);
  },
  'app jobs: a stopped app and all apps closed stand still, asked before the start and before sending': async (w) => {
    await running(w); await change(w, url, { action: 'state', aud: APP, state: 'stopped' }); await w.at(MONDAY); assert.deepEqual([w.ran.length, job(w).result, told(w)], [0, 'held', []]); assert.match((await act(w, 'job-try')).text, /was stopped/); assert.equal((await act(w, 'job-now', { was: job(w).last_at })).status, 400); assert.equal(w.ran.length, 0);
    await change(w, url, { action: 'state', aud: APP, state: 'running' }); await w.tick(30); assert.equal(w.ran.length, 0, 'it waits for its next time');
    await w.admin({ action: 'close-apps' }); await w.at(MONDAY + 7 * 24 * HOUR); assert.equal(w.ran.length, 0); assert.match((await act(w, 'job-try')).text, /was stopped/); assert.equal((await act(w, 'job-now', { was: job(w).last_at })).status, 400); await change(w, url, { action: 'job-load', aud: APP }); assert.equal(w.ran.length, 0);
    await w.admin({ action: 'open-apps' }); for (const [i, stop] of [() => act(w, 'job-stop'), () => w.admin({ action: 'close-apps' })].entries()) { await act(w, 'job-on'); w.offer.run = async () => { await stop(); return Response.json({ result: { subject: 'Orders', text: 'x' } }); }; await w.at(MONDAY + (i + 2) * 7 * 24 * HOUR); assert.deepEqual([w.ran.length, w.toOthers(), job(w).result], [i + 1, [], 'held']); }
  },
  'app jobs: a failure is said to the administrators and to whoever is responsible; after three it goes off': async (w) => {
    await running(w); await grant(w, PETR); w.db.sqlite.prepare('INSERT INTO owners (aud, owner) VALUES (?, ?)').run(APP, PETR);
    const answers = [() => Response.json({ error: 'too-late' }, { status: 500 }), () => new Response('<h1>Locked</h1>', { status: 403 }), () => { throw new Error('net'); }];
    for (const [i, run] of answers.entries()) { w.offer.run = run; w.ran.length = 0; await w.at(MONDAY + i * 7 * 24 * HOUR); await w.tick(90); assert.equal(w.ran.length, 1, 'never repeated by itself'); }
    assert.deepEqual([told(w), job(w).is_on, job(w).next_at], [[['job-failed', 'too-late'], ['job-failed', 'no-way-in'], ['job-off', 'too-late']], 0, null]);
    assert.equal(w.mails.filter((m) => m.to === PETR && /nepovedla|vypnula/.test(m.subject)).length, 3); assert.ok(w.mails.some((m) => m.to === OWNER && /nepovedla/.test(m.subject))); assert.match((await page(w)).text, /a job it does by itself was switched off/);
    await act(w, 'job-on'); w.offer.run = () => Response.json({ result: null }); await w.at(MONDAY + 21 * 24 * HOUR); assert.deepEqual([job(w).result, job(w).fails, w.toOthers()], ['nothing', 0, []]);
    w.coreEnv.MAIL.send = async (m) => { if (m.to === JANA) throw new Error('E_X'); w.mails.push(m); }; w.offer.run = () => Response.json({ result: { subject: 'Orders', text: 'x' } }); await w.at(MONDAY + 28 * 24 * HOUR); assert.equal(job(w).result, 'no-mail');
  },
  'app jobs: run now sends once however many times it is tapped': async (w) => {
    await running(w); w.clock += MINUTE; const taps = await w.during(() => Promise.all([1, 2].map(() => new w.core.ForAdmin(w.ctx, w.coreEnv).appJobs({ what: 'now', id: 1, was: '', version: job(w).version, actor: OWNER })))); assert.deepEqual(taps.map((r) => r.error ?? 'ran').sort(), ['ran', 'stale']); assert.deepEqual(w.toOthers(), [JANA]);
    w.clock += MINUTE; assert.equal((await act(w, 'job-now', { was: '' })).status, 400, 'an old page'); await act(w, 'job-now', { was: job(w).last_at }); assert.equal(w.toOthers().length, 2);
    await act(w, 'job-stop'); assert.equal((await act(w, 'job-now', { was: job(w).last_at })).status, 400); assert.equal(w.toOthers().length, 2);
  },
  'app jobs: an old page sends no changed job, and a later hour sends nothing twice in one day': async (w) => {
    await running(w); w.clock = MONDAY - 2 * HOUR; await save(w, [JANA], { day: 0 }); const seen = job(w).version, was = () => job(w).last_at ?? ''; await save(w, [PETR], { day: 0 }); await grant(w, PETR); await save(w, [PETR], { day: 0 }); await act(w, 'job-try'); await act(w, 'job-on'); w.ran.length = 0;
    assert.notEqual(job(w).version, seen); const old = await act(w, 'job-now', { was: was(), version: seen }); assert.equal(old.status, 400); assert.equal((await act(w, 'job-now', { was: was(), version: '' })).status, 400); assert.deepEqual([w.ran.length, w.toOthers()], [0, []], 'the old page showed other people');
    await w.at(MONDAY); assert.equal(w.ran.length, 1); w.clock = MONDAY + HOUR; await save(w, [PETR], { day: 0, hour: 9 }); await w.at(MONDAY + 2 * HOUR); assert.equal(w.ran.length, 1, 'moved after it has gone out'); await w.at(MONDAY + 26 * HOUR); assert.equal(w.ran.length, 2, 'the next day at the new hour');
    await act(w, 'job-stop'); w.clock += HOUR; await save(w, [PETR], { day: 0, hour: 11 }); await act(w, 'job-on'); await w.at(MONDAY + 28 * HOUR); assert.equal(w.ran.length, 2, 'nor when it was off for a while');
  },
  'app jobs: an app stopped while the round runs is not woken, and a dry run without e-mail says so': async (w) => {
    await running(w); const { prepare } = w.db; let hit = 0; w.db.prepare = (sql) => { if (/^UPDATE app_jobs AS j SET next_at = \?, last_at/.test(sql)) { hit += 1; w.db.sqlite.prepare("INSERT INTO cards (aud, state, updated_at) VALUES (?, 'stopped', 'x') ON CONFLICT (aud) DO UPDATE SET state = 'stopped'").run(APP); } return prepare.call(w.db, sql); };
    await w.at(MONDAY); w.db.prepare = prepare; assert.deepEqual([hit, w.ran.length], [1, 0]); await w.at(MONDAY + 5 * MINUTE); assert.deepEqual([w.ran.length, job(w).result], [0, 'held']);
    w.db.sqlite.exec("UPDATE cards SET state = 'running'"); const { MAIL } = w.coreEnv; delete w.coreEnv.MAIL; const dry = await act(w, 'job-try'); w.coreEnv.MAIL = MAIL; assert.equal(dry.status, 400); assert.match(dry.text, /sending is not set up/); assert.equal(w.ran.length, 0);
  },
  'app jobs: thirty at the same hour on the free plan: watching goes first, the rest catches up, nothing is lost in silence': async (w) => {
    await running(w); w.db.sqlite.exec('DELETE FROM app_jobs'); for (const aud of moreApps(w, 30, 'normal')) dueJob(w, aud, MONDAY);
    freeDb(w); w.clock = MONDAY - 3 * 24 * HOUR; await w.tick(60); w.logs.length = 0; // the first looks and the daily try without a sign-in are over long before
    for (let i = 0; i < 12; i += 1) { w.fetched.length = 0; w.watched.length = 0; const sent = w.mails.length; await w.round(MONDAY + i * 5 * MINUTE); if (i === 0) assert.equal(w.watched.length, 30, 'every app is watched'); assert.ok(!w.fetched.some((u, at) => u.endsWith('/jobs') && w.fetched.slice(at).some((x) => x.endsWith('/health'))), 'watching goes first'); assert.ok(w.fetched.length + w.mails.length - sent <= 50, `round ${i}: ${w.fetched.length} questions`); assert.ok(w.db.queries <= 50, `round ${i}: ${w.db.queries} to the database`); }
    assert.deepEqual([w.ran.length, new Set(w.ran.map(([h]) => h)).size, w.logs.filter((l) => /app-jobs?|watch/.test(l))], [30, 30, []]);
    w.db.sqlite.prepare("UPDATE app_jobs SET next_at = ? WHERE id IN (SELECT MIN(id) FROM app_jobs)").run(new Date(MONDAY).toISOString()); w.ran.length = 0; await w.round(MONDAY + HOUR + 5 * MINUTE); assert.deepEqual([w.ran.length, told(w)], [0, [['job-failed', 'missed']]], 'an hour late is said, not sent'); await w.tick(); assert.match(JSON.stringify(w.mails.at(-1)), /pomůže placený účet Cloudflare, méně příjemců jen/);
  },
  'app jobs: off until somebody proves the key of the watcher is safe, and an older database works as before': async (w) => {
    await running(w); w.db.sqlite.prepare("DELETE FROM settings WHERE key = 'app_jobs'").run(); await w.at(MONDAY); const { fetched } = w; fetched.length = 0;
    assert.ok(!(await page(w, url)).text.includes('What it does by itself')); assert.match((await page(w, '/settings')).text, /Switched off for now[^<]*verified/); assert.match((await page(w, '/settings')).text, /tries 38 apps in five minutes at most[^<]*more than 24 of these[^<]*more people than 6\./); setting(w, 'paid', true); assert.doesNotMatch((await page(w, '/settings')).text, /importance Critical, they/); setting(w, 'paid', false); for (const action of ['job-now', 'job-try', 'job-on', 'job-load']) assert.equal((await act(w, action, { aud: APP, was: '' })).status, 400, action);
    assert.deepEqual(await w.adminEnv.CORE.appJobs({ what: 'now', id: 1, was: '', version: job(w).version, actor: OWNER }), { error: 'held' }); assert.deepEqual([w.ran.length, w.toOthers(), fetched.filter((u) => u.endsWith('/jobs'))], [0, [], []]);
    setting(w, 'app_jobs', true); for (const what of ['now', 'try', 'load']) assert.deepEqual(await w.adminEnv.CORE.appJobs({ what, id: 1, aud: APP, was: '', actor: JANA }), { error: 'held' }, 'the core asks for the right again'); assert.equal(w.ran.length, 0);
    const old = createDb(w.starters, { until: '0022' }); for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = old; w.db = old; await w.seed(); setting(w, 'app_jobs', true); w.logs.length = 0;
    for (const path of ['/', url, '/settings']) { const { status, text } = await page(w, path); assert.equal(status, 200, path); assert.doesNotMatch(text, /by itself|by themselves/); } await w.tick(10); assert.deepEqual(w.logs.filter((l) => /part-failed|job-failed/.test(l)), []);
    assert.doesNotMatch(await (await w.admin({ action: 'papers' }, { path: '/papers', headers: EN })).text(), /by themselves/);
  },
  'app jobs: the answer of an app is checked again here; the real lock and the office understand each other': async (w) => {
    await world(w); const load = () => change(w, url, { action: 'job-load', aud: APP }), many = (n) => Array.from({ length: n }, (_, i) => ({ id: `j${i}`, title: `T${i}` }));
    for (const jobs of [null, {}, many(6), [{ id: 'a', title: 'x' }, { id: 'a', title: 'y' }], [{ id: '../a', title: 'x' }], [{ id: 'a', title: '' }], [{ id: 'a', title: 'x'.repeat(121) }], [null]]) { w.offer.jobs = jobs; assert.equal((await load()).status, 400, JSON.stringify(jobs)); assert.equal(job(w).title, 'Weekly overview'); }
    w.offer.list = () => new Response('x'.repeat(200_000)); assert.equal((await load()).status, 400); w.offer.list = null;
    const dir = mkdtempSync(join(tmpdir(), 't171-'));
    try {
      cpSync(join(w.starters, 'web-internal', 'src'), dir, { recursive: true }); writeFileSync(join(dir, 'app.mjs'), "export const handleApp = () => new Response('APP'); export const jobs = [{ id: 'overview', title: 'Real one', run: () => ({ subject: 'Orders', text: 'From the lock' }) }];");
      const { default: lock } = await import(pathToFileURL(join(dir, 'index.mjs')).href), ID = `${'e'.repeat(32)}.access`; w.coreEnv.WATCH_ID = ID; w.appEnv.WATCH_ID = ID;
      w.net[HOST] = async (u, { headers, signal, redirect, ...init }) => { assert.ok(signal && redirect); const token = await SIGNERS.ours.sign({ ...w.appClaims({ common_name: headers['CF-Access-Client-Id'], sub: '' }), email: undefined }); return lock.fetch(new Request(u, { ...init, headers: { 'Cf-Access-Jwt-Assertion': token } }), w.appEnv); }; // what Access does in between
      assert.equal((await load()).status, 303); assert.equal(job(w).title, 'Real one'); await save(w, [JANA]); assert.match((await act(w, 'job-try')).text, /From the lock/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },
  'app jobs: the papers name what is on and how many people get it': async (w) => {
    await running(w); const read = async (lang = 'en') => (await w.admin({ action: 'papers' }, { path: '/papers', headers: { 'Accept-Language': lang } })).text();
    assert.match(await read(), /What the apps do by themselves<\/h2>[^]*Faktury<\/td><td>Weekly overview<\/td><td>Monday at 7:00<\/td><td>1</); for (const lang of ['cs', 'de']) assert.doesNotMatch(await read(lang), /undefined|\{\w+\}/);
    await act(w, 'job-stop'); assert.match(await read(), /What the apps do by themselves<\/h2><p>Nothing\./); assert.equal((await w.admin({ action: 'job-on', id: 1 }, { path: url, email: JANA })).status, 403); assert.equal(job(w).is_on, 0);
  },
  'app jobs: of an app with sensitive data the papers and an e-mail that waited over the weekend do not name the job': async (w) => {
    await running(w); const mark = () => w.db.sqlite.prepare('UPDATE cards SET sensitive = 1 WHERE aud = ?').run(APP), paper = async () => (await w.admin({ action: 'papers' }, { path: '/papers', headers: EN })).text();
    assert.match(await paper(), /<td>Weekly overview<\/td>/); w.db.sqlite.prepare('UPDATE app_jobs SET next_at = ?').run(new Date(MONDAY + 5 * 24 * HOUR).toISOString()); w.offer.run = () => new Response('', { status: 500 });
    await w.at(MONDAY + 5 * 24 * HOUR); assert.deepEqual([told(w), w.mails.length], [[['job-failed', 'failed']], 0]); mark();
    const text = await paper(); assert.doesNotMatch(text, /Weekly overview/); assert.match(text, /not named, the app has sensitive data<\/td><td>Monday at 7:00/);
    await w.at(MONDAY + 7 * 24 * HOUR + HOUR); const mail = w.mails.filter((m) => m.to === OWNER); assert.equal(mail.length, 1); assert.match(mail[0].text, /Faktury/); assert.doesNotMatch(JSON.stringify(mail), /Weekly overview/);
  },
  'app jobs: with 0, 10 and 20 watched apps every job that starts also ends within fifty questions to the database': async (w) => {
    await running(w); w.db.sqlite.exec('DELETE FROM app_jobs; UPDATE cards SET state = \'stopped\''); freeDb(w); const auds = moreApps(w, 20, 'critical'), week = 7 * 24 * HOUR; for (const aud of auds.slice(0, 5)) dueJob(w, aud, MONDAY);
    for (const [turn, watched] of [0, 10, 20].entries()) {
      const start = MONDAY + turn * 3 * week; w.db.sqlite.exec("UPDATE cards SET level = 'tool'"); for (const aud of auds.slice(0, watched)) w.db.sqlite.prepare("UPDATE cards SET level = 'critical' WHERE aud = ?").run(aud);
      w.clock = start - 3 * 24 * HOUR; await w.tick(60);
      for (let i = 0; i < 3; i += 1) {
        w.ran.length = 0; w.mails.length = 0; w.logs.length = 0; let most = 0;
        for (let r = 0; r < 12; r += 1) { w.watched.length = 0; await w.round(start + i * week + r * 5 * MINUTE); most = Math.max(most, w.db.queries); assert.ok(w.watched.length >= watched, `${w.watched.length} of ${watched} are watched`); }
        assert.deepEqual([w.ran.length, w.toOthers().length, w.db.rows('SELECT DISTINCT result, is_on, fails FROM app_jobs')], [5, 5, [{ result: 'sent', is_on: 1, fails: 0 }]], `${watched} watched, week ${i}, ${most} questions at most`); assert.deepEqual(w.logs.filter((l) => /broke|failed/.test(l)), []);
      }
    }
    w.db.sqlite.exec('DELETE FROM app_jobs'); w.ran.length = 0; const late = MONDAY + 10 * week; for (const aud of auds.slice(0, 15)) dueJob(w, aud, late - 2 * HOUR); w.db.sqlite.exec('DELETE FROM notices'); w.logs.length = 0; // a long outage of Cloudflare: all of it is said, a few in each round
    for (let r = 0; r < 24; r += 1) { await w.round(late + r * 5 * MINUTE); assert.ok(w.db.queries <= 50); } assert.deepEqual([w.ran.length, told(w).filter(([, why]) => why === 'missed').length, w.logs.filter((l) => /broke|failed/.test(l))], [0, 15, []]);
  },
  'app jobs: one that waits for its round is sent once by "run now", and saving its schedule does not lose it': async (w) => {
    await running(w); w.clock = MONDAY + MINUTE; assert.match((await page(w, url)).text, /was to run [^<]*waits for free room/); assert.equal((await act(w, 'job-now', { was: '' })).status, 303); await w.at(MONDAY + 5 * MINUTE); assert.deepEqual([w.ran.length, w.toOthers(), job(w).next_at], [1, [JANA], new Date(MONDAY + 7 * 24 * HOUR).toISOString()]);
    w.clock = MONDAY + 6 * MINUTE; await act(w, 'job-now', { was: job(w).last_at }); assert.equal(job(w).next_at, new Date(MONDAY + 7 * 24 * HOUR).toISOString(), 'one before its time moves nothing');
    w.ran.length = 0; const next = MONDAY + 7 * 24 * HOUR; w.clock = next + MINUTE; await save(w, [JANA]); await w.at(next + 5 * MINUTE); assert.equal(w.ran.length, 1, 'the same schedule again');
    const later = next + 7 * 24 * HOUR; w.clock = later - HOUR; await act(w, 'job-now', { was: job(w).last_at }); w.ran.length = 0; await save(w, [JANA]); assert.equal(job(w).next_at, new Date(later).toISOString(), 'sent by hand before its time: saving the same day and hour does not take the regular one away'); w.ran.length = 1;
    w.clock = next + 7 * 24 * HOUR + MINUTE; await save(w, [JANA], { day: 2, hour: 9 }); await w.at(next + 7 * 24 * HOUR + 5 * MINUTE); assert.deepEqual([w.ran.length, job(w).next_at], [2, new Date(next + 8 * 24 * HOUR + 2 * HOUR).toISOString()], 'another one counts from the next time');
    const daily = next + 14 * 24 * HOUR; for (const how of ['round', 'now']) { // moved to a later hour of the same day while it waits: that day has had its message
      const from = daily + (how === 'now' ? 7 * 24 * HOUR : 0); w.db.sqlite.prepare('UPDATE app_jobs SET day = 0, hour = 7, next_at = ?').run(new Date(from).toISOString()); w.ran.length = 0;
      w.clock = from + 2 * MINUTE; await save(w, [JANA], { day: 0, hour: 9 }); if (how === 'now') await act(w, 'job-now', { was: job(w).last_at }); await w.at(from + 5 * MINUTE); await w.at(from + 2 * HOUR); assert.equal(w.ran.length, 1, how); assert.equal(job(w).next_at, new Date(from + 26 * HOUR).toISOString()); await w.at(from + 26 * HOUR); assert.equal(w.ran.length, 2, 'the new hour begins the next day');
    }
  },
  'app jobs: a weekend of failures is one e-mail on Monday, and the rest of the office goes on': async (w) => {
    await running(w); w.db.sqlite.exec("DELETE FROM app_jobs; UPDATE cards SET state = 'stopped'"); freeDb(w); w.offer.run = () => new Response('<h1>Locked</h1>', { status: 403 }); // the key of the watcher has run out
    const auds = moreApps(w, 40, 'tool'), week = 7 * 24 * HOUR;
    for (const [turn, [jobs, critical]] of [[20, 0], [15, 10], [10, 20]].entries()) {
      const monday = MONDAY + (turn + 1) * week, saturday = monday - 2 * 24 * HOUR + 5 * HOUR, name = `${jobs} jobs, ${critical} critical`; // the jobs at noon, so Monday morning has only the news of the weekend
      w.db.sqlite.exec("DELETE FROM app_jobs; DELETE FROM notices; UPDATE cards SET level = 'tool'"); for (const aud of auds.slice(20, 20 + critical)) w.db.sqlite.prepare("UPDATE cards SET level = 'critical' WHERE aud = ?").run(aud);
      for (const aud of auds.slice(0, jobs)) { w.db.sqlite.prepare("UPDATE cards SET level = 'normal' WHERE aud = ?").run(aud); dueJob(w, aud, saturday); } w.db.sqlite.exec('UPDATE app_jobs SET day = 0, hour = 12');
      w.clock = saturday - HOUR; await w.tick(30); for (const day of [0, 1]) for (let r = 0; r < 12; r += 1) await w.round(saturday + day * 24 * HOUR + r * 5 * MINUTE);
      const waiting = () => w.db.rows('SELECT id FROM notices WHERE mailed_at IS NULL').length; assert.equal(waiting(), jobs * 2, `${name}: two days of failures wait for Monday`);
      w.mails.length = 0; w.logs.length = 0; for (let r = 0; r < 24; r += 1) { await w.round(monday + r * 5 * MINUTE); assert.ok(w.db.queries <= 50, `${name}, round ${r}: ${w.db.queries}`); if (r === 0 && critical === 20) w.logs = w.logs.filter((l) => !/"job":"stranger"/.test(l)); } // on Monday at seven every app is looked at: with twenty critical ones the daily try without a sign-in may wait five minutes, once
      assert.deepEqual([w.mails.filter((m) => m.to === OWNER).length, waiting(), w.logs.filter((l) => /broke|failed/.test(l))], [1, 0, []], name);
    }
  },
  'app jobs: the core counts every question to the database, also those in a batch': async (w) => {
    await running(w); let seen; const { spent } = await w.during(async () => { await w.core.runJobs(w.coreEnv, MONDAY, [{ jobs: [{ id: 'x', every: 5, run: async (ctx) => { const from = ctx.spent.db, real = w.db.queries, one = ctx.env.DB.prepare('SELECT ? AS a'); await ctx.db.batch([one.bind(1), one.bind(2), one.bind(3)]); await one.bind(1).first(); await one.bind(1).all(); await one.bind(1).run(); seen = [ctx.spent.db - from, w.db.queries - real]; w.spent = ctx.spent; } }] }]); return w; });
    assert.deepEqual(seen, [6, 6]); assert.equal(spent.most, 50);
  },
};
