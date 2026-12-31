// T244 (#1540): watching many important apps on the free Cloudflare: fifty questions to the database and fifty to the internet in one round. OFFLINE, invented apps.
import assert from 'node:assert/strict';
import { APP, OWNER } from './internal-helpers.mjs';
import { dueJob, freeDb, moreApps, running } from './office-app-jobs.mjs';
import { withApps } from './office-watch.mjs';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, MONDAY = Date.UTC(2027, 0, 4, 6, 0); // 7:00 in Prague
const HOST = 'faktury.acme.workers.dev', broken = (w) => w.logs.filter((l) => /broke|failed/.test(l));
const kinds = (w) => w.db.rows('SELECT kind FROM notices ORDER BY id').map((r) => r.kind), health = (w, aud = APP) => w.db.rows('SELECT * FROM health WHERE aud = ?', aud)[0];
const setLevel = (w, auds, level) => { for (const aud of auds) w.db.sqlite.prepare('UPDATE cards SET level = ? WHERE aud = ?').run(level, aud); };
/** Both limits of the free plan at once: the fifty-first question of a round is refused, to the database and to the internet. */
function free(w) {
  freeDb(w); w.most = 0;
  const { round } = w; let asked = 0;
  for (const host of Object.keys(w.net)) { const real = w.net[host]; w.net[host] = (...a) => { asked += 1; if (w.capped) w.most = Math.max(w.most, asked); if (w.capped && asked > 50) throw new Error('Too many subrequests'); return real(...a); }; }
  w.round = async (ms) => { asked = 0; w.watched.length = 0; await round(ms); };
}
/** `n` critical apps and nothing else that runs; the first looks are over. */
async function crowd(w, n, spare = 0) {
  await running(w); w.db.sqlite.exec("DELETE FROM app_jobs; UPDATE cards SET state = 'stopped'");
  const auds = moreApps(w, n + spare, 'critical'); setLevel(w, auds.slice(n), 'tool'); free(w); return auds;
}
/** Two apps, Faktury critical and looked at, nothing waits. */
async function calm(w) { await withApps(w); setLevel(w, [APP], 'critical'); await w.tick(10); w.db.sqlite.exec('DELETE FROM notices'); w.mails.length = 0; return w; }
const put = (w, id) => { w.scripts.faktury = id; w.versions.faktury.unshift({ created_on: new Date(w.clock).toISOString(), versions: [{ version_id: id, percentage: 100 }] }); };

