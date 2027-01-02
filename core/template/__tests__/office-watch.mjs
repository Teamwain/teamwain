// T103b (#1203): watching the apps and the messages to the administrators. The apps, Cloudflare and the mail are made up.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP, APP2, JANA, OWNER, SIGNERS, TEAM } from './internal-helpers.mjs';
import { change, page } from './office-base.mjs';

const MINUTE = 60_000, WATCH = 'watch.access';
/** As the real one (27. 12. 2026): a Worker reaches another one of the same account at *.workers.dev only with this in its settings. */
const REACHES = /^compatibility_flags = \["global_fetch_strictly_public"\]/m.test(readFileSync(new URL('../../../templates/starter-app/web-internal-people/wrangler.core.toml', import.meta.url), 'utf8'));
const url = (aud) => `/app?id=${aud}`;
/** Two apps with addresses; `w.apps[host]` = what the app answers. */
export async function withApps(w) {
  await w.seed();
  w.hurry = true; w.clock = Date.UTC(2026, 11, 28, 9, 0); // a Monday, 10:00 in Prague
  Object.assign(w.coreEnv, { WATCH_ID: WATCH, WATCH_SECRET: 'made-up', CF_ACCOUNT: 'acc', CF_APPS: 'made-up', MAIL_FROM: 'office@acme.example', MAIL: { send: async (m) => { if (w.mailDown) throw new Error('E_X'); w.mails.push(m); } } });
  w.stranger = () => new Response(null, { status: 302, headers: { Location: `https://${TEAM}/cdn-cgi/access/login/x` } }); // T199: whoever comes without the key is sent to the sign-in
  Object.assign(w, { mails: [], asked: [], puts: [], versions: { faktury: [{ created_on: '2026-12-01T00:00:00Z', versions: [{ version_id: 'v1', percentage: 100 }] }, { created_on: '2026-11-01T00:00:00Z', versions: [{ version_id: 'v0', percentage: 100 }] }] }, scripts: { faktury: '1', sklad: '1' }, apps: { 'faktury.acme.workers.dev': { ok: true, version: 'v1' }, 'sklad.acme.workers.dev': { ok: true, version: 'v1' } } });
  for (const host of Object.keys(w.apps)) w.net[host] = async (u, init) => { if (!String(u).endsWith('/__teamwain/health')) return w.stranger(String(u), init); w.asked.push(host); if (!REACHES) return new Response('error code: 1042', { status: 404 }); assert.equal(init.headers['CF-Access-Client-Id'], WATCH); const a = w.apps[host]; if (a === 'down') throw new Error('net'); return typeof a === 'function' ? a() : Response.json(a, { status: a.ok ? 200 : 500 }); };
  w.net['api.cloudflare.com'] = async (u, init) => {
    assert.match(init.headers.Authorization, /^Bearer /);
    const name = /\/scripts\/([^/]+)\/deployments$/.exec(u)?.[1];
    if (name && init.method === 'POST') { if (w.noWay) return new Response('no', { status: 403 }); const b = JSON.parse(init.body); w.puts.push([name, b.versions]); w.versions[name].unshift({ created_on: new Date(w.clock).toISOString(), ...b }); w.back?.(name); return Response.json({ result: {} }); }
    if (name) return Response.json({ result: { deployments: w.versions[name] } });
    return Response.json({ result: Object.entries(w.scripts).map(([id, modified_on]) => ({ id, modified_on })) });
  };
  await change(w, url(APP), { action: 'card', aud: APP, about: '', url: 'https://faktury.acme.workers.dev/', owner: '', repo: '' });
  await change(w, url(APP2), { action: 'card', aud: APP2, about: '', url: 'https://sklad.acme.workers.dev/', owner: '', repo: '' });
  w.tick = async (minutes = 5) => { for (let i = 0; i < minutes; i += 5) { w.clock += 5 * MINUTE; await w.jobs(); } };
  w.asks = async (minutes) => { w.asked.length = 0; await w.tick(minutes); return w.asked.filter((h) => h.startsWith('faktury')).length; };
  return w;
}
const kinds = (w) => w.db.rows('SELECT kind FROM notices ORDER BY id').map((r) => r.kind);

