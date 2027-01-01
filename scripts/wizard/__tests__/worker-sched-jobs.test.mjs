// T69n2a (#711): periodic project jobs started by the Cron Trigger - due times, opt-in, shadow/live, missing workflow, budget, failure isolation. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeKv, makeEnv } from './worker-harness.mjs';
import { SCHED_JOBS, SCHED_OPT_IN_LABEL, CALLS_PER_JOB, dueJobs, runSchedJobs, schedKey, schedModeOf, shadowKey, missingKey, failKey, FAIL_TTL_S } from '../../../worker/src/sched-jobs.mjs';
import { runTickCron, SUBREQUEST_BUDGET, TICK_FILE, OPT_IN_LABEL } from '../../../worker/src/tick-cron.mjs';

const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);
const H = 3600 * 1000;
const TOKEN = `ghs_${'T'.repeat(36)}`;
const WTOKEN = `ghs_${'W'.repeat(36)}`; // token minted with `actions: write`
const FILES = SCHED_JOBS.map((j) => j.file);
const json = (status, data) => new Response(data === undefined ? null : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const lines = () => { const out = []; return { out, log: (...a) => out.push(a.join(' ')) }; };
const labelsOf = (...names) => ({ has: (l) => names.includes(l), truncated: false });

/** Fake GitHub for one repository o/a: `missing` = workflow files that return 404; `fail` = status for dispatches. */
function fakeApi({ missing = [], fail = 0, labels = [OPT_IN_LABEL, SCHED_OPT_IN_LABEL], truncated = false } = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url); const method = init.method ?? 'GET';
    calls.push({ path: u.pathname, method, body: init.body ?? null, auth: JSON.stringify(init.headers ?? {}) });
    if (u.pathname === '/app/installations') return json(200, [{ id: 100 }]);
    if (/access_tokens$/.test(u.pathname)) return json(201, { token: /"actions":"write"/.test(init.body ?? '') ? WTOKEN : TOKEN });
    if (u.pathname === '/installation/repositories') return json(200, { repositories: [{ name: 'a', full_name: 'o/a', default_branch: 'trunk' }] });
    const m = /^\/repos\/o\/a\/(.*)$/.exec(u.pathname);
    if (m[1] === 'labels') return json(200, truncated ? [...Array(99).fill(0).map((_, i) => ({ name: `x${i}` })), { name: 'last' }] : labels.map((name) => ({ name })));
    if (m[1] === `labels/${encodeURIComponent(SCHED_OPT_IN_LABEL)}` || m[1] === `labels/${SCHED_OPT_IN_LABEL}`) return json(labels.includes(SCHED_OPT_IN_LABEL) ? 200 : 404, {});
    if (m[1] === 'issues') return json(200, []);
    const d = /^actions\/workflows\/([^/]+)\/dispatches$/.exec(m[1]);
    if (d) return fail ? json(fail, {}) : init.headers && !JSON.stringify(init.headers).includes(WTOKEN) ? json(403, {}) : json(204, undefined); // a read-only token cannot dispatch
    const w = /^actions\/workflows\/([^/]+)$/.exec(m[1]);
    if (w) return json(missing.includes(w[1]) ? 404 : 200, {});
    return json(404, {});
  };
  return { fetch, calls };
}
const dispatches = (api) => api.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/dispatches'));
const ctxOf = (api, kv, budget = 1000) => { let used = 0; const sink = lines(); return { sink, kv, ctx: { fetch: async (...a) => { used += 1; return api.fetch(...a); }, kv, now: NOW, sink, left: () => budget - used } }; };
const args = (over = {}) => ({ token: WTOKEN, owner: 'o', name: 'a', repo: 'o/a', labels: labelsOf(SCHED_OPT_IN_LABEL), mode: 'live', ref: 'trunk', ...over });
const tick = async (api, env, kv = fakeKv()) => { const sink = lines(); const s = await runTickCron({ fetch: api.fetch, kv, env: makeEnv(env), now: NOW, sink }); return { s, sink, kv }; };

