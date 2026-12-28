// T103c (#1203): copies of data, the way back in time, and the server of the company that takes the copies. Cloudflare and the storage are made up.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ADMIN_APP, APP, APP2, JANA, SIGNERS } from './internal-helpers.mjs';
import { change, page } from './office-base.mjs';

const { pull } = await import(new URL('../../../templates/starter-app/web-internal-people/server/pull-backups.mjs', import.meta.url).href);

const BASE = '11111111-2222-3333-4444-555555555555', BASE2 = '99999999-2222-3333-4444-555555555555', NIGHT = Date.UTC(2026, 11, 28, 1, 0), DAY = 86_400_000;
const at = (aud) => `/app?id=${aud}`;
async function withStorage(w) {
  await w.seed();
  w.stored = new Map(); w.cf = { log: [], steps: 1, status: 200, dump: 'CREATE TABLE x; INSERT INTO x VALUES (1);' };
  const bucket = { put: async (k, v) => { w.stored.set(k, v); }, get: async (k) => (w.stored.has(k) ? { body: w.stored.get(k) } : null) };
  Object.assign(w.coreEnv, { CF_ACCOUNT: 'acc', CF_DATA: 'data-key', BACKUPS: bucket });
  Object.assign(w.adminEnv, { SERVER_ID: 'server.access', BACKUPS: bucket, CORE: { restore: (x) => w.during(() => new w.core.ForAdmin(w.ctx, w.coreEnv).restore(x)), undo: (x) => w.during(() => new w.core.ForAdmin(w.ctx, w.coreEnv).undo(x)) } });
  const polls = new Map();
  w.net['api.cloudflare.com'] = async (url, init) => {
    assert.equal(init.headers.Authorization, 'Bearer data-key');
    const u = new URL(url), [, base, path] = /\/d1\/database\/([^/]+)\/(.+)$/.exec(u.pathname);
    w.cf.log.push(`${path} ${base === BASE ? 1 : 2}${u.search}`);
    if (w.cf.status !== 200) return Response.json({ success: false, errors: [{ code: 7, message: 'jana@acme.example' }] }, { status: w.cf.status });
    if (path === 'time_travel/restore') return Response.json({ success: true, result: { bookmark: 'now', previous_bookmark: `before-${w.cf.log.length}` } });
    const n = (polls.get(base) ?? 0) + 1; polls.set(base, n);
    return Response.json({ success: true, result: n > w.cf.steps ? (polls.delete(base), { at_bookmark: 'm', status: 'complete', result: { signed_url: 'https://dump.example/x' } }) : { at_bookmark: 'm' } });
  };
  w.net['dump.example'] = async () => new Response(w.cf.dump);
  await change(w, at(APP), { action: 'data-base', aud: APP, base: BASE });
  w.run = async (from, minutes) => { for (let i = 0; i < minutes; i += 5) { w.clock = from + i * 60_000; await w.jobs(w.clock); } };
  return w;
}
const made = (w) => w.db.rows('SELECT state FROM backups ORDER BY id').map((r) => r.state);
const machine = async (w, path, init = {}, claims = {}) => { const token = await SIGNERS.ours.sign({ ...w.appClaims({ aud: [ADMIN_APP], common_name: 'server.access', sub: '', ...claims }), ...(claims.email ? {} : { email: undefined }) }); return w.admin(null, { path, token, ...init }); };

