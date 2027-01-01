// T98g (#1090): what the wizard tells the administration (worker/src/owner-view.mjs): only through the named entrypoint, never by an address, and the number of installations once a day.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { OwnerView } from '../../../worker/src/index.mjs';
import { INSTALLS_CALLS, INSTALLS_KEY, countInstalls } from '../../../worker/src/owner-view.mjs';
import { STEPS_CALLS } from '../../../worker/src/steps-cron.mjs';
import { SUBREQUEST_BUDGET } from '../../../worker/src/tick-cron.mjs';
import { ORIGIN, fakeKv, makeEnv } from '../../wizard/__tests__/worker-harness.mjs';

const NOW = Date.UTC(2035, 0, 17, 9);
const DAY = 86_400_000;
const OFF = { invites: false, handover: false, desk: false, copilot: false, runners: false, tick: false, jobs: false };
const ask = async (env) => (await OwnerView.fetch(new Request('https://wizard.internal/'), env)).json();

test('switches as words, never a value or a name of a setting', async () => {
  const env = { ...makeEnv({ BUILD_VERSION: '0.5.0' }), SESSIONS: fakeKv() };
  assert.deepEqual(await ask(env), { stopped: false, configured: true, version: '0.5.0', address: 'https://api.example.test', installs: null, switches: OFF });
  const on = { ...env, INVITES: 'on', HANDOVER: 'on', DESK: 'on', COPILOT_RELAY: 'on', RUNNER_REG: 'on', TICK_CRON_MODE: 'live', SCHED_CRON_MODE: 'live' };
  assert.deepEqual((await ask(on)).switches, Object.fromEntries(Object.keys(OFF).map((key) => [key, true])));
  assert.deepEqual((await ask({ ...env, HANDOVER: 'On', DESK: 'true', TICK_CRON_MODE: 'Live' })).switches, OFF, 'the rules of the routes: only exactly `on`');
  for (const [set, address] of [['https://api.example.test/', 'https://api.example.test'], ['http://api.example.test', null], ['SET_WORKER_ORIGIN', null], ['pasted-secret', null], [undefined, null]]) assert.equal((await ask({ ...env, WORKER_ORIGIN: set })).address, address, String(set));
  const broken = await (await OwnerView.fetch(null, { ...on, EMERGENCY_STOP: 'on', GH_APP_CLIENT_SECRET: '', BUILD_VERSION: 'pasted-secret' })).text();
  assert.deepEqual([JSON.parse(broken).stopped, JSON.parse(broken).configured, JSON.parse(broken).version], [true, false, null]);
  assert.equal(JSON.parse(broken).address, makeEnv().WORKER_ORIGIN, 'the public address, known to every visitor');
  for (const value of Object.values({ ...makeEnv(), WORKER_ORIGIN: undefined }).filter(Boolean).concat('pasted-secret', 'GH_APP')) assert.ok(!broken.includes(value));
});

test('no public address answers with it', async () => {
  const env = { ...makeEnv({ DESK: 'on' }), SESSIONS: fakeKv(), RATE_LIMIT: { limit: async () => ({ success: true }) } };
  for (const path of ['/', '/OwnerView', '/api/owner', '/api/owner-view', '/api/OwnerView', '/api/switches', '/?entrypoint=OwnerView']) for (const host of ['https://api.example.test', 'https://wizard.internal']) {
    const res = await worker.fetch(new Request(`${host}${path}`, { headers: { Origin: ORIGIN } }), env);
    assert.deepEqual([res.status, await res.json()], [404, { error: 'not-found' }], host + path);
  }
  const version = await (await worker.fetch(new Request('https://api.example.test/api/version'), env)).json();
  assert.deepEqual(Object.keys(version), ['version', 'commit', 'public'], 'the public answer says nothing more');
});

function cron(answer = () => Response.json({ id: 1, name: 'Secret name', installations_count: 41 })) {
  const w = { kv: fakeKv(), calls: [], lines: [], env: makeEnv() };
  w.run = (now = NOW) => countInstalls({ fetch: async (url, init) => { w.calls.push([init.method, url]); return answer(); }, kv: w.kv, env: w.env, now, sink: { log: (l) => w.lines.push(l) } });
  w.stored = async () => JSON.parse(await w.kv.get(INSTALLS_KEY));
  return w;
}

test('once a day one call, and only the number is stored', async () => {
  const w = cron();
  for (const at of [NOW, NOW + 900_000, NOW + 14 * 3600_000]) await w.run(at);
  assert.deepEqual(w.calls, [['GET', 'https://api.github.com/app']]);
  assert.deepEqual(await w.stored(), { day: '2035-01-17', count: 41 });
  assert.deepEqual((await ask({ ...w.env, SESSIONS: w.kv })).installs, { day: '2035-01-17', count: 41 });
  await w.run(NOW + DAY);
  assert.equal(w.calls.length, 2);
  assert.ok(SUBREQUEST_BUDGET + STEPS_CALLS + INSTALLS_CALLS <= 50, 'Cloudflare allows 50 for all three');
});

test('no answer or no number: nothing is stored, the next run tries again', async () => {
  for (const answer of [() => new Response('secret', { status: 500 }), () => Response.json({}), () => Response.json({ installations_count: '41' }), () => Response.json({ installations_count: -1 }), () => { throw new Error('secret'); }]) {
    const w = cron(answer);
    await w.run();
    await w.run(NOW + 900_000);
    assert.deepEqual([w.calls.length, await w.stored(), w.lines.length], [2, null, 2]);
    assert.doesNotMatch(w.lines.join(''), /secret/i);
  }
  const unset = cron();
  unset.env.GH_APP_ID = 'SET_GH_APP_ID';
  await unset.run();
  assert.equal(unset.calls.length, 0);
});