describe('sched-jobs: due times', () => {
  test('nothing ran: all jobs are due', () => assert.deepEqual(dueJobs({ now: NOW }).sort(), [...FILES].sort()));
  test('just before the period is not due, just after is due', () => {
    for (const j of SCHED_JOBS) {
      assert.ok(!dueJobs({ now: NOW, last: { [j.file]: NOW - j.everyH * H + 1 } }).includes(j.file), j.file);
      assert.ok(dueJobs({ now: NOW, last: { [j.file]: NOW - j.everyH * H } }).includes(j.file), j.file);
    }
  });
  test('periods are 24 h, 168 h, 2 h, 2 h and 24 h; canary.yml is not in the table (manual run is a dry-run)', () => {
    assert.deepEqual(Object.fromEntries(SCHED_JOBS.map((j) => [j.file, j.everyH])), { 'setup-check.yml': 24, 'backend-keepalive.yml': 168, 'ai-stall.yml': 2, 'pr-health.yml': 2, 'branches-cleanup.yml': 24 });
    for (const f of ['captain.yml', 'window.yml', 'day-summary.yml', 'night-summary.yml', 'prompt-label-sync.yml']) assert.ok(!FILES.includes(f), f);
    assert.ok(!FILES.includes('canary.yml'));
    assert.ok(Object.isFrozen(SCHED_JOBS));
  });
  test('only exactly `live` is live', () => { assert.equal(schedModeOf({ SCHED_CRON_MODE: 'live' }), 'live'); for (const v of [undefined, 'LIVE', 'yes', '']) assert.equal(schedModeOf({ SCHED_CRON_MODE: v }), 'shadow'); });
});

describe('sched-jobs: modes', () => {
  test('shadow: log lines only, no dispatch, only the shadow throttle keys in KV (never the live keys)', async () => {
    const api = fakeApi(); const { ctx, sink, kv } = ctxOf(api, fakeKv());
    const done = await runSchedJobs(ctx, args({ mode: 'shadow' }));
    assert.equal(dispatches(api).length, 0); assert.deepEqual([...kv.store.keys()].sort(), FILES.map((f) => shadowKey('o/a', f)).sort());
    assert.equal(done.length, FILES.length);
    for (const f of FILES) assert.ok(sink.out.includes(`sched-jobs shadow o/a: ${f} due`), sink.out.join('\n'));
  });
  test('live: dispatch of the right file on the default branch, then the KV write with a TTL of 2 periods', async () => {
    const api = fakeApi(); const puts = []; const kv = { ...fakeKv(), put: async (k, v, o) => puts.push([k, v, o]) };
    const { ctx } = ctxOf(api, kv);
    await runSchedJobs(ctx, args());
    const d = dispatches(api);
    assert.deepEqual(d.map((c) => c.path.split('/')[6]).sort(), [...FILES].sort());
    for (const c of d) assert.deepEqual(JSON.parse(c.body), c.path.includes('branches-cleanup.yml') ? { ref: 'trunk', inputs: { dry_run: 'false' } } : { ref: 'trunk' });
    assert.equal(puts.length, FILES.length);
    for (const j of SCHED_JOBS) { const p = puts.find((x) => x[0] === schedKey('o/a', j.file)); assert.equal(p[1], String(NOW)); assert.ok(p[2].expirationTtl >= 2 * j.everyH * 3600); }
  });
  test('live: a job that ran recently is not started again', async () => {
    const api = fakeApi(); const kv = fakeKv(); kv.store.set(schedKey('o/a', 'ai-stall.yml'), String(NOW - H));
    await runSchedJobs(ctxOf(api, kv).ctx, args());
    assert.equal(dispatches(api).length, FILES.length - 1);
    assert.ok(!dispatches(api).some((c) => c.path.includes('ai-stall.yml')));
  });
  test('a missing workflow is skipped with a log line, no dispatch for it, no KV write', async () => {
    const api = fakeApi({ missing: ['backend-keepalive.yml'] }); const { ctx, sink, kv } = ctxOf(api, fakeKv());
    await runSchedJobs(ctx, args());
    assert.ok(sink.out.includes('sched-jobs o/a: backend-keepalive.yml skipped (no workflow)'));
    assert.equal(dispatches(api).length, FILES.length - 1);
    assert.ok(!kv.store.has(schedKey('o/a', 'backend-keepalive.yml')));
    assert.ok(kv.store.has(missingKey('o/a', 'backend-keepalive.yml')));
  });
  test('a known-missing workflow and a simulated run are not looked at again: the second run makes 0 calls', async () => {
    const kv = fakeKv(); const api = fakeApi({ missing: ['backend-keepalive.yml'] });
    await runSchedJobs(ctxOf(api, kv).ctx, args({ mode: 'shadow' }));
    const n = api.calls.length; assert.equal(n, FILES.length);
    const second = ctxOf(api, kv); await runSchedJobs(second.ctx, args({ mode: 'shadow' }));
    assert.equal(api.calls.length, n); assert.equal(second.sink.out.length, 0);
  });
  test('a failed dispatch is logged without a message, not written to KV, and the others still run', async () => {
    const api = fakeApi({ fail: 403 }); const { ctx, sink, kv } = ctxOf(api, fakeKv());
    await runSchedJobs(ctx, args());
    assert.ok(![...kv.store.keys()].some((k) => k.startsWith('sched:last:'))); assert.equal(dispatches(api).length, FILES.length);
    assert.ok(sink.out.some((l) => /error .*403/.test(l)), sink.out.join('\n'));
  });
});

