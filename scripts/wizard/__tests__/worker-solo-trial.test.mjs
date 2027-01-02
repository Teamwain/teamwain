// T284 (#1649): SOLO_WATCH = "trial": the watch of apps runs for the projects of a list and for nobody else. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../../worker/src/index.mjs';
import { soloAllows, soloMode, soloOnly } from '../../../worker/src/solo-mode.mjs';
import { SOLO_CALLS, SOLO_CRON, SOLO_KEY, TRIAL_KEY, WATCH_APP_LABEL } from '../../../worker/src/solo-watch.mjs';
import { fakeKv, makeEnv } from './worker-harness.mjs';
import { app, HOUR, NOW, world } from './worker-solo-harness.mjs';

const open = (a) => a.issues.filter((i) => i.state === 'open');
const trial = (apps, only) => world(apps, { on: 'trial', only });
/** Runs for `hours` and fails on the first call that says anything of a project which is not one of `ids`. */
async function only(w, hours, ids) {
  let most = 0;
  for (let k = 0; k < Math.round(hours * 12); k += 1) {
    await w.run((w.now ?? NOW - 300_000) + 300_000);
    most = Math.max(most, w.calls.length);
    for (const c of w.calls) {
      assert.ok(!['/app/installations', '/installation/repositories'].includes(c.path), `a list of projects was read: ${c.path}`);
      for (const a of w.apps.filter((x) => !ids.includes(x.id))) {
        const [owner, name] = a.name.split('/');
        assert.ok(!c.url.toLowerCase().includes(`${owner}/${name}/`) && !c.url.includes(`${owner}.github.io`) && !new RegExp(`/(installations|repositories)/(${a.inst}|${a.id})(/|$)`).test(c.path), `${c.method} ${c.url}`);
      }
    }
  }
  return most;
}

describe('the list', () => {
  test('case and spaces do not matter, nonsense is left out, empty = nobody', () => {
    assert.deepEqual(soloOnly({ SOLO_WATCH_ONLY: ' Alice/Shop ,,shop,alice/shop,https://x.y/z, bob/..,bob/web' }), ['alice/shop', 'bob/web']);
    const env = { SOLO_WATCH: 'trial', SOLO_WATCH_ONLY: 'Alice/Shop' };
    assert.deepEqual(['alice/shop', 'ALICE/SHOP', 'alice/shop2', 'x/alice/shop'].map((n) => soloAllows(env, n)), [true, true, false, false]);
    for (const SOLO_WATCH_ONLY of [undefined, '', ' , ']) assert.equal(soloAllows({ SOLO_WATCH: 'trial', SOLO_WATCH_ONLY }, 'alice/shop'), false);
    assert.equal(soloAllows({ SOLO_WATCH: 'on', SOLO_WATCH_ONLY: 'bob/web' }, 'alice/shop'), true);
    for (const SOLO_WATCH of [undefined, '', 'off', 'TRIAL', 'trial ', 'true']) assert.deepEqual([soloMode({ SOLO_WATCH }), soloAllows({ ...env, SOLO_WATCH }, 'alice/shop')], ['off', false]);
  });
  test('an empty one asks nothing and touches no storage', async () => {
    const w = trial([app(1)], ''), touched = [];
    for (const k of ['get', 'put']) w.kv[k] = async () => { touched.push(k); return null; };
    await w.run(NOW);
    assert.deepEqual([w.calls, touched], [[], []]);
  });
});