export const MANY_SCENARIOS = {
  'many: the watching asks the database as often for sixty critical apps as for one, also when all of them go down': async (w) => {
    const auds = await crowd(w, 60), most = {}; let down = false; for (let i = 0; i < 60; i += 1) { const host = `app${i}.acme.workers.dev`, real = w.net[host]; w.net[host] = (...a) => (down && String(a[0]).endsWith('/health') ? new Response('', { status: 500 }) : real(...a)); }
    for (const n of [1, 10, 30, 60]) {
      setLevel(w, auds, 'tool'); setLevel(w, auds.slice(0, n), 'critical'); down = false; w.clock = MONDAY + n * DAY; await w.tick(150); w.db.sqlite.exec('DELETE FROM notices'); w.logs.length = 0; most[n] = 0; const from = w.clock;
      for (let r = 1; r <= 8; r += 1) { down = r > 2; await w.round(from + r * 5 * MINUTE); most[n] = Math.max(most[n], w.db.queries); }
      assert.deepEqual([kinds(w).filter((k) => k === 'outage').length, broken(w)], [n, []], `${n} apps, ${most[n]} questions`);
    }
    assert.ok(Math.max(...Object.values(most)) - Math.min(...Object.values(most)) <= 3 && Math.max(...Object.values(most)) <= 30, JSON.stringify(most));
  },
  'many: with thirty critical apps sixteen jobs all run for two weeks, and a weekend of failures is one e-mail': async (w) => {
    const auds = await crowd(w, 30, 16), jobs = auds.slice(30); for (const aud of jobs) dueJob(w, aud, MONDAY); w.db.sqlite.exec('UPDATE app_jobs SET day = 0, hour = 7'); w.clock = MONDAY - 3 * DAY; await w.tick(120); w.logs.length = 0;
    const real = w.offer.run; let failures = 0;
    for (let day = 0; day < 15; day += 1) { // Monday to Friday, a weekend, and once more; the last one is the Monday after the weekend of failures
      const weekend = day === 12 || day === 13; w.offer.run = weekend ? () => new Response('', { status: 500 }) : real; w.ran.length = 0; w.mails.length = 0; if (day === 12) w.db.sqlite.exec("UPDATE notices SET mailed_at = 'x' WHERE mailed_at IS NULL");
      for (let r = 0; r < 14; r += 1) { await w.round(MONDAY + day * DAY + r * 5 * MINUTE); assert.equal(w.watched.length, 30, `day ${day}, round ${r}`); assert.ok(w.db.queries <= 50); }
      assert.equal(new Set(w.ran.map(([host]) => host)).size, 16, `day ${day}: every job runs`); assert.equal(w.ran.length, 16, `day ${day}: once`); failures += Number(weekend) * 16;
      if (!weekend) assert.deepEqual(w.db.rows('SELECT DISTINCT result, is_on, fails FROM app_jobs'), [{ result: 'sent', is_on: 1, fails: 0 }], `day ${day}`);
      if (day === 13) { assert.equal(w.mails.filter((m) => m.to === OWNER).length, 0, 'nobody is woken at the weekend'); assert.equal(w.db.rows("SELECT id FROM notices WHERE mailed_at IS NULL AND kind = 'job-failed'").length, failures); }
      if (day === 14) assert.deepEqual([w.mails.filter((m) => m.to === OWNER).length, w.db.rows('SELECT id FROM notices WHERE mailed_at IS NULL').length], [1, 0]);
    }
    assert.deepEqual(broken(w), []); assert.ok(w.most <= 50, `${w.most}`);
  },
  'many: sixty critical apps take turns, nobody waits longer than ten minutes, and the jobs and the try of a stranger still get their share': async (w) => {
    const auds = await crowd(w, 60, 16); for (const aud of auds.slice(60)) dueJob(w, aud, MONDAY + 2 * HOUR);
    for (let r = 0; r < 36; r += 1) { const at = MONDAY + r * 5 * MINUTE; await w.round(at); assert.ok(w.watched.length <= 38, `${w.watched.length}`); if (r > 1) assert.equal(w.db.rows("SELECT aud FROM cards WHERE level = 'critical' AND state = 'running' AND aud NOT IN (SELECT aud FROM health WHERE checked_at >= ?)", new Date(at - 5 * MINUTE).toISOString()).length, 0, `round ${r}`); }
    assert.deepEqual([w.ran.length, w.db.rows("SELECT aud FROM stranger WHERE result = 'refused'").length >= 60, broken(w)], [16, true, []]);
  },
  'many: what Settings say about the free plan is what happens': async (w) => {
    const auds = await crowd(w, 60, 1), job = auds[60], fits = [], names = Array.from({ length: 20 }, (_, i) => `p${i}@acme.example`); for (const p of names) { w.db.sqlite.prepare("INSERT INTO people (email, role, added_at) VALUES (?, 'user', 'x')").run(p); w.db.sqlite.prepare('INSERT INTO grants VALUES (?, ?)').run(job, p); }
    for (const [turn, [critical, people]] of [[24, 20], [25, 20], [38, 6], [60, 6], [60, 7]].entries()) {
      const at = MONDAY + (turn + 1) * DAY; setLevel(w, auds, 'tool'); setLevel(w, auds.slice(0, critical), 'critical'); w.db.sqlite.exec('DELETE FROM app_jobs; DELETE FROM notices'); w.clock = at - 5 * HOUR; await w.tick(270);
      dueJob(w, job, at); w.db.sqlite.exec('DELETE FROM app_job_people'); for (const p of names.slice(0, people)) w.db.sqlite.prepare('INSERT INTO app_job_people SELECT id, ? FROM app_jobs').run(p); w.ran.length = 0;
      for (let r = 0; r < 12; r += 1) await w.round(at + r * 5 * MINUTE); fits.push([critical, people, w.ran.length]);
    }
    assert.deepEqual(fits, [[24, 20, 1], [25, 20, 0], [38, 6, 1], [60, 6, 1], [60, 7, 0]]);
  },
  'many: a crash in the middle loses no outage and says it once': async (w) => {
    await calm(w); w.apps[HOST] = 'down'; await w.tick(); assert.equal(health(w).fails, 1); const { batch, prepare } = w.db; let left = 0;
    const dies = (st) => ({ ...st, bind: (...v) => dies(st.bind(...v)), run: () => { if ((left -= 1) < 0) throw new Error('D1_ERROR'); return st.run(); }, exec: () => { if ((left -= 1) < 0) throw new Error('D1_ERROR'); return st.exec(); } }); // the database goes down after `left` questions that write
    for (const after of [0, 1, 2]) { left = after; w.db.prepare = (sql) => (/INTO (?:health|notices|history)/.test(sql) ? dies(prepare(sql)) : prepare(sql)); await w.tick(); Object.assign(w.db, { batch, prepare }); assert.deepEqual([kinds(w), health(w).fails, health(w).state], [[], 1, 'ok'], `${after}: all of it or nothing`); }
    await w.tick(15); assert.deepEqual([kinds(w), health(w).state], [['outage'], 'bad']); assert.equal(w.mails.filter((m) => /přestala fungovat/.test(m.subject)).length, 1);
  },
  'many: two rounds at once say an outage, its end and a change once': async (w) => {
    await calm(w); const both = async () => { w.clock += 5 * MINUTE; await Promise.all([w.jobs(), w.jobs()]); };
    w.apps[HOST] = 'down'; await both(); assert.deepEqual([kinds(w), health(w).fails], [[], 1], 'one failure seen by two is one'); await both(); assert.deepEqual(kinds(w), ['outage']); await both(); assert.deepEqual(kinds(w), ['outage']);
    w.apps[HOST] = { ok: true, version: 'v1' }; await both(); assert.deepEqual(kinds(w), ['outage', 'back']); put(w, 'v2'); w.apps[HOST] = { ok: true, version: 'v2' }; await both(); assert.deepEqual(kinds(w), ['outage', 'back', 'changed']);
  },
  'many: a way back is said once, also when two rounds make it or another round was faster': async (w) => {
    await calm(w); const real = w.net['api.cloudflare.com']; put(w, 'v2'); w.apps[HOST] = 'down'; w.back = () => { w.scripts.faktury = 'back'; w.apps[HOST] = { ok: true, version: 'v1' }; };
    let waiting = 0; const gate = Promise.withResolvers(); w.net['api.cloudflare.com'] = async (u, init) => { const said = await real(u, init); if (/\/deployments$/.test(u) && init.method !== 'POST') { waiting += 1; if (waiting === 2) gate.resolve(); await gate.promise; } return said; }; // both have read which version was before
    w.clock += 5 * MINUTE; await Promise.all([w.jobs(), w.jobs()]); w.net['api.cloudflare.com'] = real; assert.equal(w.puts.length, 2, 'both really did it'); assert.deepEqual([kinds(w), w.db.rows("SELECT action FROM history WHERE action = 'version-back'").length, health(w).state], [['reverted'], 1, 'unknown']);
    await w.tick(10); assert.deepEqual(kinds(w), ['reverted'], 'the old version works, nothing more to say');
    put(w, 'v3'); w.apps[HOST] = 'down'; w.back = () => { w.scripts.faktury = 'back2'; w.apps[HOST] = { ok: true, version: 'v1' }; w.db.sqlite.prepare("UPDATE health SET checked_at = ? WHERE aud = ?").run(new Date(w.clock).toISOString(), APP); }; // the other round writes its check first
    await w.tick(); assert.deepEqual([kinds(w), health(w).state, health(w).deployed_at], [['reverted', 'reverted'], 'unknown', '']);
  },
  'many: an app removed while it is looked at takes nothing from the others': async (w) => {
    await calm(w); w.apps[HOST] = 'down'; await w.tick(); w.db.sqlite.prepare('DELETE FROM health WHERE aud = ?').run('b'.repeat(64)); w.apps['sklad.acme.workers.dev'] = () => { w.db.sqlite.prepare('DELETE FROM apps WHERE aud = ?').run('b'.repeat(64)); return Response.json({ ok: true, version: 'v1' }); };
    await w.tick(); assert.deepEqual([kinds(w), health(w, 'b'.repeat(64)), health(w).state], [['outage'], undefined, 'bad']);
  },
  'many: when many new versions fail at once, each goes back in its turn and none is called an outage': async (w) => {
    await crowd(w, 40); w.clock = MONDAY; await w.tick(180); w.db.sqlite.exec('DELETE FROM notices'); w.logs.length = 0; const bad = Array.from({ length: 8 }, (_, i) => `app${i}`);
    for (const name of bad) { const host = `${name}.acme.workers.dev`, real = w.net[host]; w.scripts[name] = '2'; w.versions[name] = ['v2', 'v1'].map((v, i) => ({ created_on: `2026-12-0${2 - i}T00:00:00Z`, versions: [{ version_id: v, percentage: 100 }] })); w.net[host] = (...a) => (w.puts.some(([n]) => n === name) || !String(a[0]).endsWith('/health') ? real(...a) : (real(...a), new Response('', { status: 500 }))); }
    const from = w.clock; for (let r = 1; r <= 6; r += 1) await w.round(from + r * 5 * MINUTE);
    assert.deepEqual([w.puts.map(([n]) => n).sort(), kinds(w), broken(w)], [bad, bad.map(() => 'reverted'), []]); assert.equal(w.db.rows("SELECT aud FROM health WHERE state = 'bad'").length, 0); assert.ok(w.most <= 50, `${w.most}`);
    // Something before the watching has used up ten questions of every round: one new version that fails still goes back.
    const late = 'app9', host = `${late}.acme.workers.dev`, real = w.net[host], { watch } = await import(`${w.starters}/web-internal-people/src/office/parts/watch.mjs`); w.scripts[late] = '2'; w.versions[late] = ['v2', 'v1'].map((v, i) => ({ created_on: `2026-12-0${2 - i}T00:00:00Z`, versions: [{ version_id: v, percentage: 100 }] })); w.net[host] = (...a) => (w.puts.some(([n]) => n === late) || !String(a[0]).endsWith('/health') ? real(...a) : new Response('', { status: 500 }));
    for (let r = 1; r <= 3; r += 1) { w.clock += 5 * MINUTE; const spent = { n: 10, db: 0, most: 50 }; await w.during(() => watch.jobs[0].run({ db: w.db, env: w.coreEnv, lang: 'cs', look: {}, now: w.clock, spent, wait: async () => {}, fetch: (...a) => { spent.n += 1; return fetch(...a); } })); }
    assert.ok(w.puts.some(([n]) => n === late), 'not put off for ever');
  },
  'many: only as many ways back in one round as can be written down': async (w) => {
    await crowd(w, 30); w.clock = MONDAY; await w.tick(180); w.db.sqlite.exec('DELETE FROM notices'); w.logs.length = 0; const bad = Array.from({ length: 12 }, (_, i) => `app${i}`), perRound = [];
    for (const name of bad) { const host = `${name}.acme.workers.dev`, real = w.net[host]; w.scripts[name] = '2'; w.versions[name] = ['v2', 'v1'].map((v, i) => ({ created_on: `2026-12-0${2 - i}T00:00:00Z`, versions: [{ version_id: v, percentage: 100 }] })); w.net[host] = (...a) => (w.puts.some(([n]) => n === name) || !String(a[0]).endsWith('/health') ? real(...a) : (real(...a), new Response('', { status: 500 }))); }
    const { watch } = await import(`${w.starters}/web-internal-people/src/office/parts/watch.mjs`), from = w.clock;
    for (let r = 1; r <= 8; r += 1) { w.clock = from + r * 5 * MINUTE; const spent = { n: 0, db: 16, most: 50 }, was = w.puts.length; await w.during(() => watch.jobs[0].run({ db: w.db, env: w.coreEnv, lang: 'cs', look: {}, now: w.clock, spent, wait: async () => {}, fetch: (...a) => { spent.n += 1; return fetch(...a); } })); perRound.push(w.puts.length - was); }
    assert.ok(Math.max(...perRound) <= 5 && perRound[0] >= 1, `${perRound}`); assert.deepEqual([w.puts.map(([n]) => n).sort(), kinds(w)], [bad.toSorted(), bad.map(() => 'reverted')]);
  },
  'many: the try of a stranger begins nothing it could not write down and send': async (w) => {
    await calm(w); const { tryStrangers } = await import(`${w.starters}/web-internal-people/src/office/stranger.mjs`), ctx = (db) => ({ db: w.db, env: w.coreEnv, now: w.clock, wait: async () => {}, spent: { n: 0, db, most: 50 }, fetch: async () => { w.tried += 1; return new Response(null, { status: 403 }); } });
    w.db.sqlite.exec('DELETE FROM stranger'); w.tried = 0; const from = w.db.queries; await w.during(() => tryStrangers(ctx(41))); assert.deepEqual([w.tried, w.db.queries - from], [0, 0], 'not even its own questions'); await w.during(() => tryStrangers(ctx(40))); assert.equal(w.tried, 2);
    w.db.sqlite.exec('DELETE FROM stranger'); w.tried = 0; const some = ctx(40), go = some.fetch; some.fetch = (...a) => { some.spent.db = 45; return go(...a); }; await w.during(() => tryStrangers(some)); assert.equal(w.tried, 1, 'nor the next one when the first has used it up');
  },
  'many: a job begins only when the rest of the office has left it questions to the database': async (w) => {
    await running(w); const { round } = await import(`${w.starters}/web-internal-people/src/office/parts/app-jobs.mjs`); w.clock = MONDAY; w.logs.length = 0;
    for (const [db, asks, ran] of [[46, 0, 0], [45, 2, 0], [42, null, 1]]) { // nothing left even to look, room only to look, room for one whole job
      const spent = { n: 0, db, most: 50 }, from = w.db.queries; w.db.sqlite.prepare("UPDATE app_jobs SET next_at = ?, result = ''").run(new Date(MONDAY).toISOString()); w.ran.length = 0;
      await w.during(() => round({ db: w.db, env: w.coreEnv, lang: 'cs', look: {}, now: w.clock, spent, wait: async () => {}, fetch: (...a) => { spent.n += 1; return fetch(...a); } }));
      assert.equal(w.ran.length, ran, `${db}`); if (asks !== null) assert.equal(w.db.queries - from, asks, `${db}`);
    }
  },
};
