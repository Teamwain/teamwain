// T254 (#1573): files that change all the time leave room for the other jobs of the office on the free Cloudflare: fifty questions to the database in one round. OFFLINE, invented files and apps.
import assert from 'node:assert/strict';
import { APP, APP2, createWorld } from './internal-helpers.mjs';
import { dueJob, freeDb, running } from './office-app-jobs.mjs';
import { BASE, BASE2, withStorage } from './office-backups.mjs';
import { confirm, connected, excel } from './office-links.mjs';

const MINUTE = 60_000, FROM = Date.UTC(2027, 0, 4, 0, 0), OFFICE = '77777777-2222-3333-4444-555555555555'; // 1:00 in Prague, the copies begin
const jobFails = (w) => w.logs.filter((l) => /job-failed|app-job-broke|shape-failed/.test(l)).map((l) => JSON.parse(l)).map((l) => l.job ?? l.event);

/** The office with everything that asks at night: two watched apps, a copy of their data and of the office, a job of an app, asking from an AI, and `n` files that are different at every reading (seven versions, so a file whose turn comes in every sixth round is new too); `parts` = in how many pieces each is stored. */
export async function busy(w, n, { paid = false, parts = 0 } = {}) {
  await running(w); const cloudflare = w.net['api.cloudflare.com'];
  const { back } = await connected(w); await back(); await confirm(w, ['Item', 'Price', 'From']);
  await withStorage(w); const storage = w.net['api.cloudflare.com'], { CF_ACCOUNT } = w.coreEnv; w.net['api.cloudflare.com'] = (u, init) => (/\/d1\//.test(String(u)) ? storage(u, init) : cloudflare(u, init));
  Object.assign(w.coreEnv, { CF_ACCOUNT, OFFICE_D1: OFFICE }); w.db.sqlite.prepare('INSERT INTO databases (aud, id) VALUES (?, ?)').run(APP2, BASE2); assert.equal(w.db.rows('SELECT id FROM databases WHERE id = ?', BASE).length, 1);
  w.db.sqlite.exec(`INSERT INTO sources (kind, what, name, place, names, top, state, at, actor) SELECT 'm365', what, name || value, json_set(place, '$.n', value), names, top, 'new', at, actor FROM sources, json_each('[${Array.from({ length: n - 1 }, (_, i) => i + 2)}]');
    INSERT OR IGNORE INTO sets (source, name, columns, at) SELECT id, name, names, at FROM sources; INSERT INTO links (aud, set_id, columns, state, at, actor) SELECT '${APP}', id, '["Item"]', 'allowed', at, 'x' FROM sets WHERE source IS NOT NULL;
    UPDATE cards SET level = 'critical'; DELETE FROM app_jobs; INSERT INTO settings (key, value, at, actor) VALUES ('paid', '${paid}', 'x', 'setup')`);
  const books = await Promise.all(Array.from({ length: 7 }, (_, v) => excel(w, [['Prices', null, null], ['Item', 'Price', 'From'], ...Array.from({ length: parts * 1900 || 1 }, (_, i) => [parts ? `${i} `.padEnd(185, 'x') : 'Bolt', v + i, null])]))); let turn = 0; w.net['graph.microsoft.com'] = ((real) => (...a) => { w.ms.tag = `t${turn}`; w.ms.bytes = books[turn % 7]; return real(...a); })(w.net['graph.microsoft.com']);
  dueJob(w, APP, FROM); freeDb(w); const { round } = w; w.round = async (ms) => { turn += 1; w.logs.length = 0; await round(ms); };
  return w;
}
/** 24 rounds = two hours, from the beginning of the night unless `from` says otherwise. What did not get its turn, and how old the oldest file ever was. */
export async function night(w, { rounds = 24, from = FROM } = {}) {
  const out = { untried: 0, failed: {}, most: 0, oldest: 0, read: [] }, seen = new Map(w.db.rows('SELECT id FROM sources').map((s) => [s.id, from])); w.db.sqlite.prepare('UPDATE app_jobs SET next_at = ?').run(new Date(from).toISOString());
  for (let r = 0; r < rounds; r += 1) {
    const at = from + r * 5 * MINUTE; w.db.sqlite.exec('DELETE FROM stranger'); await w.round(at); // the try is always due
    if (!w.db.rows('SELECT 1 FROM stranger').length) out.untried += 1;
    for (const job of jobFails(w)) out.failed[job] = (out.failed[job] ?? 0) + 1;
    out.most = Math.max(out.most, w.db.queries); const fresh = w.db.rows('SELECT id FROM sources WHERE checked_at = ?', new Date(at).toISOString()); out.read.push(fresh.length);
    for (const s of fresh) seen.set(s.id, at);
    if (r) out.oldest = Math.max(out.oldest, ...[...seen.values()].map((t) => (at - t) / MINUTE));
  }
  out.copies = w.db.rows("SELECT state FROM backups WHERE state = 'ok'").length; out.jobs = w.ran.length;
  return out;
}

export const ROOM_SCENARIOS = {
  'room: files that change all the time leave the copies, the try of a stranger, the jobs of the apps and asking from an AI their questions': async (w) => {
    for (const [n, oldest] of [[3, 10], [4, 15], [6, 25], [10, 45]]) {
      const own = await (await createWorld(w.starters)).seed(), out = await night(await busy(own, n));
      assert.deepEqual([out.failed, out.untried, out.copies, out.jobs, out.oldest], [{}, 0, 3, 1, oldest], `${n} files: ${JSON.stringify(out)}`);
      assert.ok(out.most <= 50 && out.read.every((k) => k >= 1), `${n} files: every round reads one: ${out.read}`);
    }
  },
  'room: by day too, and what the apps do by themselves goes out in the hour it is due': async (w) => {
    await busy(w, 6); const out = await night(w, { from: FROM + 8 * 60 * MINUTE }); assert.deepEqual([out.failed, out.untried, out.jobs, w.db.rows('SELECT result FROM app_jobs')], [{}, 0, 1, [{ result: 'sent' }]], JSON.stringify(out));
  },
  'room: a paid Cloudflare reads all of them at once as before': async (w) => {
    await busy(w, 10, { paid: true }); Object.defineProperty(w.db, 'down', { value: false }); const out = await night(w, { rounds: 6 }); assert.deepEqual([out.read, out.failed], [[10, 0, 0, 10, 0, 0], {}]);
  },
  'room: a file another round gave up while it was read is not quietly back, the next round says it': async (w) => {
    await busy(w, 1); await w.round(FROM); const net = w.net['graph.microsoft.com'], { id } = w.db.rows('SELECT id FROM sources')[0], state = () => w.db.rows('SELECT state FROM sources')[0].state, kinds = () => w.db.rows("SELECT kind FROM notices WHERE kind LIKE 'source-%' ORDER BY id").map((r) => r.kind); assert.equal(state(), 'ok');
    w.net['graph.microsoft.com'] = (...a) => { w.db.sqlite.exec("UPDATE sources SET state = 'lost', mark = ''"); w.db.sqlite.prepare("INSERT INTO notices (at, kind, facts, urgent) VALUES ('2027-01-04T00:15:00.000Z', 'source-lost', ?, 1)").run(JSON.stringify({ name: 'Prices.xlsx', id })); w.net['graph.microsoft.com'] = net; return net(...a); };
    await w.round(FROM + 15 * MINUTE); assert.deepEqual([state(), kinds()], ['lost', ['source-lost']]); await w.round(FROM + 30 * MINUTE); assert.deepEqual([state(), kinds()], ['ok', ['source-lost', 'source-back']]);
    w.db.sqlite.exec("UPDATE sources SET state = 'lost', mark = ''; DELETE FROM notices WHERE kind = 'source-back'"); w.net['graph.microsoft.com'] = (...a) => { w.db.sqlite.exec("UPDATE sources SET state = 'new'"); w.net['graph.microsoft.com'] = net; return net(...a); };
    await w.round(FROM + 45 * MINUTE); assert.deepEqual([state(), kinds()], ['ok', ['source-lost']], 'an administrator put it right while it was read and knows it');
  },
  'room: the first file is read to the end also when the jobs before it left little, the second one waits and is the first next time': async (w) => {
    await busy(w, 2); const { round: files } = await import(`${w.starters}/web-internal-people/src/office/sources.mjs`), checked = () => w.db.rows('SELECT id FROM sources WHERE checked_at IS NOT NULL ORDER BY id').map((s) => s.id);
    const parts = [{ jobs: [{ id: 'before', every: 5, run: async ({ db }) => { for (let i = 0; i < 20; i += 1) await db.prepare('SELECT COUNT(*) FROM apps').first(); } }, { id: 'sources', every: 5, run: files }] }]; w.jobs = () => w.during(() => w.core.runJobs(w.coreEnv, w.clock, parts));
    await w.round(FROM); assert.deepEqual([checked(), jobFails(w)], [[1], []]); await w.round(FROM + 5 * MINUTE); assert.deepEqual([checked(), jobFails(w)], [[1, 2], []]);
  },
  'room: when not even one changed file fits, nothing breaks, the jobs after it go on, and once an hour the files go before all': async (w) => {
    await busy(w, 2); const { round: files } = await import(`${w.starters}/web-internal-people/src/office/sources.mjs`), before = []; let after = 0;
    const parts = [{ jobs: [{ id: 'before', every: 5, run: async ({ db, spent }) => { while (spent.db < 35) await db.prepare('SELECT COUNT(*) FROM apps').first(); } }, { id: 'sources', every: 5, run: async (ctx) => { before.push(ctx.spent.db); await files(ctx); } }, { id: 'after', every: 5, run: async ({ db }) => { await db.prepare('SELECT COUNT(*) FROM apps').first(); after += 1; } }] }]; w.jobs = () => w.during(() => w.core.runJobs(w.coreEnv, w.clock, parts));
    const read = new Map(); for (let r = 0; r < 36; r += 1) { const at = FROM + r * 5 * MINUTE; await w.round(at); assert.deepEqual(jobFails(w), [], `round ${r}`); for (const s of w.db.rows('SELECT id FROM sources WHERE checked_at = ?', new Date(at).toISOString())) read.set(s.id, [...(read.get(s.id) ?? []), r]); }
    assert.equal(before.filter((n) => n === 35).length, 33); assert.equal(after, 36); assert.deepEqual([...read.keys()].sort(), [1, 2], JSON.stringify([...read])); assert.deepEqual(w.db.rows("SELECT id FROM sources WHERE state IN ('lost', 'broken')"), []);
  },
  'room: one refusal after a long wait for its turn takes no data away, an hour of them does': async (w) => {
    await busy(w, 1); await w.round(FROM); const net = w.net['login.microsoftonline.com'], state = () => w.db.rows('SELECT state FROM sources')[0].state, late = FROM + 80 * MINUTE; w.net['login.microsoftonline.com'] = async () => Response.json({ error: 'invalid_client' }, { status: 401 });
    await w.round(late); assert.equal(state(), 'ok', 'the first one'); await w.round(late + 15 * MINUTE); await w.round(late + 40 * MINUTE); assert.equal(state(), 'ok'); await w.round(late + 60 * MINUTE); assert.equal(state(), 'lost');
    w.net['login.microsoftonline.com'] = net; await w.round(late + 80 * MINUTE); assert.equal(state(), 'ok'); w.net['login.microsoftonline.com'] = async () => new Response('', { status: 401 }); await w.round(late + 200 * MINUTE); assert.equal(state(), 'ok', 'counted anew after a good reading');
  },
  'room: no answer after a long time without a reading takes no data away, a day of it does': async (w) => {
    const DAY = 24 * 60 * MINUTE, state = () => w.db.rows('SELECT state FROM sources')[0].state, lost = () => w.db.rows("SELECT id FROM notices WHERE kind = 'source-lost'").length; await busy(w, 1); await w.round(FROM);
    const net = w.net['login.microsoftonline.com'], answers = { away: async () => new Response('', { status: 503 }), refused: async () => Response.json({ error: 'invalid_client' }, { status: 401 }) }, late = FROM + 10 * DAY, round = (kind, at) => { w.net['login.microsoftonline.com'] = answers[kind] ?? net; return w.round(at); };
    await round('away', late); assert.deepEqual([state(), lost()], ['ok', 0], 'the first one'); await round('away', late + DAY - 15 * MINUTE); assert.deepEqual([state(), lost()], ['ok', 0]); await round('away', late + DAY); assert.deepEqual([state(), lost()], ['lost', 1], 'but it has an end');
    const next = late + 5 * DAY; await round('', next); assert.equal(state(), 'ok'); await round('away', next + 5 * DAY); await round('refused', next + 5 * DAY + 5 * 60 * MINUTE); assert.equal(state(), 'ok', 'a refusal has an hour of its own');
    await round('away', next + 5 * DAY + 5 * 60 * MINUTE + 30 * MINUTE); await round('refused', next + 5 * DAY + 6 * 60 * MINUTE); assert.equal(state(), 'lost', 'and no answer in between does not make it longer');
  },
  'room: no room after a long time without a reading takes no data away, a day of it does, also when it is read each time': async (w) => {
    await busy(w, 1); await w.round(FROM); const { round: files } = await import(`${w.starters}/web-internal-people/src/office/sources.mjs`), row = () => w.db.rows('SELECT state, why FROM sources')[0], late = FROM + 10 * 24 * 60 * MINUTE; w.ms.bytes = await excel(w, [['Item', 'Price'], ['Bolt', 9]]);
    w.jobs = () => w.during(() => w.core.runJobs(w.coreEnv, w.clock, [{ jobs: [{ id: 'before', every: 5, run: async ({ db, spent }) => { while (spent.db < 35) await db.prepare('SELECT COUNT(*) FROM apps').first(); } }, { id: 'sources', every: 5, run: files }] }]));
    const net = w.net['login.microsoftonline.com']; for (const hours of [0, 1, 12, 22, 23]) { w.net['login.microsoftonline.com'] = hours === 22 ? async () => Response.json({ error: 'invalid_client' }, { status: 401 }) : net; await w.round(late + hours * 60 * MINUTE); assert.equal(row().state, 'ok', `${hours} hours`); } await w.round(late + 24 * 60 * MINUTE); assert.deepEqual({ ...row() }, { state: 'broken', why: 'spent' });
  },
  'room: a setting that cannot be read is said as a missing setting': async (w) => {
    for (const value of ['{"tenant":', '"text"', '7']) { const own = await (await createWorld(w.starters)).seed(); await busy(own, 1); await own.round(FROM); own.db.sqlite.prepare("UPDATE settings SET value = ? WHERE key = 'm365'").run(value); await own.round(FROM + 15 * MINUTE); assert.deepEqual({ ...own.db.rows('SELECT state, why FROM sources')[0] }, { state: 'broken', why: 'setup' }, value); }
  },
  'room: a changed file that has to wait does not hide that another one may not be read any more': async (w) => {
    await busy(w, 3); w.db.sqlite.exec("UPDATE sources SET place = json_set(place, '$.item', 'GONE') WHERE id = 3"); const real = w.net['graph.microsoft.com']; w.net['graph.microsoft.com'] = (u, init) => (/GONE/.test(String(u)) ? new Response('', { status: 403 }) : real(u, init));
    await w.round(FROM); assert.deepEqual([w.db.rows('SELECT id, state FROM sources ORDER BY id').map((s) => s.state), jobFails(w)], [['ok', 'new', 'lost'], []]);
  },
  'room: a file saved again with the same rows is not written again, only once a day': async (w) => {
    await busy(w, 1); const real = w.net['graph.microsoft.com'], sheets = [w.ms.bytes, await excel(w, [['Prices 2027', null, null], ['Item', 'Price', 'From', 'Note'], ['Bolt', 2.5, { date: 46388 }, 'new'], ['Nut', { f: 'B3*2', v: 5 }, null, null]]), await excel(w, [['Item', 'Price', 'From'], ['Bolt', 9, null], ['Nut', 5, null]])]; let now = 0;
    w.net['graph.microsoft.com'] = async (u, init) => { if (/\/content$/.test(String(u))) return new Response(sheets[now]); return real(u, init); };
    const at = () => w.db.rows('SELECT at FROM sets WHERE source IS NOT NULL')[0].at, checked = () => w.db.rows('SELECT checked_at FROM sources')[0].checked_at, iso = (ms) => new Date(ms).toISOString(); await w.round(FROM); assert.equal(at(), iso(FROM));
    now = 1; await w.round(FROM + 15 * MINUTE); assert.deepEqual([at(), checked()], [iso(FROM), iso(FROM + 15 * MINUTE)], 'read, not written'); now = 2; await w.round(FROM + 30 * MINUTE); assert.equal(at(), iso(FROM + 30 * MINUTE)); assert.match(w.db.rows('SELECT json FROM set_rows')[0].json, /9/);
    await w.round(FROM + 45 * MINUTE); assert.equal(at(), iso(FROM + 30 * MINUTE)); await w.round(FROM + 24 * 60 * MINUTE); assert.equal(at(), iso(FROM + 24 * 60 * MINUTE), 'another day');
  },
  'room: what does not change in a round is asked once, and asked again when the question failed or in the next round': async (w) => {
    await w.seed(); const { setting } = await import(`${w.starters}/web-internal-people/src/office/data.mjs`), got = [], TABLE = "SELECT 1 AS yes FROM sqlite_master WHERE type = 'table' AND name = 'apps'";
    const part = { jobs: [1, 2, 3].map((i) => ({ id: `j${i}`, every: 5, run: async ({ db }) => { got.push(await setting(db, 'hours'), await setting(db, 'paid', false), await setting(db, 'look')); w.db.down = i === 1; try { got.push((await db.prepare(TABLE).first())?.yes); } finally { w.db.down = false; } } })) };
    const put = (key, value) => w.db.sqlite.prepare("INSERT OR REPLACE INTO settings (key, value, at, actor) VALUES (?, ?, 'x', 'x')").run(key, JSON.stringify(value)); put('hours', 7); put('look', 'a'); w.db.queries = 0;
    await w.during(() => w.core.runJobs(w.coreEnv, FROM, [part])); assert.deepEqual([got, w.db.queries], [[7, false, 'a', 7, false, 'a', 1, 7, false, 'a', 1], 1 + 3 + 1], 'the settings once, the look three times, the table once it answers');
    put('hours', 8); got.length = 0; await w.during(() => w.core.runJobs(w.coreEnv, FROM, [part])); assert.equal(got[0], 8, 'a new round asks again');
  },
  'room: a big table in more parts leaves room too; what would take all of it is written in every other round': async (w) => {
    for (const [n, parts, oldest, untried, from] of [[6, 3, 25, 0, 0], [3, 6, 25, 2, 0], [3, 6, 25, 0, 8]]) {
      const own = await (await createWorld(w.starters)).seed(), out = await night(await busy(own, n, { parts }), { from: FROM + from * 60 * MINUTE }), said = `${n} files, ${parts} parts, ${from}: ${JSON.stringify(out)}`; assert.equal(own.db.rows('SELECT COUNT(*) AS n FROM set_rows WHERE set_id = 1')[0].n, parts);
      assert.deepEqual([out.failed, out.copies, out.jobs, out.oldest], [{}, from ? 0 : 3, 1, oldest], said); assert.ok(out.most <= 50 && out.untried <= untried, said);
    }
  },
  'room: a good reading that could not be written takes the time of an old refusal away': async (w) => {
    for (const [n, parts, left] of [[2, 0, 0], [1, 6, 0], [1, 0, 35]]) {
      const own = await (await createWorld(w.starters)).seed(); await busy(own, n, { parts }); await own.round(FROM); await own.round(FROM + 5 * MINUTE); const id = n; own.db.sqlite.exec(`UPDATE sources SET why = '2027-01-04T00:00:00.000Z', tried_at = CASE id WHEN ${id} THEN '2027-01-04T00:00:01.000Z' ELSE '2027-01-04T00:00:00.000Z' END`); const at = FROM + 60 * MINUTE, was = own.db.rows('SELECT checked_at FROM sources WHERE id = ?', id)[0].checked_at;
      if (left) { const { round: files } = await import(`${w.starters}/web-internal-people/src/office/sources.mjs`); own.jobs = () => own.during(() => own.core.runJobs(own.coreEnv, own.clock, [{ jobs: [{ id: 'before', every: 5, run: async ({ db, spent }) => { while (spent.db < left) await db.prepare('SELECT COUNT(*) FROM apps').first(); } }, { id: 'sources', every: 5, run: files }] }])); }
      await own.round(at); assert.deepEqual({ ...own.db.rows('SELECT why, state, checked_at FROM sources WHERE id = ?', id)[0] }, { why: left ? `|${new Date(at).toISOString()}` : '', state: 'ok', checked_at: was }, `${n} files, ${parts} parts: read, not written`);
    }
  },
};
