// T135 (#1291): the watch of the apps made by the wizard: when it tells, when it stays silent, and that it never asks another address. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pagesUrl } from '../../../core/ui/status.mjs';
import worker from '../../../worker/src/index.mjs';
import { soloMode } from '../../../worker/src/solo-mode.mjs';
import { appAddress, probe } from '../../../worker/src/solo-probe.mjs';
import { APPS_PER_OWNER, CLOSE_TRIES, CLOSES, isMass as massOf, note, SOLO_CALLS, SOLO_CRON, SOLO_KEY } from '../../../worker/src/solo-watch.mjs';
import { FLEET_CRON } from '../../../worker/src/fleet.mjs';
import { fakeKv, makeEnv } from './worker-harness.mjs';
import { app, BOT, HOUR, NOW, world } from './worker-solo-harness.mjs';

const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');
const open = (a) => a.issues.filter((i) => i.state === 'open');
/** Projects that have been found and have answered. */
async function watched(apps, o) { const w = world(apps, o); await w.pass(1.5); return w; }

describe('the switch', () => {
  test('anything but exactly `on` or `trial` asks nothing, reads nothing and writes nothing; git keeps it off, with its own Cron Trigger', async () => {
    for (const on of [null, '', 'off', 'ON', 'true', 'live']) {
      const w = world([app(1)], { on }), touched = [];
      for (const k of ['get', 'put', 'list', 'delete']) w.kv[k] = async () => { touched.push(k); return null; };
      await w.run(NOW);
      assert.deepEqual([soloMode(w.env), w.calls, w.out, touched], ['off', [], [], []], String(on));
    }
    const toml = read('worker/wrangler.toml');
    assert.match(toml, /^SOLO_WATCH = "off"$/m); assert.match(toml, /^SOLO_WATCH_ONLY = ""$/m);
    assert.ok(toml.includes(`\ncrons = ["*/15 * * * *", "${SOLO_CRON}"]\n`)); assert.notEqual(SOLO_CRON, FLEET_CRON);
  });

  test('only its own Cron Trigger runs it, and the emergency stop stops it', async () => {
    for (const [cron, stop, runs] of [[SOLO_CRON, undefined, true], ['*/15 * * * *', undefined, false], [FLEET_CRON, undefined, false], [SOLO_CRON, 'on', false]]) {
      const keys = [], kv = { ...fakeKv(), get: async (k) => { keys.push(k); return null; } }, work = [], real = globalThis.fetch, log = console.log;
      console.log = () => {}; globalThis.fetch = async () => new Response('{}', { status: 404 });
      try { await worker.scheduled({ cron }, { ...makeEnv({ SOLO_WATCH: 'on', EMERGENCY_STOP: stop }), SESSIONS: kv }, { waitUntil: (p) => work.push(p) }); await Promise.all(work); } finally { console.log = log; globalThis.fetch = real; }
      assert.equal(keys.includes(SOLO_KEY), runs, `${cron} ${stop}`);
    }
  });
});