/** KV with TTL: `clock.now` is the time seen by get(); an expired key reads as null. */
function ttlKv(clock) {
  const store = new Map();
  return { store, get: async (k) => { const e = store.get(k); return e && e.exp > clock.now ? e.v : null; }, put: async (k, v, o) => { store.set(k, { v, exp: clock.now + (o?.expirationTtl ?? 1e9) * 1000 }); } };
}
describe('sched-jobs: failures are remembered (T69n2c)', () => {
  test('dispatch 403: the next run makes 0 calls; after FAIL_TTL_S it tries again; success writes no failKey', async () => {
    const clock = { now: NOW }; const kv = ttlKv(clock);
    const a = fakeApi({ fail: 403 }); await runSchedJobs(ctxOf(a, kv).ctx, args());
    assert.equal(dispatches(a).length, FILES.length); for (const f of FILES) assert.ok(await kv.get(failKey('o/a', f)), f);
    const b = fakeApi({ fail: 403 }); const second = ctxOf(b, kv); await runSchedJobs(second.ctx, args());
    assert.equal(b.calls.length, 0); assert.equal(second.sink.out.length, 0);
    clock.now += FAIL_TTL_S * 1000 + 1;
    const c = fakeApi(); await runSchedJobs(ctxOf(c, kv).ctx, args());
    assert.equal(dispatches(c).length, FILES.length); assert.ok(![...kv.store.keys()].some((k) => k.startsWith('sched:fail:') && kv.store.get(k).exp > clock.now));
    const d = fakeApi(); const kv2 = fakeKv(); await runSchedJobs(ctxOf(d, kv2).ctx, args());
    assert.ok(![...kv2.store.keys()].some((k) => k.startsWith('sched:fail:')));
  });
  test('write-token mint fails: exactly one attempt, no dispatch, the next run makes 0 calls until the TTL passes', async () => {
    const clock = { now: NOW }; const kv = ttlKv(clock); const api = fakeApi(); let mints = 0;
    const writeToken = async () => { mints += 1; throw Object.assign(new Error('secret body'), { code: 'mint', status: 403 }); };
    const first = ctxOf(api, kv); await runSchedJobs(first.ctx, args({ token: TOKEN, writeToken }));
    assert.equal(mints, 1); assert.equal(dispatches(api).length, 0);
    assert.ok(first.sink.out.some((l) => /write token error mint 403/.test(l)) && !first.sink.out.join('').includes('secret'));
    for (const f of FILES) assert.ok(await kv.get(failKey('o/a', f)), f);
    const n = api.calls.length; await runSchedJobs(ctxOf(api, kv).ctx, args({ token: TOKEN, writeToken }));
    assert.equal(api.calls.length, n); assert.equal(mints, 1);
    clock.now += FAIL_TTL_S * 1000 + 1; await runSchedJobs(ctxOf(api, kv).ctx, args({ token: TOKEN, writeToken }));
    assert.equal(mints, 2);
  });
  test('write-token mint fails and KV is down: the loop still ends after one attempt', async () => {
    let mints = 0; const kv = { ...fakeKv(), put: async () => { throw new Error('kv down'); } };
    await runSchedJobs(ctxOf(fakeApi(), kv).ctx, args({ token: TOKEN, writeToken: async () => { mints += 1; throw new Error('x'); } }));
    assert.equal(mints, 1);
  });
  test('shadow ignores failKey', async () => {
    const kv = fakeKv(); for (const f of FILES) kv.store.set(failKey('o/a', f), '1');
    const done = await runSchedJobs(ctxOf(fakeApi(), kv).ctx, args({ mode: 'shadow' })); assert.equal(done.length, FILES.length);
  });
});