export const WATCH_SCENARIOS = {
  'watch: a new app is looked at once, also at night and whatever its importance': async (w) => {
    await withApps(w); w.clock = Date.UTC(2026, 11, 27, 23, 0); // a Sunday
    await change(w, url(APP), { action: 'level', aud: APP, level: 'tool' });
    assert.deepEqual([await w.asks(60), w.db.rows("SELECT state FROM health").map((r) => r.state)], [1, ['ok', 'ok']]);
    assert.match((await page(w)).text, /Everything runs/);
  },
  'watch: how often depends on how important the app is': async (w) => {
    await withApps(w);
    assert.equal(await w.asks(120), 2, 'a normal app once an hour');
    await change(w, url(APP), { action: 'level', aud: APP, level: 'critical' });
    assert.equal(await w.asks(60), 12, 'a critical one every five minutes');
    w.clock = Date.UTC(2026, 11, 28, 23, 0);
    assert.equal(await w.asks(60), 12, 'also at night');
    await change(w, url(APP), { action: 'level', aud: APP, level: 'normal' });
    assert.equal(await w.asks(120), 0, 'a normal one sleeps');
    await change(w, url(APP), { action: 'level', aud: APP, level: 'tool' });
    w.clock = Date.UTC(2026, 11, 29, 9, 0);
    assert.equal(await w.asks(240), 0, 'a helper only after a change');
    w.scripts.faktury = '2';
    assert.equal(await w.asks(60), 1);
    assert.match((await page(w)).text, /Everything runs/);
    await change(w, url(APP), { action: 'state', aud: APP, state: 'stopped' });
    w.scripts.faktury = '3';
    assert.equal(await w.asks(60), 0, 'a stopped app is not watched');
  },
  'watch: an outage is two failures in a row, the administrator hears about it and about the way back': async (w) => {
    await withApps(w);
    await change(w, url(APP), { action: 'level', aud: APP, level: 'critical' });
    await w.tick(10);
    w.mails.length = 0; w.db.sqlite.exec("UPDATE notices SET mailed_at = 'x'");
    w.apps['faktury.acme.workers.dev'] = 'down';
    await w.tick();
    assert.deepEqual([kinds(w), (await page(w)).text.includes('Not working')], [[], false], 'one lost packet is no outage');
    await w.tick();
    assert.deepEqual(kinds(w), ['outage']);
    assert.match((await page(w)).text, /<h1>Not working: Faktury<\/h1>[^]*Faktury: stopped working/);
    await w.tick(30);
    assert.deepEqual(kinds(w), ['outage'], 'said once');
    w.apps['faktury.acme.workers.dev'] = { ok: true, version: 'v1' };
    await w.tick();
    assert.deepEqual(kinds(w), ['outage', 'back']);
    assert.match((await page(w)).text, /Everything runs|Apps of the company/);
    await w.tick();
    assert.deepEqual(w.mails.map((m) => [m.to, m.subject]), [[OWNER, 'Faktury přestala fungovat'], [OWNER, 'Faktury zase funguje']]);
    assert.ok(!JSON.stringify(w.mails).includes(JANA), 'no names of colleagues');
  },
  'watch: not let in, no key or a strange answer is "not known", never "works"': async (w) => {
    await withApps(w);
    for (const [answer, state] of [[() => new Response(null, { status: 302, headers: { Location: 'https://acme.cloudflareaccess.com' } }), 'unknown'], [() => new Response('Locked', { status: 403 }), 'unknown'], [() => new Response('<h1>hi</h1>'), 'bad'], [() => Response.json({ ok: 'yes' }), 'bad'], [() => new Response('', { status: 500 }), 'bad']]) {
      w.db.sqlite.exec('DELETE FROM health');
      w.apps['faktury.acme.workers.dev'] = answer;
      await w.tick(10);
      assert.equal(w.db.rows('SELECT state FROM health WHERE aud = ?', APP)[0].state, state, String(answer));
      assert.ok(!(await page(w)).text.includes('Everything runs'), String(answer));
    }
    delete w.coreEnv.WATCH_SECRET;
    w.db.sqlite.exec('DELETE FROM health');
    assert.equal(await w.asks(10), 0, 'without a key nobody knocks');
    assert.equal(w.db.rows('SELECT state FROM health WHERE aud = ?', APP)[0].state, 'unknown');
  },
  'watch: every change of a published app is said, also of a helper, in one message in the morning': async (w) => {
    await withApps(w);
    for (const aud of [APP, APP2]) await change(w, url(aud), { action: 'level', aud, level: 'tool' });
    w.clock = Date.UTC(2026, 11, 28, 20, 0);
    await w.tick(10);
    w.scripts = { faktury: '2', sklad: '2' };
    await w.tick(10);
    assert.deepEqual(kinds(w), ['changed', 'changed']);
    assert.equal(w.mails.length, 0, 'not at night');
    w.clock = Date.UTC(2026, 11, 29, 6, 0);
    await w.tick(60);
    assert.equal(w.mails.length, 1);
    assert.match(w.mails[0].text, /Faktury byla změněna a funguje[^]*Sklad byla změněna a funguje/);
    const { says } = await import(join(w.starters, 'web-internal-people/src/office/parts/watch.mjs'));
    for (const kind of ['reverted', 'repaired']) assert.ok(says({ kind, facts: {} }, 'cs').note, kind);
  },
  'watch: a new version that does not work goes back by itself, whatever its importance, and the administrator hears about it': async (w) => {
    await withApps(w); await change(w, url(APP), { action: 'level', aud: APP, level: 'tool' }); await w.tick(10); w.mails.length = 0; w.db.sqlite.exec("UPDATE notices SET mailed_at = 'x'");
    const host = 'faktury.acme.workers.dev', put = (id) => { w.scripts.faktury = id; w.versions.faktury.unshift({ created_on: new Date(w.clock).toISOString(), versions: [{ version_id: id, percentage: 100 }] }); };
    w.back = () => { w.scripts.faktury = 'back'; w.apps[host] = { ok: true, version: 'v1' }; };
    put('v2'); w.apps[host] = () => new Response('broken', { status: 500 }); await w.tick();
    assert.deepEqual(w.puts, [['faktury', [{ version_id: 'v1', percentage: 100 }]]], 'at once, not after an hour'); assert.deepEqual(kinds(w), ['reverted']); assert.equal(w.db.rows("SELECT actor FROM history WHERE action = 'version-back'")[0].actor, 'office');
    assert.match((await page(w)).text, /Faktury: went back to the previous version[^]*the data stayed/); assert.match((await page(w, '/people')).text, /previous version put back/);
    await w.tick(60); assert.deepEqual(kinds(w), ['reverted'], 'the old version works, nothing more to say'); assert.deepEqual(w.mails.map((m) => m.subject), ['Faktury se vrátila k předchozí verzi']);
    // The version before fails too: one step only, then it is an outage and a person has to look.
    await change(w, url(APP), { action: 'level', aud: APP, level: 'critical' }); await w.tick(10); w.back = () => { w.scripts.faktury = 'back2'; }; put('v3'); w.apps[host] = 'down'; await w.tick(30);
    assert.equal(w.puts.length, 2); assert.deepEqual(kinds(w), ['reverted', 'reverted', 'outage']);
    w.db.sqlite.exec("UPDATE health SET state = 'ok', fails = 0, deployed_at = 'older'"); await w.tick(15); assert.equal(w.puts.length, 2, 'our own way back is never taken back, that would bring the broken one');
  },
  'watch: nothing goes back without a new version, after one failure, or when Cloudflare says no': async (w) => {
    await withApps(w); await change(w, url(APP), { action: 'level', aud: APP, level: 'critical' }); await w.tick(10); const host = 'faktury.acme.workers.dev';
    w.apps[host] = 'down'; await w.tick(15); assert.deepEqual([w.puts, kinds(w)], [[], ['outage']], 'an old version fails: the change is not to blame'); w.apps[host] = { ok: true, version: 'v1' }; await w.tick(10);
    const put = (id) => { w.scripts.faktury = id; w.versions.faktury.unshift({ created_on: new Date(w.clock).toISOString(), versions: [{ version_id: id, percentage: 100 }] }); };
    let n = 0; put('v2'); w.apps[host] = () => ((n += 1) === 1 ? new Response('x', { status: 500 }) : Response.json({ ok: true, version: 'v2' })); await w.tick(10); assert.deepEqual([w.puts, kinds(w)], [[], ['outage', 'back', 'changed']]);
    w.noWay = true; put('v4'); w.apps[host] = 'down'; await w.tick(10); assert.deepEqual([w.puts, kinds(w).at(-1)], [[], 'outage']);
  },
  'watch: a change after a report that was being worked on is a repair': async (w) => {
    await withApps(w); await w.tick(60); w.db.sqlite.prepare("INSERT INTO messages (at, kind, aud, email, text, state) VALUES ('x', 'problem', ?, ?, 'It does not print', 'work')").run(APP, JANA);
    w.scripts = { faktury: '2', sklad: '2' }; await w.tick(); assert.deepEqual(kinds(w).toSorted(), ['changed', 'repaired']);
  },
  'watch: a message that was not sent waits and is on the page': async (w) => {
    await withApps(w);
    await change(w, url(APP), { action: 'level', aud: APP, level: 'critical' });
    w.mailDown = true; w.apps['faktury.acme.workers.dev'] = 'down';
    await w.tick(15);
    assert.equal(w.mails.length, 0);
    w.mailDown = false;
    await w.tick();
    assert.deepEqual(w.mails.map((m) => m.subject), ['Faktury přestala fungovat']);
    await w.tick();
    assert.equal(w.mails.length, 1, 'once');
  },
  'watch: working hours are set by the administrator': async (w) => {
    await withApps(w);
    for (const bad of [{ from: '9', to: '8' }, { from: 'x', to: '8' }, { from: '-1', to: '8' }, { from: '1', to: '25' }]) assert.equal((await change(w, '/settings', { action: 'hours', ...bad })).status, 400, JSON.stringify(bad));
    assert.equal((await change(w, '/settings', { action: 'hours', from: '0', to: '24', weekend: 'yes' })).status, 303);
    w.clock = Date.UTC(2027, 0, 2, 23, 0); // a Saturday night
    assert.equal(await w.asks(120), 2);
  },
  'app: whether it works is told only to the watcher of the company, and nothing more': async (w) => {
    await w.seed();
    w.appEnv.WATCH_ID = WATCH; w.appEnv.VERSION = { id: 'v7' };
    const claims = (extra) => ({ ...w.appClaims({ common_name: WATCH, sub: '' }), email: undefined, ...extra }), knock = async (c, path = '/__teamwain/health', init) => { const res = await w.openApp(await SIGNERS.ours.sign(c), path, {}, init); return [res.status, await res.text()]; };
    assert.deepEqual(await knock(claims()), [200, '{"ok":true,"version":"v7"}']);
    w.appEnv.DB = { prepare: () => ({ first: async () => { throw new Error('down'); } }) };
    assert.deepEqual(await knock(claims()), [500, '{"ok":false,"version":"v7"}']);
    delete w.appEnv.DB;
    for (const [c, path, init] of [[claims({ common_name: 'other.access' })], [claims({ common_name: undefined })], [claims({ aud: [APP2] })], [claims({ email: JANA })], [claims(), '/'], [claims(), '/api/me'], [claims(), '/__teamwain/health', { method: 'POST', body: 'x' }], [claims({ exp: w.sec() - 1 })]]) assert.equal((await knock(c, path, init))[0], c.email === JANA ? 200 : 403, JSON.stringify([c.common_name, path]));
    assert.ok(!(await knock(claims({ email: JANA })))[1].includes('v7'), 'a person gets the app, not the answer for the machine');
    delete w.appEnv.WATCH_ID;
    assert.equal((await knock(claims({ common_name: undefined })))[0], 403, 'no watcher set up = nobody');
    assert.equal((await w.openApp(await SIGNERS.theirs.sign(claims()), '/__teamwain/health')).status, 403);
  },
};