export const BACKUP_SCENARIOS = {
  'backups: one copy a night for each app with a database, never by day, one after another': async (w) => {
    await withStorage(w); await change(w, at(APP2), { action: 'data-base', aud: APP2, base: BASE2 }); w.cf.steps = 2;
    await w.run(NIGHT - 14 * 3_600_000, 60); assert.deepEqual(made(w), []);
    await w.run(NIGHT, 60);
    assert.deepEqual(made(w), ['ok', 'ok']);
    assert.deepEqual(w.cf.log, ['export 1', 'export 1', 'export 1', 'export 2', 'export 2', 'export 2']);
    assert.deepEqual([...w.stored.keys()], [`${APP}/2026-12-28-1.sql`, `${APP2}/2026-12-28-2.sql`]);
    await w.run(NIGHT + DAY, 60); assert.equal(made(w).length, 4);
    await change(w, at(APP), { action: 'level', aud: APP, level: 'tool' });
    await w.run(NIGHT + 2 * DAY, 60); assert.equal(made(w).length, 5, 'a helper once a week');
    assert.match((await page(w, at(APP2))).text, /stored in your cloud/);
    w.coreEnv.OFFICE_D1 = '77777777-2222-3333-4444-555555555555';
    await w.run(NIGHT + 3 * DAY, 60);
    assert.ok([...w.stored.keys()].some((k) => k.startsWith('office/')), 'the list of people and the library too');
  },
  'backups: what did not work is said, an empty file is no copy, one never blocks the others': async (w) => {
    await withStorage(w); await change(w, at(APP2), { action: 'data-base', aud: APP2, base: BASE2 });
    w.cf.dump = ''; await w.run(NIGHT, 30);
    assert.deepEqual([made(w)[0], w.stored.size], ['failed', 0]);
    assert.match((await page(w)).text, /the copy of data did not work/);
    w.cf.dump = 'x'; w.cf.steps = 1e9; const failed = made(w).filter((s) => s === 'failed').length; await w.run(NIGHT + DAY, 150);
    assert.ok(made(w).filter((s) => s === 'failed').length > failed && !made(w).slice(0, -1).includes('running'), 'an endless export is given up after two hours');
    w.cf.steps = 1; w.cf.status = 403; await w.run(NIGHT + 2 * DAY, 15);
    assert.equal(made(w).at(-1), 'failed');
    assert.ok(!w.logs.some((l) => l.includes('jana@')));
    delete w.coreEnv.CF_DATA; const n = made(w).length; await w.run(NIGHT + 3 * DAY, 30); assert.equal(made(w).length, n, 'nothing set up = nothing pretended');
  },
  'server: "it does not take the copies" is said only when a copy really waits for it': async (w) => {
    await withStorage(w); await change(w, at(APP), { action: 'level', aud: APP, level: 'tool' });
    const said = () => w.db.rows("SELECT * FROM notices WHERE kind = 'backup-stale'").length, days = async (n) => { for (let i = 0; i < n; i += 1) { w.clock += DAY; await w.jobs((Math.floor(w.clock / DAY) + 0.5) * DAY); } }; // at noon, when no copy is made
    await w.run(NIGHT, 30); await days(5); assert.equal(said(), 0, 'nobody has ever taken a copy: there is no server');
    w.db.sqlite.prepare('UPDATE backups SET pulled_at = ?').run(new Date(w.clock).toISOString()); await days(6); assert.equal(said(), 0, 'a helper has one copy a week and the server has it');
    const day = Math.ceil((w.clock - NIGHT) / DAY); await w.run(NIGHT + day * DAY, 30); assert.equal(made(w).length, 2); await days(2); assert.equal(said(), 0); await days(2); assert.equal(said(), 1);
  },
  'backups: the list of people is never the database of an app; the free plan is said': async (w) => {
    const own = '77777777-2222-3333-4444-555555555555'; await withStorage(w); w.adminEnv.OFFICE_D1 = w.coreEnv.OFFICE_D1 = own;
    for (const base of [own, own.toUpperCase(), BASE]) assert.match((await change(w, at(APP2), { action: 'data-base', aud: APP2, base })).text, /belongs to the administration or to another app/);
    w.db.sqlite.prepare('INSERT INTO databases VALUES (?, ?)').run(APP2, own); // even if it got there another way
    await w.run(NIGHT, 90); assert.deepEqual([...w.stored.keys()].map((k) => k.split('/')[0]).sort(), [APP, 'office'].sort());
    const back = (aud, days) => w.adminEnv.CORE.restore({ aud, to: new Date(w.clock - days * DAY).toISOString(), actor: 'owner@acme.example' });
    assert.deepEqual(await back(APP2, 1), { error: 'setup' }); w.cf.status = 500; assert.deepEqual([await back(APP, 1), await back(APP, 8)], [{ error: 'away' }, { error: 'plan' }]);
    assert.match((await change(w, `/data-back?id=${APP}`, { action: 'data-back', aud: APP, to: new Date(w.clock - 8 * DAY).toISOString() })).text, /On the free plan only the last 7 days/);
  },
  'data back: said first, done once, can be undone, by an administrator only': async (w) => {
    await withStorage(w); w.clock = Date.UTC(2026, 11, 28, 13, 0); w.cf.log.length = 0;
    const list = await page(w, `/data-back?id=${APP}`);
    assert.match(list.text, /An hour ago[^]*This morning[^]*Yesterday at this time/);
    const to = '2026-12-28T06:00'; // on the clock in Prague
    assert.match((await page(w, `/data-back?id=${APP}&to=${to}`)).text, /Take the data of Faktury back\?[^]*It can be undone[^]*Goes away: what people did/);
    assert.equal(w.cf.log.length, 0, 'looking changes nothing');
    const when = /name="to" value="([^"]+)"/.exec((await page(w, `/data-back?id=${APP}&to=${to}`)).text)[1];
    assert.equal(when, '2026-12-28T05:00:00.000Z');
    const go = (more, options) => change(w, `/data-back?id=${APP}`, { action: 'data-back', aud: APP, to: when, ...more }, options);
    assert.equal((await go({}, { email: JANA })).status, 403);
    assert.equal((await go()).to, at(APP));
    assert.deepEqual(w.cf.log, ['time_travel/restore 1?timestamp=2026-12-28T05%3A00%3A00.000Z']);
    assert.match((await page(w, at(APP))).text, /The data are back from[^]*Undo it/);
    assert.deepEqual(w.db.rows("SELECT action FROM history WHERE action LIKE 'data-%'").map((r) => r.action), ['data-back']);
    assert.equal(w.db.rows("SELECT * FROM notices WHERE kind = 'data-back'").length, 1, 'the other administrators hear about it');
    assert.equal((await change(w, at(APP), { action: 'data-undo', id: 1 })).to, at(APP));
    assert.equal(w.cf.log.at(-1), 'time_travel/restore 1?bookmark=before-1');
    assert.equal((await change(w, at(APP), { action: 'data-undo', id: 1 })).status, 400, 'once');
    for (const bad of [{ to: '2026-11-01T00:00:00Z' }, { to: '2027-06-01T00:00:00Z' }, { to: 'x' }, { aud: APP2 }, { aud: 'x' }]) assert.equal((await go(bad)).status, 400, JSON.stringify(bad));
    w.cf.status = 500; assert.match((await go()).text, /the data stayed as they are/);
    assert.deepEqual(await w.adminEnv.CORE.restore({ aud: APP, to: when, actor: JANA }), { error: 'setup' }, 'the core asks for the right again');
  },
  'server: takes the copies by itself, checks them, and only its machine gets in': async (w) => {
    await withStorage(w); w.coreEnv.OFFICE_D1 = '77777777-2222-3333-4444-555555555555'; await w.run(NIGHT, 60);
    const folder = mkdtempSync(join(tmpdir(), 't103c-'));
    try {
      const get = async (url, init) => { assert.equal(init.headers['CF-Access-Client-Secret'], 's'); const u = new URL(url); return w.admin(init.method === 'POST' ? { x: '1' } : null, { path: u.pathname, token: await SIGNERS.ours.sign({ ...w.appClaims({ aud: [ADMIN_APP], common_name: 'server.access' }), email: undefined }) }); };
      const take = () => pull(folder, { url: 'https://admin.example', id: 'i', secret: 's', get, say: () => {} });
      const [key, bytes] = [...w.stored].find(([k]) => k.startsWith(APP));
      assert.deepEqual((await (await get('https://admin.example/server/backups', { headers: { 'CF-Access-Client-Secret': 's' } })).json()).map((b) => b.key.split('/')[0]), [APP]);
      w.stored.set(key, new Uint8Array([1, 2]));
      await assert.rejects(take(), /did not arrive whole/);
      assert.equal(w.db.rows('SELECT * FROM backups WHERE pulled_at IS NOT NULL').length, 0, 'not taken = the cloud knows');
      w.stored.set(key, bytes);
      assert.equal(await take(), 1);
      assert.deepEqual(readFileSync(join(folder, key), 'utf8'), w.cf.dump);
      assert.deepEqual(readdirSync(folder), [APP], 'the copy with the key of the gate stays in the cloud');
      assert.equal(await take(), 0);
      await assert.rejects(pull(folder, { url: 'http://admin.example', id: 'i', secret: 's', get }), /https/);
    } finally { rmSync(folder, { recursive: true, force: true }); }
    assert.match((await page(w, at(APP))).text, /stored in your cloud and on your server/);
    for (const claims of [{ common_name: 'other.access' }, { email: 'owner@acme.example' }, { email: JANA }, { aud: [APP] }]) assert.equal((await machine(w, '/server/backups', {}, claims)).status, 403, JSON.stringify(claims));
    assert.equal((await machine(w, '/')).status, 403, 'the machine sees no page');
    assert.equal((await machine(w, '/people')).status, 403);
    assert.equal((await machine(w, '/server/backups/999')).status, 404);
    w.db.sqlite.prepare("INSERT INTO backups (aud, at, state) VALUES (?, ?, 'ok')").run(APP, new Date(w.clock).toISOString());
    w.clock += 4 * DAY; await w.jobs(Math.ceil(w.clock / (720 * 60_000)) * 720 * 60_000);
    assert.equal(w.db.rows("SELECT * FROM notices WHERE kind = 'backup-stale'").length, 1);
  },
};
