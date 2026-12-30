// T135 (#1291), second review of #1316: what would bother people once the watch is on. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { APPS_MAX, HOUR_MS, PROBES, SOLO_CALLS, SOLO_KEY } from '../../../worker/src/solo-watch.mjs';
import { app, HOUR, NOW, world } from './worker-solo-harness.mjs';

const open = (a) => a.issues.filter((i) => i.state === 'open');
const some = (n) => Array.from({ length: n }, (_, k) => app(k + 1));
async function watched(apps) { const w = world(apps); await w.pass(1.5); return w; }

describe('a task that is closed already', () => {
  test('the storage cannot be written for three hours: closed once, commented once', async () => {
    const w = await watched(some(4)), put = w.kv.put;
    w.apps[0].page = 500; await w.pass(4); assert.equal(open(w.apps[0]).length, 1);
    w.apps[0].page = 200; let failed = 0; w.kv.put = async () => { failed += 1; throw new Error('KV'); };
    let patches = 0; for (let k = 0; k < 36; k += 1) { await w.run(w.now + 300_000); patches += w.calls.filter((c) => c.method === 'PATCH').length; }
    const [task] = w.apps[0].issues;
    assert.equal(failed, 36); assert.deepEqual([task.state, task.comments.length, patches], ['closed', 1, 1]);
    w.kv.put = put; await w.pass(1.1);
    assert.deepEqual([w.state().apps[1].k, task.comments.length, w.apps[0].issues.length], [0, 1, 1]);
  });

  test('closed by a person: when the app is back, their reason stays and nothing is written', async () => {
    const w = await watched(some(4));
    w.apps[0].page = 500; await w.pass(4);
    const [task] = w.apps[0].issues; Object.assign(task, { state: 'closed', state_reason: 'not_planned' });
    w.apps[0].page = 200; await w.pass(2);
    assert.deepEqual([task.state_reason, task.comments, w.state().apps[1].k], ['not_planned', [], 0]);
  });
});

describe('a renamed project', () => {
  test('gets no task for its old address and is watched at the new one once that has answered', async () => {
    const w = await watched(some(4));
    Object.assign(w.apps[0], { was: 'osoba1/appka', name: 'osoba1/nova', page: 404 }); // the pages of the old name are gone, the new one is not published yet
    const most = await w.pass(8);
    assert.equal(w.apps[0].issues.length, 0); assert.ok(most <= SOLO_CALLS);
    const a = w.state().apps[1]; assert.deepEqual([a.r, a.up, a.f], ['osoba1/nova', 0, 0]);
    w.apps[0].page = 200; await w.pass(1.1); assert.equal(w.state().apps[1].up, 1);
    w.apps[0].page = 500; await w.pass(4);
    assert.equal(open(w.apps[0]).length, 1); assert.match(w.apps[0].issues[0].body, /osoba1\.github\.io\/nova\//);
  });

  test('its name of today cannot be read: no task, tried again after the next look', async () => {
    const w = await watched(some(4));
    w.refuse = (_, path) => (path.startsWith('/repositories/') ? 502 : 0); w.apps[0].page = 500; await w.pass(4);
    assert.equal(w.apps[0].issues.length, 0); assert.equal(w.state().apps[1].r, 'osoba1/appka');
    w.refuse = null; await w.pass(1.1); assert.equal(open(w.apps[0]).length, 1);
  });

  test('a run with many new tasks stays within the calls it may make', async () => {
    const w = await watched(some(40)), s = w.state(), many = Array.from({ length: 100 }, (_, n) => `x${n}`); // the label is not on the first page: one more call
    for (const a of Object.values(s.apps)) a.at = w.now;
    for (const a of w.apps.slice(0, 10)) { a.page = 500; a.labels = [...many, ...a.labels]; Object.assign(s.apps[a.id], { f: 2, s: w.now - 2 * HOUR, at: w.now - 2 * HOUR }); }
    w.kv.store.set(SOLO_KEY, JSON.stringify(s)); await w.run(w.now + 300_000);
    assert.ok(w.calls.length <= SOLO_CALLS); assert.ok(!w.out.some((l) => l.includes('subrequest-budget')), w.out.join()); assert.equal(w.apps.flatMap(open).length, 5, '10 looks and 5 tasks of 6 calls; the 5 calls left are too few for another');
  });
});

test('one owner who deletes 4 of 10 watched projects does not silence the outage of another', async () => {
  const mine = [1, 2, 3, 4].map((n) => app(n, { name: `jeden/a${n}`, inst: 7 })), w = await watched([...mine, ...[5, 6, 7, 8, 9, 10].map((n) => app(n))]);
  for (const a of mine) Object.assign(a, { gone: true, page: 404 });
  w.apps[4].page = 500; await w.pass(4);
  assert.equal(open(w.apps[4]).length, 1);
});

test('without the name of our App (missing, or the placeholder) nothing is asked and nothing is written', async () => {
  for (const [key, value] of [['GH_APP_SLUG', undefined], ['GH_APP_SLUG', ''], ['GH_APP_SLUG', 'SET_GH_APP_SLUG'], ['GH_APP_ID', 'SET_GH_APP_ID'], ['GH_APP_PRIVATE_KEY', undefined]]) {
    const w = world([app(1)]); w.env = { ...w.env, [key]: value }; await w.run(NOW);
    assert.deepEqual([w.calls.length, w.kv.store.has(SOLO_KEY), w.out], [0, false, ['solo-watch the app is not set up']], `${key} ${value}`);
  }
});

test('a full list: every app has its turn before its failures are forgotten (6 hours), also during a daily round', () => {
  assert.ok(APPS_MAX / (PROBES.finding * 12) * HOUR_MS < 6 * HOUR);
});

describe('who is not watched', () => {
  test('an archived, disabled or copied (fork) project is not taken in, and one that becomes such is dropped', async () => {
    for (const flag of ['archived', 'disabled', 'fork']) {
      const w = await watched([app(1, { [flag]: true }), app(2)]);
      assert.deepEqual(Object.keys(w.state().apps), ['2'], flag);
      w.apps[1][flag] = true; await w.pass(25);
      assert.deepEqual(w.state().apps, {}, flag);
    }
  });

  test('the label taken off during an outage, before the daily round: no task', async () => {
    const w = await watched(some(4));
    w.apps[0].page = 500; await w.pass(1.1); w.apps[0].labels = []; await w.pass(4);
    assert.equal(w.apps[0].issues.length, 0); assert.ok(!('1' in w.state().apps));
  });
});
