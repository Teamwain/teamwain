// T69d (#663): runner watch of the Cron Trigger - boundary, hosted jobs, decision, shadow/live, budget, errors. No network: fake GitHub + fake KV.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeKv, makeEnv } from './worker-harness.mjs';
import { stuckSelfHosted, watchDecision, alertIssue, stateKey, STUCK_MIN, WATCH_LABEL, ALERT_LABEL, CALLS_PER_WATCH, CLOSE_AFTER, COOLDOWN_H } from '../../../worker/src/runner-watch.mjs';
import { runTickCron, SUBREQUEST_BUDGET } from '../../../worker/src/tick-cron.mjs';

const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);
const MIN = 60 * 1000;
const TOKEN = `ghs_${'T'.repeat(36)}`;
const json = (status, data) => new Response(data === undefined ? null : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const job = (ageMin, labels = ['self-hosted', 'linux'], status = 'queued') => ({ status, labels, created_at: new Date(NOW - ageMin * MIN).toISOString() });
const ID = (n) => 1000 + Number(String(n).replace(/\D/g, '') || 0);

/**
 * repos: { 'o/n': { watch, runs: [{ status: 'queued'|'in_progress', ageMin, jobs: [job] }], alerts: [{number}], runsStatus, badJson, labelsDropped } }
 * The fake honours the `created=<=...` filter of the runs query, like GitHub.
 */
function fakeApi({ installs, repos = {} }) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url); const method = init.method ?? 'GET';
    calls.push({ path: u.pathname + u.search, method, body: init.body ?? null });
    if (u.pathname === '/app/installations') return json(200, installs.map((_, k) => ({ id: 100 + k })));
    if (/^\/app\/installations\/\d+\/access_tokens$/.test(u.pathname)) return json(201, { token: TOKEN });
    if (u.pathname === '/installation/repositories') {
      const k = calls.findLast((c) => /access_tokens/.test(c.path)).path.match(/installations\/(\d+)/)[1] - 100;
      return json(200, { repositories: installs[k].map((n) => ({ id: ID(n), name: n.split('/')[1], full_name: n, default_branch: 'main' })) });
    }
    const m = /^\/repos\/([^/]+\/[^/]+)\/(.*)$/.exec(u.pathname); const r = repos[m[1]] ?? {}; const runs = (r.runs ?? []).map((x, i) => ({ ...x, id: i + 1 }));
    if (m[2].startsWith('actions/workflows/')) return json(200, {});
    if (m[2] === 'labels') return json(200, [{ name: 'teamwain:tick-worker' }, ...(r.watch ? [{ name: WATCH_LABEL }] : [])]);
    if (m[2] === 'actions/runs') {
      if (r.runsStatus) return json(r.runsStatus, {});
      if (r.badJson) return new Response('<html>ghs_secret', { status: 200 });
      const before = Date.parse(u.searchParams.get('created').slice(2));
      return json(200, { workflow_runs: runs.filter((x) => x.status === u.searchParams.get('status') && NOW - x.ageMin * MIN <= before).map((x) => ({ id: x.id, created_at: new Date(NOW - x.ageMin * MIN).toISOString() })) });
    }
    if (/^actions\/runs\/\d+\/jobs$/.test(m[2])) return json(200, { jobs: runs[Number(m[2].split('/')[2]) - 1].jobs });
    if (m[2] === 'issues' && method === 'GET') return json(200, u.searchParams.get('labels') === ALERT_LABEL ? (r.alerts ?? []) : []);
    if (m[2] === 'issues') return json(201, { number: 9 });
    if (/^issues\/\d+$/.test(m[2])) return json(200, { number: 9 });
    return json(404, {});
  };
  return { fetch, calls };
}
const run = async (api, mode, kv = fakeKv(), now = NOW) => { const out = []; const s = await runTickCron({ fetch: api.fetch, kv, env: makeEnv(mode ? { TICK_CRON_MODE: mode } : {}), now, sink: { log: (...a) => out.push(a.join(' ')) } }); return { s, out, kv }; };
const writes = (api) => api.calls.filter((c) => c.method !== 'GET' && !/access_tokens/.test(c.path));
const stuck1 = [{ status: 'queued', ageMin: 60, jobs: [job(45)] }];