describe('who is watched', () => {
  test('only a project with the label, an address and a publication that succeeded; once an hour', async () => {
    const w = await watched([app(1), app(2, { labels: ['bug'] }), app(3, { has_pages: false }), app(4, { deployed: false })]);
    assert.deepEqual(Object.keys(w.state().apps), ['1']);
    let looks = 0; for (let k = 0; k < 24 * 12; k += 1) { await w.run(w.now + 300_000); looks += w.looks().length; assert.ok(w.looks().every((c) => c.url === 'https://osoba1.github.io/appka/')); }
    assert.equal(looks, 24);
  });

  test('a project whose address has never answered is no outage (only the overview is published)', async () => {
    const w = await watched([app(1, { page: 404 })]);
    await w.pass(6);
    assert.equal(w.apps[0].issues.length, 0);
    w.apps[0].page = 200; await w.pass(1); w.apps[0].page = 404; await w.pass(4);
    assert.equal(w.apps[0].issues.length, 1);
  });

  test('the label taken off ends the watch within a day, and an open task is closed', async () => {
    const w = await watched([app(1), app(2)]);
    w.apps[0].page = 500; await w.pass(4);
    assert.equal(open(w.apps[0]).length, 1);
    w.apps[0].labels = []; w.apps[1].labels = []; await w.pass(25);
    assert.deepEqual(w.state().apps, {});
    assert.equal(open(w.apps[0]).length, 0); assert.match(w.apps[0].issues[0].comments[0], /už nehlídáme/);
    await w.pass(2); assert.equal(w.looks().length, 0);
  });

  test('one owner cannot fill the list', async () => {
    const w = await watched(Array.from({ length: 20 }, (_, n) => app(n + 1, { name: `jeden/a${n}`, inst: 7 })));
    assert.equal(Object.keys(w.state().apps).length, APPS_PER_OWNER);
  });

  test('hundreds of projects: every run fits in the calls of Cloudflare Free and every app is found and looked at', async () => {
    const w = world(Array.from({ length: 230 }, (_, n) => app(n + 1)));
    const most = await w.pass(4);
    assert.ok(most <= SOLO_CALLS, String(most));
    const apps = Object.values(w.state().apps);
    assert.equal(apps.length, 230); assert.ok(apps.every((a) => a.up && w.now - a.at <= HOUR + 300_000));
  });
});

describe('an outage', () => {
  test('a short one (two failures) tells nobody', async () => {
    const w = await watched([app(1), app(2), app(3), app(4)]);
    w.apps[0].page = 'timeout'; await w.pass(2); w.apps[0].page = 200; await w.pass(3);
    w.apps[0].page = 503; await w.pass(2); w.apps[0].page = 200; await w.pass(3);
    assert.equal(w.apps[0].issues.length, 0);
  });

  test('a long one: ONE task with the time of the first failure, the labels and a prepared idea; closed with the length of the outage', async () => {
    const w = await watched([app(1), app(2), app(3), app(4)]);
    w.apps[0].page = 500; await w.pass(30);
    const [issue] = w.apps[0].issues;
    assert.equal(w.apps[0].issues.length, 1); assert.equal(w.apps.slice(1).flatMap((a) => a.issues).length, 0);
    const since = w.state().apps[1].s, clock = new Intl.DateTimeFormat('cs-CZ', { timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit' }).format(since);
    assert.equal(issue.title, `Appka od ${clock} neodpovídá`); assert.deepEqual(issue.labels, ['teamwain:bug', 'teamwain:app-down']);
    const link = new URL(/\]\((https:\/\/github\.com\/[^)]+)\)/.exec(issue.body)[1]);
    assert.equal(link.pathname, '/osoba1/appka/issues/new'); assert.equal(link.searchParams.get('template'), 'new-idea.yml'); assert.match(link.searchParams.get('idea'), /osoba1\.github\.io\/appka/);
    w.apps[0].page = 200; await w.pass(1.1);
    assert.equal(issue.state, 'closed'); assert.match(issue.comments[0], /^Appka zase běží\. .* asi (30|31) h\.$/);
    await w.pass(5); assert.deepEqual([w.apps[0].issues.length, issue.comments.length], [1, 1]);
    w.apps[0].page = 500; await w.pass(4); assert.equal(open(w.apps[0]).length, 1, 'the next outage is a new task');
  });

  test('a task closed by a person while the app is still down does not come back', async () => {
    const w = await watched([app(1)]);
    w.apps[0].page = 500; await w.pass(4); w.apps[0].issues[0].state = 'closed'; await w.pass(10);
    assert.equal(w.apps[0].issues.length, 1);
  });

  test('the number of the task was not written down: the open one is taken over, one of a stranger is not', async () => {
    const w = await watched([app(1)]);
    w.apps[0].page = 500;
    const put = w.kv.put; w.kv.put = async (k, v) => { if (/"k":[1-9]/.test(v)) { w.kv.put = put; throw new Error('KV'); } await put(k, v); };
    await w.pass(8);
    assert.equal(w.apps[0].issues.length, 1); assert.equal(w.state().apps[1].k, 1);
    const other = await watched([app(1)]);
    other.apps[0].issues.push({ ...w.apps[0].issues[0], user: { type: 'User' }, comments: [] }); other.apps[0].page = 500; await other.pass(4);
    assert.equal(other.state().apps[1].k, 2);
  });

  test('GitHub refuses the closing: it is tried again after an hour, and commented once', async () => {
    const w = await watched([app(1)]);
    w.apps[0].page = 500; await w.pass(4); w.apps[0].page = 200;
    w.refuse = (method) => (method === 'PATCH' ? 502 : 0); await w.pass(1.1);
    assert.equal(open(w.apps[0]).length, 1);
    w.refuse = null; await w.pass(0.5);
    assert.equal(open(w.apps[0]).length, 1, 'not every five minutes');
    await w.pass(0.7);
    assert.equal(open(w.apps[0]).length, 0); assert.equal(w.apps[0].issues[0].comments.length, 1);
  });

  test('failures that are not in a row (the watch was off for a day) do not add up', () => {
    const a = { up: 1, f: 2, s: NOW - 30 * HOUR, at: NOW - 24 * HOUR };
    note(a, 'down', NOW); assert.deepEqual([a.f, a.s], [1, NOW]);
  });
});

