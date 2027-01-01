// T103c (#1203): copies of data, the way back in time, and the server of the company that takes the copies. Cloudflare and the storage are made up.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ADMIN_APP, APP, APP2, JANA, SIGNERS } from './internal-helpers.mjs';
import { change, page } from './office-base.mjs';

/** The script of the server and the periods, from the copy of the template that is being tried. */
const script = (w) => import(`${pathToFileURL(join(w.starters, 'web-internal-people/server/pull-backups.mjs')).href}?from=${encodeURIComponent(w.starters)}`);
const periods = (w) => import(pathToFileURL(join(w.starters, 'web-internal-people/src/retention.mjs')).href);
const inFolder = async (work) => { const folder = mkdtempSync(join(tmpdir(), 't142-')); try { return await work(folder); } finally { rmSync(folder, { recursive: true, force: true }); } };
const files = (folder, names) => { for (const name of names) { mkdirSync(join(folder, name, '..'), { recursive: true }); writeFileSync(join(folder, name), 'x'); } };

export const BASE = '11111111-2222-3333-4444-555555555555', BASE2 = '99999999-2222-3333-4444-555555555555', NIGHT = Date.UTC(2026, 11, 28, 1, 0), DAY = 86_400_000;
const at = (aud) => `/app?id=${aud}`;
export async function withStorage(w) {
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
/** What a page opened right now would say it showed (`seenOf` in parts/backups.mjs). */
export const seenNow = (w, aud = APP) => { const all = w.db.rows('SELECT id, undone_at, held_at FROM returns WHERE aud = ?', aud); return [Math.max(0, ...all.map((r) => r.id)), all.filter((r) => r.undone_at).length, all.map((r) => r.held_at ?? '').sort().at(-1) ?? ''].join(':'); };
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
    for (const [lang, said] of Object.entries({ cs: /záloha se nepovedla[^]*Poslední dobrá záloha zůstává\./, en: /the copy of data did not work[^]*The last good copy stays\./, de: /die Sicherung hat nicht geklappt[^]*Die letzte gute Sicherung bleibt\./ })) { const { text } = await page(w, '/', { headers: { 'Accept-Language': lang } }); assert.match(text, said); assert.doesNotMatch(text, /\{n\}|\d+ (?:dní|days|Tage)/, `${lang}: no period is promised`); }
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
    const back = (aud, days) => w.adminEnv.CORE.restore({ aud, to: new Date(w.clock - days * DAY).toISOString(), actor: 'owner@acme.example', seen: seenNow(w, aud) });
    assert.deepEqual(await back(APP2, 1), { error: 'setup' }); w.cf.status = 400; assert.deepEqual([await back(APP, 1), await back(APP, 8)], [{ error: 'away' }, { error: 'plan' }]);
    assert.match((await change(w, `/data-back?id=${APP}`, { action: 'data-back', aud: APP, to: new Date(w.clock - 8 * DAY).toISOString(), seen: seenNow(w) })).text, /On the free plan only the last 7 days/);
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
    const go = (more, options) => change(w, `/data-back?id=${APP}`, { action: 'data-back', aud: APP, to: when, seen: seenNow(w), ...more }, options);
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
    w.cf.status = 400; assert.match((await go()).text, /the data stayed as they are/);
    assert.deepEqual(await w.adminEnv.CORE.restore({ aud: APP, to: when, actor: JANA }), { error: 'setup' }, 'the core asks for the right again');
  },
  'server: takes the copies by itself, checks them, and only its machine gets in': async (w) => {
    await withStorage(w); w.coreEnv.OFFICE_D1 = '77777777-2222-3333-4444-555555555555'; await w.run(NIGHT, 60);
    const { pull } = await script(w), folder = mkdtempSync(join(tmpdir(), 't103c-'));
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
  'periods: the row, the script and every sentence say the same number, in every language': async (w) => {
    const { COPY_DAYS } = await periods(w), DAYS = { cs: 'dní', en: 'days', de: 'Tage' }; assert.equal(COPY_DAYS, 90); assert.equal((await script(w)).COPY_DAYS, COPY_DAYS);
    const pages = async (lang) => { const headers = { 'Accept-Language': lang }, papers = await (await w.admin({ action: 'papers' }, { path: '/papers', headers })).text(), settings = (await page(w, '/settings', { headers })).text; return { papers, settings }; };
    await withStorage(w); await w.run(NIGHT, 30);
    for (const lang of Object.keys(DAYS)) {
      const readme = readFileSync(join(w.starters, `web-internal-people/README.${lang}.md`), 'utf8'), said = [...readme.split(/^## /m).find((p) => p.includes('pull-backups.mjs')).matchAll(/(?<!\d)(\d+) (?:dní|dnech|days|Tagen?)(?!\p{L})/gu)].map((m) => Number(m[1]));
      assert.ok(said.length >= 2 && said.every((n) => n === COPY_DAYS), `${lang}: ${said}`); assert.ok(readme.includes(`| ${COPY_DAYS} ${DAYS[lang]} |`), lang);
      const before = await pages(lang); for (const text of Object.values(before)) assert.doesNotMatch(text.replace(/<li>(?:Slack)[^<]*/g, ''), new RegExp(`${COPY_DAYS} ${DAYS[lang]}`), `${lang}: not promised before the storage has the rule`);
    }
    w.db.sqlite.prepare("INSERT INTO settings VALUES ('copies_days', '\"unknown\"', 'x', 'x')").run(); assert.match((await pages('en')).papers, /the period is not known/);
    w.db.sqlite.prepare("UPDATE settings SET value = ? WHERE key = 'copies_days'").run(String(COPY_DAYS)); w.db.sqlite.exec("UPDATE backups SET pulled_at = 'x'");
    for (const lang of Object.keys(DAYS)) { const { papers, settings } = await pages(lang); for (const text of [papers, settings]) { assert.ok(text.includes(`${COPY_DAYS} ${DAYS[lang]}`), lang); assert.doesNotMatch(text, /nejdou smazat|nobody can delete|nicht löschbar|\{\w+\}/); } assert.match(papers, /pull-backups\.mjs/); const lines = papers.match(/<li>(?:Zálohy|Copies of data|Sicherungen)[^<]*/g); assert.equal(lines.length, 2); for (const line of lines) assert.equal(Number(/\d+/.exec(line)[0]), COPY_DAYS, line); }
  },
  'periods: the row of a copy goes when its file does, not before': async (w) => {
    await withStorage(w); await w.run(NIGHT, 30); w.db.sqlite.exec('DELETE FROM databases');
    const { COPY_DAYS } = await periods(w); await w.run(NIGHT + COPY_DAYS * DAY - 3_600_000, 5); assert.equal(made(w).length, 1); await w.run(NIGHT + COPY_DAYS * DAY + 300_000, 5); assert.equal(made(w).length, 0);
  },
  'server: old copies go after the same period, only its own files, never the last one': async (w) => inFolder(async (folder) => {
    const { clean, pull } = await script(w), old = (id, more = '') => `${APP}/2026-01-01-${id}.sql${more}`, quiet = { say: () => {} };
    const foreign = [`${APP}/notes.txt`, `${APP}/2026-01-01-1.sql.gz`, `${APP}/old 2026-01-01-1.sql`, 'accounting/2026-01-01-1.sql', 'accounting/2026-01-01-2.sql', '2026-01-01-1.sql'];
    files(folder, [old(1), old(2), old(3, '.part'), `${APP}/2026-05-01-9.sql`, `${APP2}/2025-01-01-4.sql`, `${APP2}/2025-01-01-10.sql`, `${APP2}/2026-05-01-11.sql.part`, ...foreign]);
    symlinkSync(join(folder, 'accounting'), join(folder, 'e'.repeat(64)));
    const left = () => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(folder.length + 1)).filter((f) => !f.startsWith('eee')).sort();
    const now = Date.UTC(2026, 4, 2), stay = [`${APP}/2026-05-01-9.sql`, `${APP2}/2025-01-01-10.sql`, `${APP2}/2026-05-01-11.sql.part`, ...foreign].sort();
    assert.equal(clean(folder, { now, ...quiet }), 4); assert.deepEqual(left(), stay, 'the only old copy of an app stays, half a file is no copy');
    assert.equal(clean(folder, { now: now + 1000 * DAY, ...quiet }), 1, 'only the half'); assert.ok(left().includes(`${APP}/2026-05-01-9.sql`));
    assert.equal(clean(join(folder, 'nothing-yet'), quiet), 0);
    files(folder, [old(1)]); await assert.rejects(pull(folder, { url: 'https://admin.example', id: 'i', secret: 's', get: async () => new Response('', { status: 500 }), now, ...quiet }), /answered 500/); assert.ok(!left().includes(old(1)), 'an outage of the cloud does not stop the period');
    const file = join(folder, 'accounting/2026-01-01-1.sql'), heard = [], take = (get) => pull(file, { url: 'https://admin.example', id: 'i', secret: 's', now, get, say: (l) => heard.push(l) }); // a file where the folder should be: the cleaning fails too
    await assert.rejects(take(async () => new Response('', { status: 403 })), /machine sign-in is not valid/); assert.match(heard.join(), /old copies were not deleted: ENOTDIR/); heard.length = 0;
    await assert.rejects(take(async () => Response.json([])), /old copies were not deleted: ENOTDIR/, 'only the cleaning failed: still a failure'); assert.deepEqual(heard, [], 'said once');
  }),
  'server: the period is whole days, over 29 February and over the change of the clock': async (w) => inFolder(async (folder) => {
    const { clean, COPY_DAYS } = await script(w), zone = process.env.TZ; process.env.TZ = 'Europe/Prague';
    try {
      for (const day of [Date.UTC(2028, 0, 15), Date.UTC(2027, 0, 15), Date.UTC(2026, 8, 1)]) { // a leap year, a usual one, the end of summer time
        const name = `${APP}/${new Date(day).toISOString().slice(0, 10)}-1.sql`, end = day + (COPY_DAYS + 1) * DAY; files(folder, [name, `${APP}/2099-01-01-2.sql`]);
        assert.equal(clean(folder, { now: end - 1, say: () => {} }), 0, name); assert.equal(clean(folder, { now: end, say: () => {} }), 1, name);
      }
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  }),
};
