// T88b (#821): whatever an enabled step asks of GitHub stays inside worker/github-app.json, and `live` under that App fails with a message. No network: fake GitHub.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeKv, harness, LOGIN, makeEnv, signIn } from './worker-harness.mjs';
import { runTickCron, OPT_IN_LABEL, WORK_LABELS } from '../../../worker/src/tick-cron.mjs';
import { SCHED_OPT_IN_LABEL } from '../../../worker/src/sched-jobs.mjs';
import { WATCH_LABEL } from '../../../worker/src/runner-watch.mjs';

const read = (p) => readFileSync(new URL(`../../../worker/${p}`, import.meta.url), 'utf8');
const APP = JSON.parse(read('github-app.json')).default_permissions;
const RANK = { read: 1, write: 2 };
const inside = (asked) => Object.entries(asked).every(([k, v]) => RANK[APP[k]] >= RANK[v]);
/** The [vars] of the committed wrangler.toml: what is enabled when nobody changes anything. */
const COMMITTED = Object.fromEntries([...read('wrangler.toml').matchAll(/^([A-Z_]+) = "([^"]*)"/gm)].map((m) => [m[1], m[2]]));
const json = (status, data) => new Response(data === undefined ? null : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** One opted-in project with work, all opt-in labels and a stuck self-hosted job. Like GitHub, a token beyond the App's rights is refused with 422. */
function fakeApp() {
  const asked = [];
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url); const method = init.method ?? 'GET';
    calls.push({ path: u.pathname, method });
    if (u.pathname === '/app/installations') return json(200, [{ id: 100 }]);
    if (/access_tokens$/.test(u.pathname)) {
      const { permissions } = JSON.parse(init.body);
      asked.push(permissions);
      return inside(permissions) ? json(201, { token: `ghs_${'T'.repeat(36)}` }) : json(422, {});
    }
    if (u.pathname === '/installation/repositories') return json(200, { repositories: [{ name: 'a', full_name: 'o/a', default_branch: 'main' }] });
    const rest = u.pathname.replace('/repos/o/a/', '');
    if (rest === 'labels') return json(200, [OPT_IN_LABEL, WATCH_LABEL, SCHED_OPT_IN_LABEL].map((name) => ({ name })));
    if (rest === 'issues' && method === 'POST') return json(201, { number: 9 });
    if (rest === 'issues') return json(200, u.searchParams.get('labels') === WORK_LABELS[0] ? [{ number: 1 }] : []);
    if (rest === 'actions/runs') return json(200, { workflow_runs: u.searchParams.get('status') === 'queued' ? [{ id: 1, created_at: '2026-01-01T00:00:00Z' }] : [] });
    if (rest === 'actions/runs/1/jobs') return json(200, { jobs: [{ status: 'queued', labels: ['self-hosted'], created_at: '2026-01-01T00:00:00Z' }] });
    if (/^actions\/workflows\/[^/]+$/.test(rest)) return json(200, {});
    return json(404, {});
  };
  return { fetch, asked, calls };
}

async function cron(vars) {
  const api = fakeApp();
  const log = [];
  await runTickCron({ fetch: api.fetch, kv: fakeKv(), env: makeEnv(vars), now: Date.UTC(2026, 11, 22), sink: { log: (...a) => log.push(a.join(' ')) } });
  return { ...api, log, dispatched: api.calls.filter((c) => c.path.endsWith('/dispatches')) };
}

describe('App rights (T88b)', () => {
  test('the committed wrangler.toml turns on nothing that needs more than the App has', () => {
    assert.equal(COMMITTED.TICK_CRON_MODE, 'shadow');
    assert.equal(COMMITTED.SCHED_CRON_MODE, 'shadow');
    assert.equal(COMMITTED.RUNNER_REG, undefined);
    assert.equal(COMMITTED.COPILOT_RELAY, undefined);
    assert.equal(COMMITTED.HANDOVER, 'off'); // T73h (#843)
    assert.equal(COMMITTED.INVITES, 'off'); // T92n (#1042): needs a database of its own
    assert.equal(COMMITTED.DESK, 'off'); // T86b4 (#977): needs pull_requests: read and checks: read
  });

  test('Cron with the committed modes: every token asked for is inside the manifest', async () => {
    const r = await cron({ TICK_CRON_MODE: COMMITTED.TICK_CRON_MODE, SCHED_CRON_MODE: COMMITTED.SCHED_CRON_MODE });
    assert.ok(r.asked.length >= 2);
    for (const p of r.asked) assert.ok(inside(p), JSON.stringify(p));
    assert.equal(r.dispatched.length, 0);
  });

  test('wizard path (lookup, create, progress): every step is inside the manifest and nothing is written with Actions or Secrets', async () => {
    const h = harness({ gh: { secretExists: true, configExists: true } });
    const { token } = await signIn(h);
    assert.equal((await h.req('GET', '/api/projects/proj/lookup', { token })).status, 200);
    assert.equal((await h.req('POST', '/api/projects', { token, body: { repo: `${LOGIN}/proj`, answers: {} } })).status, 201);
    assert.equal((await h.req('GET', '/api/projects/proj/progress', { token })).status, 200);
    const mints = h.github.calls.filter((c) => c.url.endsWith('/access_tokens'));
    assert.ok(mints.length >= 2);
    for (const c of mints) assert.ok(inside(JSON.parse(c.body).permissions), c.body);
    assert.deepEqual(h.github.calls.filter((c) => c.method !== 'GET' && /\/actions\//.test(c.url)), []);
  });

  for (const [name, vars] of [
    ['tick live', { TICK_CRON_MODE: 'live' }],
    ['sched live', { SCHED_CRON_MODE: 'live' }],
    ['both live', { TICK_CRON_MODE: 'live', SCHED_CRON_MODE: 'live' }],
  ]) {
    test(`${name} with this App: no start, and the log says why`, async () => {
      const r = await cron(vars);
      assert.equal(r.dispatched.length, 0);
      assert.ok(r.log.some((l) => /o\/a: .*missing actions:write .*second App/.test(l)), r.log.join('\n'));
      // the alert of the runner watch needs only `issues: write`: it must keep working in the live tick
      if (vars.TICK_CRON_MODE) assert.ok(r.calls.some((c) => c.method === 'POST' && c.path === '/repos/o/a/issues'), 'the alert issue was opened');
    });
  }
});