describe('sched-jobs: pr-health and branches-cleanup (T69n3a)', () => {
  test('only branches-cleanup asks for a live run; every other body is exactly { ref }', async () => {
    const api = fakeApi(); await runSchedJobs(ctxOf(api, fakeKv()).ctx, args());
    for (const c of dispatches(api)) {
      const file = c.path.split('/')[6]; const body = JSON.parse(c.body);
      if (file === 'branches-cleanup.yml') assert.deepEqual(body, { ref: 'trunk', inputs: { dry_run: 'false' } });
      else assert.deepEqual(body, { ref: 'trunk' }, file);
    }
    assert.ok(Object.isFrozen(SCHED_JOBS.find((j) => j.file === 'branches-cleanup.yml').inputs));
  });
  test('due by everyH: pr-health after 2 h, branches-cleanup after 24 h', () => {
    const last = { 'pr-health.yml': NOW - 2 * H, 'branches-cleanup.yml': NOW - 23 * H };
    const due = dueJobs({ now: NOW, last: { ...Object.fromEntries(FILES.map((f) => [f, NOW])), ...last } });
    assert.deepEqual(due, ['pr-health.yml']);
  });
  test('shadow dispatches nothing for the new jobs', async () => {
    const api = fakeApi(); await runSchedJobs(ctxOf(api, fakeKv()).ctx, args({ mode: 'shadow' }));
    assert.equal(dispatches(api).length, 0);
  });
  test('a small budget: the job that does not fit waits, the last jobs of the table wait first', async () => {
    const api = fakeApi(); const kv = fakeKv();
    const done = await runSchedJobs(ctxOf(api, kv, CALLS_PER_JOB * 4).ctx, args());
    assert.deepEqual(done, FILES.slice(0, 4)); assert.ok(!kv.store.has(schedKey('o/a', 'branches-cleanup.yml')));
    assert.deepEqual(dueJobs({ now: NOW, last: Object.fromEntries(done.map((f) => [f, NOW])) }), ['branches-cleanup.yml']);
  });
});

describe('sched-jobs: opt-in label and budget', () => {
  test('without the label no call is made at all', async () => {
    const api = fakeApi(); const { ctx } = ctxOf(api, fakeKv());
    assert.deepEqual(await runSchedJobs(ctx, args({ labels: labelsOf('other') })), []);
    assert.equal(api.calls.length, 0);
  });
  test('budget: a job that does not fit waits and is still due in the next run', async () => {
    const api = fakeApi(); const kv = fakeKv();
    const { ctx } = ctxOf(api, kv, CALLS_PER_JOB); // room for exactly one job
    const done = await runSchedJobs(ctx, args());
    assert.equal(done.length, 1); assert.equal(api.calls.length, CALLS_PER_JOB);
    const last = Object.fromEntries(SCHED_JOBS.map((j) => [j.file, Number(kv.store.get(schedKey('o/a', j.file))) || 0]));
    assert.equal(dueJobs({ now: NOW, last }).length, FILES.length - 1);
  });
  test('no budget at all: nothing is called', async () => {
    const api = fakeApi(); const { ctx } = ctxOf(api, fakeKv(), CALLS_PER_JOB - 1);
    assert.deepEqual(await runSchedJobs(ctx, args()), []); assert.equal(api.calls.length, 0);
  });
});