describe('runner-watch: pure logic', () => {
  test('boundary 29 / 30 / 31 minutes', () => {
    assert.equal(STUCK_MIN, 30);
    assert.equal(stuckSelfHosted([job(29)], NOW), 0);
    assert.equal(stuckSelfHosted([job(30)], NOW), 1);
    assert.equal(stuckSelfHosted([job(31)], NOW), 1);
  });
  test('hosted queued job is never counted; Self-Hosted in capitals is; running jobs are not', () => {
    assert.equal(stuckSelfHosted([job(120, ['ubuntu-24.04']), job(120, ['windows-latest']), job(120, ['macos-14'])], NOW), 0);
    assert.equal(stuckSelfHosted([job(120, ['Self-Hosted'])], NOW), 1);
    assert.equal(stuckSelfHosted([job(120, ['self-hosted'], 'in_progress')], NOW), 0);
  });
  test('decision: open once, no open while cooling down, close only after CLOSE_AFTER empty checks', () => {
    assert.equal(CLOSE_AFTER, 2);
    assert.equal(watchDecision({ stuck: 2, alertOpen: false }), 'open');
    assert.equal(watchDecision({ stuck: 2, alertOpen: true }), 'none');
    assert.equal(watchDecision({ stuck: 2, alertOpen: false, coolingDown: true }), 'none');
    assert.equal(watchDecision({ stuck: 0, alertOpen: true, emptyChecks: 1 }), 'none');
    assert.equal(watchDecision({ stuck: 0, alertOpen: true, emptyChecks: 2 }), 'close');
    assert.equal(watchDecision({ stuck: 0, alertOpen: false, emptyChecks: 5 }), 'none');
  });
  test('alert text: verdict first, no secrets', () => {
    const t = alertIssue(3);
    assert.match(t.body, /^\*\*Server s runnery neodpovídá — 3 jobů čeká ve frontě déle než 30 min/);
    assert.doesNotMatch(JSON.stringify(t), /ghs_|Bearer/);
  });
});