describe('the trial', () => {
  test('a project outside the list is never read or written, although it has the label and its app is down', async () => {
    const w = trial([app(1), app(2)], 'Osoba1/Appka');
    await only(w, 1.5, [1]);
    assert.deepEqual(Object.keys(w.state(TRIAL_KEY).apps), ['1']);
    w.apps[0].page = 404; w.apps[1].page = 404;
    await only(w, 4, [1]);
    assert.deepEqual([open(w.apps[0]).length, w.apps[1].issues.length], [1, 0]);
    w.apps[0].page = 200;
    await only(w, 1.1, [1]);
    assert.equal(open(w.apps[0]).length, 0); assert.match(w.apps[0].issues[0].comments[0], /Appka zase běží/);
  });

  test('the times of the live trial: watched at once, a task within 3 hours 10 minutes, closed within an hour', async () => {
    const w = trial([app(1)], 'osoba1/appka');
    await w.run(NOW); assert.equal(w.state(TRIAL_KEY).apps['1'].up, undefined);
    await w.run(NOW + 300_000); assert.equal(w.state(TRIAL_KEY).apps['1'].up, 1);
    const from = w.now; w.apps[0].page = 404;
    while (!open(w.apps[0]).length && w.now - from < 9 * HOUR) await w.run(w.now + 300_000);
    assert.ok(w.now - from <= 3 * HOUR + 600_000 && w.now - from > 2 * HOUR, String((w.now - from) / HOUR));
    const back = w.now; w.apps[0].page = 200;
    while (open(w.apps[0]).length && w.now - back < 9 * HOUR) await w.run(w.now + 300_000);
    assert.ok(w.now - back <= HOUR + 300_000, String((w.now - back) / HOUR));
  });

  test('without the label a project of the list is not watched either; the label taken off ends it within an hour', async () => {
    const w = trial([app(1, { labels: [] }), app(2)], 'osoba1/appka,osoba2/appka');
    await only(w, 1.5, [1, 2]);
    assert.deepEqual(Object.keys(w.state(TRIAL_KEY).apps), ['2']);
    w.apps[1].labels = []; await only(w, 1.1, [1, 2]);
    assert.deepEqual(w.state(TRIAL_KEY).apps, {});
  });

  test('taken off the list during an outage: from the next run it is not touched, not even its task', async () => {
    const w = trial([app(1), app(2)], 'osoba1/appka,osoba2/appka');
    await only(w, 1.5, [1, 2]); w.apps[0].page = 500; await only(w, 4, [1, 2]);
    assert.equal(open(w.apps[0]).length, 1);
    w.env.SOLO_WATCH_ONLY = 'osoba2/appka'; w.apps[0].page = 200;
    await only(w, 3, [2]);
    assert.deepEqual([open(w.apps[0]).length, w.apps[0].issues[0].comments, Object.keys(w.state(TRIAL_KEY).apps)], [1, [], ['2']]);
  });

  test('what `on` knew stays as it was and is not used', async () => {
    const w = world([app(1), app(2)]);
    await w.pass(1.5); const before = w.kv.store.get(SOLO_KEY), first = w.now;
    Object.assign(w.env, { SOLO_WATCH: 'trial', SOLO_WATCH_ONLY: 'osoba2/appka' }); w.apps[0].page = 404;
    await only(w, 4, [2]);
    assert.ok(w.now > first); assert.equal(w.kv.store.get(SOLO_KEY), before); assert.equal(w.apps[0].issues.length, 0);
  });

  test('a renamed project and one without the App are left alone; the others of the list go on', async () => {
    const w = trial([app(1), app(2), app(3)], 'osoba1/appka,osoba2/appka,osoba3/appka');
    await w.pass(1.5); assert.equal(Object.keys(w.state(TRIAL_KEY).apps).length, 3);
    Object.assign(w.apps[0], { was: w.apps[0].name, name: 'osoba1/nova' }); w.apps[1].gone = true;
    await w.pass(4);
    assert.deepEqual(Object.keys(w.state(TRIAL_KEY).apps), ['3']);
    assert.ok(w.apps.every((a) => !a.issues.length));
  });

  test('the new name of a renamed project is not on the list: nothing is asked under it', async () => {
    const w = trial([app(1)], 'osoba1/appka');
    await w.pass(1.5); assert.equal(Object.keys(w.state(TRIAL_KEY).apps).length, 1);
    Object.assign(w.apps[0], { was: w.apps[0].name, name: 'osoba1/nova', wasMint: true });
    let told = 0;
    for (let k = 0; k < 24; k += 1) {
      await w.run(w.now + 300_000);
      assert.ok(!w.calls.some((c) => c.url.includes('nova') || c.body?.repository_ids), JSON.stringify(w.calls.map((c) => c.url)));
      told += w.out.filter((l) => l.includes('has a new name')).length;
    }
    assert.ok(told > 0, 'the check of the name was reached'); assert.deepEqual(w.state(TRIAL_KEY).apps, {});
  });

  test('a project is started only when all its 8 calls fit; the rest of the list waits for the next run', async () => {
    const many = [...Array.from({ length: 100 }, (_, n) => `l${n}`), WATCH_APP_LABEL]; // the label is behind the first page: two more calls
    const apps = Array.from({ length: 7 }, (_, n) => app(n + 1, n ? { labels: many } : {})), w = trial(apps, apps.map((a) => a.name).join());
    await w.run(NOW);
    assert.equal(w.calls.length, 6 + 4 * 8); assert.equal(SOLO_CALLS - w.calls.length, 7, 'one call short of the next project');
    assert.deepEqual([w.out.filter((l) => l.includes('error')), w.state(TRIAL_KEY).cur.j], [[], 5]);
    await w.run(NOW + 300_000);
    assert.deepEqual([w.out.filter((l) => l.includes('error')), Object.keys(w.state(TRIAL_KEY).apps).length, w.state(TRIAL_KEY).cur], [[], 7, null]);
  });

  test('a long list fits in the calls of one run and everybody has their turn', async () => {
    const apps = Array.from({ length: 30 }, (_, n) => app(n + 1)), w = trial(apps, apps.map((a) => a.name).join());
    assert.ok(await only(w, 2, apps.map((a) => a.id)) <= SOLO_CALLS);
    assert.equal(Object.keys(w.state(TRIAL_KEY).apps).length, 30);
  });
});

test('off, or a word nobody knows: neither Cron Trigger asks or reads anything for the watch', async () => {
  for (const SOLO_WATCH of [undefined, 'off', 'Trial', 'yes']) for (const cron of [SOLO_CRON, '*/15 * * * *']) {
    const keys = [], urls = [], work = [], real = globalThis.fetch, log = console.log, base = fakeKv();
    const kv = { ...base, get: async (k) => { keys.push(k); return null; }, put: async (k) => { keys.push(k); } };
    console.log = () => {}; globalThis.fetch = async (u) => { urls.push(String(u)); return new Response('{}', { status: 404 }); };
    try { await worker.scheduled({ cron }, { ...makeEnv({ SOLO_WATCH, SOLO_WATCH_ONLY: 'osoba1/appka' }), SESSIONS: kv }, { waitUntil: (p) => work.push(p) }); await Promise.all(work); } finally { console.log = log; globalThis.fetch = real; }
    if (cron === SOLO_CRON) assert.deepEqual([keys, urls], [[], []], String(SOLO_WATCH));
    assert.ok(![...keys, ...urls].some((x) => /^solo:|osoba1/.test(x)), `${SOLO_WATCH} ${cron}`);
  }
});