describe('many at once', () => {
  test('more than a third does not answer: nobody is told; whoever stays down after the others are back is', async () => {
    const w = await watched(Array.from({ length: 9 }, (_, n) => app(n + 1)));
    for (const a of w.apps.slice(0, 4)) a.page = 'timeout';
    await w.pass(8);
    assert.equal(w.apps.flatMap((a) => a.issues).length, 0); assert.ok(w.calls.every((c) => c.method === 'GET'));
    for (const a of w.apps.slice(1, 4)) a.page = 200;
    await w.pass(2);
    assert.deepEqual(w.apps.map((a) => a.issues.length), [1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
  test('exactly a third is told; one owner alone is never "many", however many apps; reported ones do not count', () => {
    const own = (list) => list.map((a, n) => ({ r: `o${n}/a`, ...a })), isMass = (list, now) => massOf(own(list), now);
    const ok = { up: 1, f: 0 }, bad = { up: 1, f: 1 }, told = { up: 1, f: 9, k: 5 }, one = { ...bad, r: 'Jeden/a' };
    assert.equal(isMass([one, one, { ...one, r: 'jeden/b' }]), false); assert.equal(isMass([one, one, one, one, ok, ok, ok]), false); assert.equal(isMass([one, bad, { ...ok, r: 'jeden/c' }, ok, ok]), true);
    assert.equal(isMass([bad, bad, ok, ok, ok, ok]), false); assert.equal(isMass([bad, bad, ok, ok, ok]), true);
    assert.equal(isMass([bad]), false); assert.equal(isMass([bad, ok]), false); assert.equal(isMass([bad, bad]), true);
    const dead = { up: 1, f: 40, s: NOW - 25 * HOUR }, today = { up: 1, f: 20, s: NOW - 23 * HOUR };
    assert.equal(isMass([dead, dead, ok, ok, bad], NOW), false); assert.equal(isMass([today, today, ok, ok, ok], NOW), true);
    assert.equal(isMass([told, told, told, ok, bad]), false); assert.equal(isMass([bad, bad, { f: 0 }, { f: 0 }, { f: 0 }, { f: 0 }]), true);
  });
});

describe('only our own tasks, and never at the cost of others (review of #1316)', () => {
  const human = (over = {}) => ({ number: 1, state: 'open', title: 'Moje', body: 'text', labels: ['teamwain:app-down'], user: { type: 'User', login: 'osoba1' }, comments: [], ...over });
  test('a project deleted and made again under the same name: its tasks are not touched and it gets none', async () => {
    const w = await watched([app(1), app(2), app(3), app(4)]);
    w.apps[0].page = 500; await w.pass(4); assert.equal(open(w.apps[0]).length, 1);
    w.apps[0] = app(9, { name: 'osoba1/appka', inst: 101, issues: [human()] }); await w.pass(30);
    assert.deepEqual([w.apps[0].issues.length, w.apps[0].issues[0].state, w.apps[0].issues[0].comments], [1, 'open', []]);
    assert.deepEqual(Object.keys(w.state().apps), ['2', '3', '4', '9']);
    const fresh = await watched([app(1), app(2), app(3), app(4)]);
    fresh.apps[0] = app(9, { name: 'osoba1/appka', inst: 101, page: 404, deployed: false }); await fresh.pass(5);
    assert.equal(fresh.apps[0].issues.length, 0); assert.ok(!('1' in fresh.state().apps));
  });

  test('a task of a person, of another App, or without our mark is never closed or commented, whatever number is stored', async () => {
    const mark = '<!-- teamwain:app-down v1 -->';
    for (const issue of [human(), human({ body: mark }), human({ body: mark, user: { type: 'Bot', login: 'jina[bot]' } }), human({ user: BOT })]) {
      const w = await watched([app(1, { issues: [issue] })]), s = w.state();
      Object.assign(s.apps[1], { k: 1, s: NOW }); w.kv.store.set(SOLO_KEY, JSON.stringify(s)); await w.pass(2);
      assert.deepEqual([issue.state, issue.comments, w.state().apps[1].k], ['open', [], 0]);
    }
  });

  test('tasks that cannot be closed do not stop the search for new projects, and are given up', async () => {
    const mine = Array.from({ length: APPS_PER_OWNER }, (_, n) => app(n + 1, { name: `jeden/a${n}`, inst: 7 })), rest = Array.from({ length: 30 }, (_, n) => app(100 + n)), w = await watched([...mine, ...rest]);
    for (const a of mine) a.page = 500;
    await w.pass(9); assert.equal(mine.flatMap(open).length, APPS_PER_OWNER);
    for (const a of mine) a.page = 200;
    let tries = 0; w.refuse = (method) => { if (method !== 'PATCH') return 0; tries += 1; return 403; };
    w.apps.push(app(500)); const most = await w.pass(26);
    assert.ok('500' in w.state().apps); assert.ok(most <= SOLO_CALLS, String(most));
    assert.ok(tries >= APPS_PER_OWNER && tries <= 2 * CLOSE_TRIES * APPS_PER_OWNER, String(tries));
  });

  test('waiting closings leave the calls of a daily round to the search', async () => {
    const mine = Array.from({ length: 60 }, (_, n) => app(n + 1)), w = await watched(mine), s = w.state();
    for (const [n, a] of mine.entries()) { a.issues.push(human({ user: BOT, body: '<!-- teamwain:app-down v1 -->' })); Object.assign(s.apps[n + 1], { k: 1, s: NOW, b: NOW, at: w.now }); }
    w.kv.store.set(SOLO_KEY, JSON.stringify(s)); await w.run(w.now + 300_000);
    assert.equal(w.calls.filter((c) => c.method === 'PATCH').length, CLOSES);
    for (const a of Object.values(s.apps)) a.at = 0;
    s.roundAt = 0; s.cur = null; w.kv.store.set(SOLO_KEY, JSON.stringify(s)); await w.run(w.now + 300_000);
    assert.ok(w.calls.some((c) => c.path === '/installation/repositories')); assert.ok(w.state().cur.i > 0);
  });

  test('so do new tasks', async () => {
    const mine = Array.from({ length: 30 }, (_, n) => app(n + 1)), w = await watched(mine), s = w.state();
    for (const [n, a] of mine.slice(0, 10).entries()) { a.page = 500; Object.assign(s.apps[n + 1], { f: 2, s: w.now - 2 * HOUR, at: w.now - 2 * HOUR }); }
    s.roundAt = 0; s.cur = null; w.kv.store.set(SOLO_KEY, JSON.stringify(s)); await w.run(w.now + 300_000);
    assert.ok(mine.flatMap(open).length > 0); assert.ok(w.calls.some((c) => c.path === '/installation/repositories')); assert.ok(w.state().cur.i > 0);
  });

  test('a task whose number was lost is closed after the daily round, also when the watch was switched off meanwhile', async () => {
    for (const off of [false, true]) {
      const w = await watched([app(1), app(2)]), put = w.kv.put;
      w.apps[0].page = 500; w.kv.put = async (k, v) => { if (/"k":[1-9]/.test(v)) { w.kv.put = put; w.apps[0].page = 200; throw new Error('KV'); } await put(k, v); };
      await w.pass(5); assert.deepEqual([open(w.apps[0]).length, w.state().apps[1].k ?? 0], [1, 0]);
      if (off) w.apps[0].labels = [];
      await w.pass(26);
      assert.equal(open(w.apps[0]).length, 0); assert.match(w.apps[0].issues[0].comments[0], off ? /už nehlídáme/ : /^Appka zase běží/); assert.equal(w.apps[0].issues[0].comments.length, 1);
    }
  });

  test('everything known is lost during an outage: the open task is found again and closed with a readable time', async () => {
    const w = await watched([app(1), app(2)]);
    w.apps[0].page = 500; await w.pass(4); w.kv.store.delete(SOLO_KEY); await w.pass(2); w.apps[0].page = 200; await w.pass(3);
    assert.equal(open(w.apps[0]).length, 0); assert.match(w.apps[0].issues[0].comments[0], /^Appka zase běží\. .* asi \d+ h\.$/);
  });

  test('two dead apps of five are told after a day, so they silence nobody for ever', async () => {
    const w = await watched([1, 2, 3, 4, 5].map((n) => app(n)));
    w.apps[0].page = 404; w.apps[1].page = 404; await w.pass(20);
    assert.equal(w.apps.flatMap((a) => a.issues).length, 0);
    await w.pass(8); assert.deepEqual(w.apps.map((a) => a.issues.length), [1, 1, 0, 0, 0]);
  });
});

describe('a project that is gone', () => {
  test('deleted, or the App uninstalled: no task, forgotten, no more looks', async () => {
    const w = await watched([app(1), app(2, { inst: 200, name: 'dvojka/a' }), app(3, { inst: 200, name: 'dvojka/b' }), app(4), app(5), app(6), app(7)]);
    for (const n of [0, 1]) Object.assign(w.apps[n], { gone: true, page: 404 }); // 1 = the only project of the installation, 2 = one of two
    await w.pass(4);
    assert.deepEqual(Object.keys(w.state().apps), ['3', '4', '5', '6', '7']); assert.equal(w.apps.flatMap((a) => a.issues).length, 0);
    await w.pass(1); assert.ok(!w.looks().some((c) => /osoba1\.|dvojka\.github\.io\/a\//.test(c.url)));
  });
  test('uninstalled while the app answers: forgotten after two daily rounds', async () => {
    const w = await watched([app(1), app(2)]);
    w.apps[0].gone = true; await w.pass(73);
    assert.deepEqual(Object.keys(w.state().apps), ['2']);
  });
});

describe('the address', () => {
  test('made only from the name of the project, the same as in core', () => {
    for (const r of ['Filip/Appka', 'a-b/x.y_z', 'jana/Jana.github.io']) assert.equal(appAddress(r), pagesUrl(r));
    for (const r of [null, '', 'a', 'a/b/c', 'a/..', 'a/.', '../x', '169.254.169.254/x', 'localhost:80/x', 'a@10.0.0.1/x', 'evil.com#/x', 'a/b?c', 'a/b\n', 'a b/c', 'http://10.0.0.1/', '[::1]/x']) assert.equal(appAddress(r), null, String(r));
  });

  test('a planted address in the storage is never asked', async () => {
    const w = await watched([app(1)]), s = w.state();
    for (const [n, r] of ['169.254.169.254/latest', '10.0.0.1/x', 'localhost/../x', 'evil.com/x', 'a@evil.com/x', 'a/..'].entries()) s.apps[900 + n] = { r, i: 1, n: 1, up: 1, f: 2, at: 0, url: 'http://10.0.0.1/' };
    s.apps[1].url = 'http://10.0.0.1/'; s.apps[1].at = 0;
    w.kv.store.set(SOLO_KEY, JSON.stringify(s)); await w.run(w.now + 300_000);
    assert.deepEqual(w.looks().map((c) => c.url), ['https://osoba1.github.io/appka/']); assert.deepEqual(Object.keys(w.state().apps), ['1']);
  });

  test('a redirect is not followed and is no outage; an open task ends, because we cannot tell any more', async () => {
    const w = await watched([app(1)]);
    w.apps[0].page = () => new Response(null, { status: 302, headers: { Location: 'http://169.254.169.254/' } }); await w.pass(5);
    assert.equal(w.apps[0].issues.length, 0);
    const down = await watched([app(1)]);
    down.apps[0].page = 500; await down.pass(4); down.apps[0].page = () => new Response(null, { status: 301, headers: { Location: 'https://firma.example/' } }); await down.pass(1.2);
    assert.equal(open(down.apps[0]).length, 0); assert.ok(down.calls.every((c) => /github\.(io|com)$/.test(c.host)));
  });

  test('GET, no redirect, no cookie or token, a limit of time; a huge answer is thrown away unread', async () => {
    let init, sent = 0, cancelled = false;
    const huge = new ReadableStream({ pull(c) { sent += 1; c.enqueue(new Uint8Array(1024)); }, cancel() { cancelled = true; } }, { highWaterMark: 0 });
    assert.equal(await probe(async (_, i) => { init = i; return new Response(huge); }, 'https://a.github.io/b/'), 'up');
    assert.deepEqual([sent, cancelled, init.method, init.redirect, Object.keys(init.headers).sort()], [0, true, 'GET', 'manual', ['Accept', 'User-Agent']]);
    const slow = (_, { signal }) => new Promise((_ok, no) => { const keep = setTimeout(() => {}, 5000); signal.addEventListener('abort', () => { clearTimeout(keep); no(signal.reason); }); });
    assert.equal(await probe(slow, 'https://a.github.io/b/', 20), 'down');
    for (const [status, says] of [[204, 'up'], [404, 'down'], [500, 'down'], [429, 'limited'], [301, 'away']]) assert.equal(await probe(async () => new Response(null, { status }), 'x'), says);
  });
});

describe('storage and log', () => {
  test('unreadable storage is not overwritten; a damaged one starts again; the log has no name of a project', async () => {
    const w = await watched([app(1)]), before = w.kv.store.get(SOLO_KEY), get = w.kv.get;
    w.kv.get = async () => { throw new Error('KV'); }; await w.run(w.now + 2 * HOUR);
    assert.deepEqual([w.kv.store.get(SOLO_KEY), w.calls.length], [before, 0]);
    w.kv.get = get; w.kv.store.set(SOLO_KEY, '{"apps":'); await w.run(w.now + 300_000);
    assert.deepEqual(Object.keys(w.state().apps), ['1']);
    await w.pass(1); w.apps[0].page = 500; const lines = [];
    for (let k = 0; k < 48; k += 1) { await w.run(w.now + 300_000); lines.push(...w.out); }
    assert.ok(lines.length > 0); assert.doesNotMatch(lines.join(), /osoba|appka/);
  });
  test('every token asks only for what the App has', async () => {
    const w = world([app(1)]), asked = [], rights = JSON.parse(read('worker/github-app.json')).default_permissions, rank = { read: 1, write: 2 };
    for (let k = 0; k < 72; k += 1) { if (k === 20) w.apps[0].page = 500; if (k === 60) w.apps[0].page = 200; await w.run(NOW + k * 300_000); asked.push(...w.calls.filter((c) => c.path.endsWith('/access_tokens')).map((c) => c.body.permissions)); }
    assert.ok(asked.some((p) => p.issues === 'write'));
    for (const p of asked) for (const [k, v] of Object.entries(p)) assert.ok(rank[rights[k]] >= rank[v], k);
  });
});