describe('runner-watch: in the Cron Trigger', () => {
  const repos = (extra = {}) => ({ 'o/a': { watch: true, runs: stuck1, ...extra } });
  const issueWrites = (api) => writes(api).filter((c) => c.path.endsWith('/issues'));
  test('shadow logs the decision and writes nothing (GitHub nor KV)', async () => {
    const api = fakeApi({ installs: [['o/a']], repos: repos() });
    const { out, kv } = await run(api);
    assert.ok(out.includes('runner-watch shadow o/a: open (1)'), out.join('\n'));
    assert.equal(writes(api).length, 0); assert.equal(kv.store.has(stateKey(ID('o/a'))), false);
  });
  test('live opens one issue with ALERT_LABEL (issues:write token) and stores it in KV; the next run does not open another', async () => {
    const api = fakeApi({ installs: [['o/a']], repos: repos() }); const kv = fakeKv();
    await run(api, 'live', kv);
    const w = issueWrites(api); assert.equal(w.length, 1); assert.deepEqual(JSON.parse(w[0].body).labels, [ALERT_LABEL]);
    assert.ok(api.calls.some((c) => /access_tokens/.test(c.path) && /"issues":"write"/.test(c.body)));
    assert.equal(JSON.parse(kv.store.get(stateKey(ID('o/a')))).issue, 9);
    const again = fakeApi({ installs: [['o/a']], repos: repos() }); // the label was dropped by GitHub: the alert query is empty
    await run(again, 'live', kv, NOW + 15 * MIN);
    assert.equal(issueWrites(again).length, 0);
  });
  test('manually closed alert is not reopened during the outage; cooldown after the close', async () => {
    const kv = fakeKv(); await run(fakeApi({ installs: [['o/a']], repos: repos() }), 'live', kv);
    for (let k = 1; k <= 3; k += 1) { const api = fakeApi({ installs: [['o/a']], repos: repos() }); await run(api, 'live', kv, NOW + k * 15 * MIN); assert.equal(writes(api).length, 0, `run ${k}`); }
    const gone = { 'o/a': { watch: true, runs: [] } }; // queue empty twice -> closed (nothing open on GitHub, the record is marked closed)
    for (let k = 4; k <= 5; k += 1) await run(fakeApi({ installs: [['o/a']], repos: gone }), 'live', kv, NOW + k * 15 * MIN);
    const soon = fakeApi({ installs: [['o/a']], repos: repos() }); await run(soon, 'live', kv, NOW + 6 * 15 * MIN);
    assert.equal(issueWrites(soon).length, 0, 'cooldown');
    const later = fakeApi({ installs: [['o/a']], repos: repos() }); await run(later, 'live', kv, NOW + (COOLDOWN_H * 60 + 20) * MIN);
    assert.equal(issueWrites(later).length, 1);
  });
  test('live closes the alert only after two empty checks in a row; a stuck check in between resets the counter', async () => {
    const open = { 'o/a': { watch: true, runs: [], alerts: [{ number: 5 }] } }; const kv = fakeKv();
    const one = fakeApi({ installs: [['o/a']], repos: open }); await run(one, 'live', kv);
    assert.equal(writes(one).filter((c) => c.method === 'PATCH').length, 0, 'one empty check: no close');
    await run(fakeApi({ installs: [['o/a']], repos: { 'o/a': { watch: true, runs: stuck1, alerts: [{ number: 5 }] } } }), 'live', kv, NOW + 15 * MIN);
    const three = fakeApi({ installs: [['o/a']], repos: open }); await run(three, 'live', kv, NOW + 30 * MIN);
    assert.equal(writes(three).filter((c) => c.method === 'PATCH').length, 0, 'counter was reset');
    const four = fakeApi({ installs: [['o/a']], repos: open }); await run(four, 'live', kv, NOW + 45 * MIN);
    const w = writes(four).filter((c) => c.method === 'PATCH'); assert.equal(w.length, 1); assert.equal(w[0].path, '/repos/o/a/issues/5');
  });
  test('25 fresh runs + 1 old stuck run: the `created` filter finds the old one', async () => {
    const runs = [...Array.from({ length: 25 }, () => ({ status: 'queued', ageMin: 2, jobs: [job(2)] })), { status: 'queued', ageMin: 300, jobs: [job(250)] }];
    const { out } = await run(fakeApi({ installs: [['o/a']], repos: repos({ runs }) }));
    assert.ok(out.includes('runner-watch shadow o/a: open (1)'), out.join('\n'));
  });
  test('an in_progress run with a queued self-hosted job counts', async () => {
    const runs = [{ status: 'in_progress', ageMin: 90, jobs: [job(80, ['ubuntu-24.04'], 'in_progress'), job(70)] }];
    const api = fakeApi({ installs: [['o/a']], repos: repos({ runs }) });
    const { out } = await run(api);
    assert.ok(out.includes('runner-watch shadow o/a: open (1)'), out.join('\n'));
    assert.ok(api.calls.some((c) => /status=in_progress/.test(c.path) && /created=/.test(c.path)));
  });
  test('repo without WATCH_LABEL: exactly the calls of the tick (workflow, one labels list, 3 work labels, dispatch), none for runs', async () => {
    const api = fakeApi({ installs: [['o/a']], repos: { 'o/a': { runs: stuck1 } } });
    await run(api, 'live');
    assert.equal(api.calls.filter((c) => c.path.startsWith('/repos/o/a/')).map((c) => c.path.split('?')[0]).join(), '/repos/o/a/actions/workflows/dispatch-tick.yml,/repos/o/a/labels,/repos/o/a/issues,/repos/o/a/issues,/repos/o/a/issues,/repos/o/a/actions/workflows/dispatch-tick.yml/dispatches');
  });
  test('API error of the watch does not stop the next repo; log has code only, no secrets', async () => {
    const api = fakeApi({ installs: [['o/a', 'o/b']], repos: { 'o/a': { watch: true, runsStatus: 500 }, 'o/b': { watch: true, runs: stuck1 } } });
    const { out } = await run(api);
    assert.ok(out.some((l) => /runner-watch o\/a: error runs 500/.test(l)));
    assert.ok(out.includes('runner-watch shadow o/b: open (1)'));
    assert.doesNotMatch(out.join('\n'), /ghs_|Bearer/);
  });
  test('invalid JSON body: only the error name is logged, never a body fragment', async () => {
    const { out } = await run(fakeApi({ installs: [['o/a']], repos: { 'o/a': { watch: true, badJson: true } } }));
    assert.ok(out.some((l) => /runner-watch o\/a: error SyntaxError/.test(l)), out.join('\n'));
    assert.doesNotMatch(out.join('\n'), /ghs_|secret|html|Unexpected/);
  });
  test('budget 45 is never exceeded when every repo is opt-in + watch + live; the cursor then reaches all repos', async () => {
    const names = Array.from({ length: 12 }, (_, k) => `o/r${k}`);
    const repos12 = Object.fromEntries(names.map((n) => [n, { watch: true, runs: [{ status: 'queued', ageMin: 60, jobs: [job(45), job(50)] }, { status: 'in_progress', ageMin: 60, jobs: [job(45)] }, { status: 'queued', ageMin: 70, jobs: [job(50)] }] }]));
    for (const mode of ['shadow', 'live']) {
      const kv = fakeKv(); const seen = new Set();
      for (let k = 0; k < 12 && seen.size < 12; k += 1) {
        const api = fakeApi({ installs: [names], repos: repos12 }); await run(api, mode, kv);
        assert.ok(api.calls.length <= SUBREQUEST_BUDGET, `${mode}: ${api.calls.length}`);
        for (const c of api.calls) { const m = /^\/repos\/(o\/r\d+)\/actions\/runs\?/.exec(c.path); if (m) seen.add(m[1]); }
      }
      assert.equal(seen.size, 12, `${mode}: every watched repo got its watch`);
    }
    assert.ok(CALLS_PER_WATCH <= SUBREQUEST_BUDGET);
  });
  test('live without actions:write (read-only token): the watch still runs with the read token', async () => {
    const base = fakeApi({ installs: [['o/a']], repos: repos() });
    const fetch = async (url, init = {}) => (/access_tokens$/.test(new URL(url).pathname) && /"actions":"write"/.test(init.body ?? '') ? json(403, {}) : base.fetch(url, init));
    const out = []; await runTickCron({ fetch, kv: fakeKv(), env: makeEnv({ TICK_CRON_MODE: 'live' }), now: NOW, sink: { log: (...a) => out.push(a.join(' ')) } });
    assert.ok(out.some((l) => /missing actions:write/.test(l)) && out.includes('runner-watch live o/a: open (1)'), out.join('\n'));
  });
});