describe('sched-jobs: inside the Cron Trigger', () => {
  test('a repository without the label costs exactly the calls it costs without this feature', async () => {
    const a = fakeApi({ labels: [OPT_IN_LABEL] });
    await tick(a, { TICK_CRON_MODE: 'shadow', SCHED_CRON_MODE: 'live' });
    assert.ok(!a.calls.some((c) => c.path.includes('workflows/') && !c.path.endsWith(TICK_FILE)));
    assert.equal(a.calls.length, 9); // installations, token-all, repos, token, tick workflow, labels, 3 work labels (+ none for this feature)
  });
  test('default (no SCHED_CRON_MODE) is shadow even when the tick is live: no sched dispatch', async () => {
    const api = fakeApi(); const { sink } = await tick(api, { TICK_CRON_MODE: 'live' });
    assert.equal(dispatches(api).filter((c) => !c.path.endsWith(`${TICK_FILE}/dispatches`)).length, 0);
    assert.ok(sink.out.some((l) => l.startsWith('sched-jobs shadow o/a:')), sink.out.join('\n'));
  });
  test('live: all jobs are dispatched on the default branch and the whole run stays within SUBREQUEST_BUDGET', async () => {
    const api = fakeApi(); const { s } = await tick(api, { TICK_CRON_MODE: 'shadow', SCHED_CRON_MODE: 'live' });
    const d = dispatches(api);
    assert.equal(d.length, FILES.length); for (const c of d) assert.ok('ref' in JSON.parse(c.body));
    assert.ok(api.calls.length <= SUBREQUEST_BUDGET); assert.equal(s.checked, 1);
  });
  test('tick shadow + sched live: the dispatch uses a separately minted write token (a read token is refused)', async () => {
    const api = fakeApi(); const { s } = await tick(api, { TICK_CRON_MODE: 'shadow', SCHED_CRON_MODE: 'live' });
    assert.equal(dispatches(api).length, FILES.length); assert.ok(s.checked === 1);
    assert.equal(api.calls.filter((c) => /access_tokens$/.test(c.path) && /"actions":"write"/.test(c.body ?? '')).length, 1); // minted once, not per job
  });
  test('tick live + sched live: the tick write token is reused, no extra token', async () => {
    const api = fakeApi(); await tick(api, { TICK_CRON_MODE: 'live', SCHED_CRON_MODE: 'live' });
    assert.equal(dispatches(api).filter((c) => !c.path.endsWith(`${TICK_FILE}/dispatches`)).length, FILES.length);
    assert.equal(api.calls.filter((c) => /access_tokens$/.test(c.path) && /"actions":"write"/.test(c.body ?? '')).length, 1); // only the tick's own token
  });
  test('a second tick right after the first (shadow) makes no sched call', async () => {
    const kv = fakeKv(); const a = fakeApi(); await tick(a, { SCHED_CRON_MODE: 'shadow' }, kv);
    const b = fakeApi(); await tick(b, { SCHED_CRON_MODE: 'shadow' }, kv);
    assert.ok(!b.calls.some((c) => c.path.includes('workflows/') && !c.path.endsWith(TICK_FILE)));
  });
  test('a repository with more than 100 labels opts in through the single-label fallback', async () => {
    const api = fakeApi({ truncated: true, labels: [SCHED_OPT_IN_LABEL] });
    const { sink } = await tick(api, { SCHED_CRON_MODE: 'shadow' });
    assert.ok(api.calls.some((c) => c.path.includes('/labels/')), 'fallback call made');
    assert.ok(sink.out.some((l) => l.startsWith('sched-jobs shadow o/a:')), sink.out.join('\n'));
  });
  test('many opted-in repositories: the run never exceeds SUBREQUEST_BUDGET, in shadow and live', async () => {
    for (const SCHED_CRON_MODE of ['shadow', 'live']) {
      const names = Array.from({ length: 12 }, (_, i) => `o/r${i}`);
      const calls = []; const base = fakeApi();
      const fetch = async (url, init) => {
        const u = new URL(url); calls.push(u.pathname);
        if (u.pathname === '/installation/repositories') return json(200, { repositories: names.map((n) => ({ name: 'a', full_name: n, default_branch: 'trunk' })) });
        return base.fetch(url.replace(/\/repos\/o\/[^/]+\//, '/repos/o/a/'), init);
      };
      const sink = lines(); await runTickCron({ fetch, kv: fakeKv(), env: makeEnv({ TICK_CRON_MODE: 'shadow', SCHED_CRON_MODE }), now: NOW, sink });
      assert.ok(calls.length <= SUBREQUEST_BUDGET, `${SCHED_CRON_MODE}: ${calls.length}`);
    }
  });
  test('an exception of runSchedJobs does not change the tick result', async () => {
    const good = fakeApi(); const base = await tick(good, { TICK_CRON_MODE: 'shadow' });
    const bad = fakeApi(); const kv = fakeKv(); kv.get = async (k) => { if (k.startsWith('sched:')) throw new Error('boom'); return null; };
    const r = await tick(bad, { TICK_CRON_MODE: 'shadow', SCHED_CRON_MODE: 'live' }, kv);
    assert.deepEqual({ ...r.s, nextCursor: 0 }, { ...base.s, nextCursor: 0 });
  });
});
