// T69g (#655): the Cron Trigger of the Worker - decision, shadow/live, subrequest budget, token scope. No network: fake GitHub + fake KV.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeKv, makeEnv } from './worker-harness.mjs';
import { runTickCron, pickKnown, parseState, KNOWN_PER_OWNER, KNOWN_MAX, decide, modeOf, WORK_LABELS, OPT_IN_LABEL, SUBREQUEST_BUDGET, MAX_REPOS_PER_RUN, TICK_FILE, CURSOR_KEY } from '../../../worker/src/tick-cron.mjs';
import { DEFAULT_LABELS } from '../../../adapters/sessions-github-events/lib/triggers.mjs';
import { accepts, TOKENS } from '../../../core/protocol/tokens.mjs';
import { STEP_PERMISSIONS } from '../../../worker/src/projects.mjs';

const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);
const H = 3600 * 1000;
const TOKEN = `ghs_${'T'.repeat(36)}`;
const json = (status, data) => new Response(data === undefined ? null : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** repos: { 'o/n': { workflow, optIn, issues: { label: [{}|{pull_request:{}}] }, dispatchStatus } }; installations: array of arrays of repo names. */
function fakeApi({ installs, repos = {} }) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url); const method = init.method ?? 'GET';
    calls.push({ path: u.pathname + u.search, method, body: init.body ?? null });
    if (u.pathname === '/app/installations') { const p = Number(u.searchParams.get('page')); return json(200, installs.map((_, k) => ({ id: 100 + k })).slice((p - 1) * 100, p * 100)); }
    let m = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(u.pathname);
    if (m) return json(201, { token: TOKEN });
    if (u.pathname === '/installation/repositories') {
      const k = calls.findLast((c) => /access_tokens/.test(c.path)).path.match(/installations\/(\d+)/)[1] - 100;
      const rp = Number(u.searchParams.get('page')); return json(200, { repositories: installs[k].slice((rp - 1) * 100, rp * 100).map((n) => ({ name: n.split('/')[1], full_name: n, default_branch: 'trunk' })) });
    }
    m = /^\/repos\/([^/]+\/[^/]+)\/(.*)$/.exec(u.pathname);
    const r = repos[m?.[1]] ?? {};
    if (m[2] === `actions/workflows/${TICK_FILE}`) return json(r.workflow === false ? 404 : 200, {});
    if (m[2] === 'labels') return json(200, [...(r.optIn === false ? [] : [{ name: r.optInName ?? 'teamwain:tick-worker' }]), ...(r.watch ? [{ name: 'teamwain:runner-watch' }] : [])]); // T69d: one labels list; the watch label is opt-in
    if (m[2] === 'issues') return json(200, r.issues?.[u.searchParams.get('labels')] ?? []);
    if (m[2] === `actions/workflows/${TICK_FILE}/dispatches`) return r.dispatchStatus ? json(r.dispatchStatus, {}) : json(204, undefined);
    return json(404, {});
  };
  return { fetch, calls };
}
const lines = () => { const out = []; return { out, log: (...a) => out.push(a.join(' ')) }; };
const run = async ({ api, mode, kv = fakeKv(), now = NOW }) => { const sink = lines(); const s = await runTickCron({ fetch: api.fetch, kv, env: makeEnv(mode === undefined ? {} : { TICK_CRON_MODE: mode }), now, sink }); return { s, sink, kv }; };
const dispatches = (api) => api.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/dispatches'));
const work = { [WORK_LABELS[0]]: [{ number: 1 }] };

describe('tick-cron: the decision', () => {
  test('no workflow / no opt-in label', async () => {
    const api = fakeApi({ installs: [['o/a', 'o/b']], repos: { 'o/a': { workflow: false }, 'o/b': { optIn: false, issues: work } } });
    const { sink } = await run({ api, mode: 'live' });
    assert.ok(sink.out.includes('tick-cron live o/a: no-workflow'));
    assert.ok(sink.out.includes('tick-cron live o/b: not-opted-in'));
    assert.equal(dispatches(api).length, 0);
  });
  test('the opt-in label matches in any case (GitHub label names are case-insensitive)', async () => {
    const api = fakeApi({ installs: [['o/a']], repos: { 'o/a': { optInName: 'Teamwain:Tick-Worker', issues: work } } });
    const { sink } = await run({ api, mode: 'live' });
    assert.ok(sink.out.includes('tick-cron live o/a: work'), sink.out.join('\n'));
  });
  test('work labels count issues, not pull requests; heartbeat and idle by the last tick', async () => {
    assert.equal(decide({ workflow: true, optedIn: true, workCount: 1, lastTick: NOW, now: NOW }), 'work');
    assert.equal(decide({ workflow: true, optedIn: true, workCount: 0, lastTick: NOW - 7 * H, now: NOW }), 'heartbeat');
    assert.equal(decide({ workflow: true, optedIn: true, workCount: 0, lastTick: NOW - H, now: NOW }), 'idle');
    for (const label of WORK_LABELS) {
      const issue = fakeApi({ installs: [['o/a']], repos: { 'o/a': { issues: { [label]: [{ number: 1 }] } } } });
      assert.match((await run({ api: issue })).sink.out.join('\n'), /o\/a: work/, label);
    }
    const pr = fakeApi({ installs: [['o/a']], repos: { 'o/a': { issues: { [WORK_LABELS[0]]: [{ number: 2, pull_request: {} }] } } } });
    const kv = fakeKv(); await kv.put('tick:last:o/a', String(NOW - H));
    assert.match((await run({ api: pr, kv })).sink.out.join('\n'), /o\/a: idle/);
  });
});

describe('tick-cron: shadow and live', () => {
  test('shadow (unset, LIVE, yes) never dispatches', async () => {
    for (const mode of [undefined, 'shadow', 'LIVE', 'yes', '']) {
      const api = fakeApi({ installs: [['o/a']], repos: { 'o/a': { issues: work } } });
      const { s } = await run({ api, mode });
      assert.equal(s.mode, 'shadow'); assert.equal(dispatches(api).length, 0, String(mode)); assert.equal(modeOf({ TICK_CRON_MODE: mode }), 'shadow');
    }
  });
  test('live dispatches exactly once per repo with work, body is only the default branch', async () => {
    const api = fakeApi({ installs: [['o/a', 'o/b']], repos: { 'o/a': { issues: work }, 'o/b': { issues: {} } } });
    const kv = fakeKv(); await kv.put('tick:last:o/b', String(NOW - H));
    const { s } = await run({ api, mode: 'live', kv });
    const d = dispatches(api);
    assert.equal(d.length, 1); assert.equal(d[0].path, `/repos/o/a/actions/workflows/${TICK_FILE}/dispatches`); assert.equal(d[0].body, '{"ref":"trunk"}');
    assert.deepEqual([s.dispatched, s.skipped, s.checked], [1, 1, 2]);
    assert.equal(kv.store.get('tick:last:o/a'), String(NOW));
  });
  test('403 on dispatch is a skip; other repos still run; no token in the log', async () => {
    const api = fakeApi({ installs: [['o/a', 'o/b']], repos: { 'o/a': { issues: work, dispatchStatus: 403 }, 'o/b': { issues: work } } });
    const { s, sink } = await run({ api, mode: 'live' });
    assert.deepEqual([s.dispatched, s.skipped], [1, 1]);
    assert.ok(sink.out.some((l) => /o\/a: missing actions:write/.test(l)));
    for (const l of sink.out) assert.ok(!/ghs_|Bearer/.test(l), l);
  });
  test('missing app credentials: one log line, no call', async () => {
    const api = fakeApi({ installs: [['o/a']] }); const sink = lines();
    const s = await runTickCron({ fetch: api.fetch, kv: fakeKv(), env: {}, now: NOW, sink });
    assert.equal(api.calls.length, 0); assert.equal(sink.out.length, 1); assert.equal(s.checked, 0);
  });
});

describe('tick-cron: budget, cursor, tokens', () => {
  const many = (n) => Array.from({ length: n }, (_, k) => [`o/r${k}`]);
  test('at most SUBREQUEST_BUDGET calls even with 100 installations; the cursor moves on and wraps', async () => {
    const kv = fakeKv(); const seen = new Set(); let wrapped = false; let prev = 0;
    for (let k = 0; k < 40 && !wrapped; k += 1) {
      const api = fakeApi({ installs: many(100), repos: {} });
      const { s } = await run({ api, kv });
      assert.ok(api.calls.length <= SUBREQUEST_BUDGET, `${api.calls.length}`);
      assert.ok(s.checked <= MAX_REPOS_PER_RUN);
      for (const l of api.calls) { const m = /^\/repos\/(o\/r\d+)\//.exec(l.path); if (m) seen.add(m[1]); }
      const i = Number(s.nextCursor.split(':')[1]); wrapped = s.nextCursor === '1:0:1:0' || i < prev; prev = i;
    }
    assert.ok(wrapped, 'cursor wrapped to the start'); assert.equal(seen.size, 100); assert.ok(kv.store.has(CURSOR_KEY));
  });
  test('a big installation is continued by the cursor (installation:offset)', async () => {
    const names = Array.from({ length: 10 }, (_, k) => `o/r${k}`); const repos = Object.fromEntries(names.map((n) => [n, { optIn: false }])); const kv = fakeKv();
    const a = await run({ api: fakeApi({ installs: [names], repos }), kv }); assert.equal(a.s.nextCursor, `1:0:1:${MAX_REPOS_PER_RUN}`);
    const b = await run({ api: fakeApi({ installs: [names], repos }), kv }); assert.equal(b.s.nextCursor, '1:0:1:0');
  });
  test('150 installations and one installation with 150 repos: every repo is checked after several runs (pagination)', async () => {
    for (const installs of [many(150), [Array.from({ length: 150 }, (_, k) => `o/r${k}`)]]) {
      const kv = fakeKv(); const seen = new Set();
      for (let k = 0; k < 60 && seen.size < 150; k += 1) {
        const api = fakeApi({ installs }); await run({ api, kv });
        assert.ok(api.calls.length <= SUBREQUEST_BUDGET);
        for (const c of api.calls) { const m = /^\/repos\/(o\/r\d+)\//.exec(c.path); if (m) seen.add(m[1]); }
      }
      assert.equal(seen.size, 150);
    }
  });
  test('English and Czech implementer labels both count as work; the cursor is saved after a failed run', async () => {
    const en = fakeApi({ installs: [['o/a']], repos: { 'o/a': { issues: { 'prompt:ready': [{ number: 1 }] } } } });
    assert.match((await run({ api: en })).sink.out.join('\n'), /o\/a: work/);
    const kv = fakeKv();
    const bad = { fetch: async (url) => (new URL(url).pathname === '/app/installations' ? json(200, [{ id: 100 }]) : json(500, {})), calls: [] };
    const r = await run({ api: bad, kv }); assert.ok(kv.store.has(CURSOR_KEY)); assert.equal(typeof r.s.nextCursor, 'string');
  });
  test('live: a token request refused (422) logs the missing actions:write line; a failing KV write after dispatch still counts as dispatched', async () => {
    const api = fakeApi({ installs: [['o/a']], repos: { 'o/a': { issues: work } } });
    const f = async (url, init) => { const u = new URL(url); return (/access_tokens/.test(u.pathname) && init?.body?.includes('actions') ? json(422, {}) : api.fetch(url, init)); };
    const r = await run({ api: { fetch: f, calls: api.calls }, mode: 'live' });
    assert.ok(r.sink.out.some((l) => /o\/a: missing actions:write/.test(l))); assert.equal(r.s.skipped, 1);
    const kv = fakeKv(); kv.put = async (k) => { if (k.startsWith('tick:last:')) throw new Error('kv'); };
    const ok = await run({ api: fakeApi({ installs: [['o/a']], repos: { 'o/a': { issues: work } } }), mode: 'live', kv });
    assert.equal(ok.s.dispatched, 1);
  });
  test('per-repo tokens: repositories [name], only issues:read + actions:read|write; the listing token is metadata only', async () => {
    for (const [mode, actions] of [['shadow', 'read'], ['live', 'write']]) {
      const api = fakeApi({ installs: [['o/a']], repos: { 'o/a': { issues: work } } }); await run({ api, mode });
      const t = api.calls.filter((c) => /access_tokens/.test(c.path)).map((c) => JSON.parse(c.body));
      assert.deepEqual(t[0], { permissions: { metadata: 'read' } });
      assert.deepEqual(t[1], { repositories: ['a'], permissions: { issues: 'read', actions } });
    }
  });
  test('mirrors: WORK_LABELS = DEFAULT_LABELS, wizard steps never ask actions:write, the opt-in label is not a work label', () => {
    assert.deepEqual([...WORK_LABELS], [...accepts('label.pripraveno'), DEFAULT_LABELS.opravar]); // every language variant of the registry
    assert.ok(WORK_LABELS.includes(DEFAULT_LABELS.implementator) && WORK_LABELS.includes(TOKENS['label.pripraveno'].en));
    for (const p of Object.values(STEP_PERMISSIONS)) assert.notEqual(p.actions, 'write');
    assert.ok(!WORK_LABELS.includes(OPT_IN_LABEL));
    assert.match(readFileSync(new URL('../../../worker/src/tick-cron.mjs', import.meta.url), 'utf8'), /Contents/); // documents why a label is used
  });
});

describe('tick-cron: foreign empty installations do not delay real projects (T24k)', () => {
  const junk = Array.from({ length: 300 }, (_, k) => `evil/e${k}`);
  const emptyRepos = Object.fromEntries(junk.map((n) => [n, { workflow: false }]));
  const world = (installs, repos = {}) => fakeApi({ installs, repos: { ...emptyRepos, 'me/app': { issues: work }, ...repos } });
  const later = (k) => NOW + k * 900 * 1000;
  const touched = (api, name) => api.calls.some((c) => c.path.startsWith(`/repos/${name}/`));
  const stored = (kv) => [...parseState(kv.store.get(CURSOR_KEY)).known.keys()];

  test('1 real project + 300 empty repositories of a foreign owner: the real one is served in every run', async () => {
    for (const installs of [[junk, ['me/app']], [['me/app'], junk]]) {
      const kv = fakeKv();
      for (let k = 0; k < 20; k += 1) {
        const api = world(installs); await run({ api, kv, mode: 'live', now: later(k) });
        assert.ok(touched(api, 'me/app'), `run ${k}`); assert.equal(dispatches(api).length, 1, `run ${k}`);
        assert.ok(api.calls.length <= SUBREQUEST_BUDGET);
      }
    }
  });
  test('a new project is discovered in a bounded number of runs, also behind a big empty installation; shadow starts nothing', async () => {
    const kv = fakeKv(); const mine = Array.from({ length: 9 }, (_, k) => `me/old${k}`);
    const repos = Object.fromEntries(mine.map((n) => [n, { workflow: false }]));
    let found = -1;
    for (let k = 0; k < 10 && found < 0; k += 1) {
      const api = world([junk, [...mine, 'me/app']], repos); await run({ api, kv, now: later(k) });
      assert.ok(api.calls.length <= SUBREQUEST_BUDGET); assert.equal(dispatches(api).length, 0);
      if (touched(api, 'me/app')) found = k;
    }
    assert.ok(found >= 0, 'discovered');
    assert.deepEqual(stored(kv), ['me/app']);
  });
  test('a foreign owner with many opted-in projects gets neither the whole list nor the whole run', async () => {
    const kv = fakeKv(); const repos = Object.fromEntries(junk.map((n) => [n, { issues: work }]));
    for (let k = 0; k < 20; k += 1) {
      const api = world([junk, ['me/app']], repos); const { s } = await run({ api, kv, mode: 'live', now: later(k) });
      assert.ok(api.calls.length <= SUBREQUEST_BUDGET, `${api.calls.length}`); assert.ok(s.checked <= MAX_REPOS_PER_RUN);
      assert.ok(touched(api, 'me/app'), `run ${k}`);
    }
    assert.equal(stored(kv).filter((r) => r.startsWith('evil/')).length, KNOWN_PER_OWNER);
  });
  test('pickKnown: owners take turns in queue order', () => {
    const entries = ['a/0', 'a/1', 'a/2', 'b/x', 'c/x'].map((r) => ({ r }));
    assert.deepEqual(pickKnown(entries).map((e) => e.r), ['a/0', 'b/x', 'c/x', 'a/1', 'a/2']);
  });
  test('opted-out and uninstalled projects leave the list; a damaged list behaves like none', async () => {
    const kv = fakeKv();
    await run({ api: world([['me/app']]), kv }); assert.deepEqual(stored(kv), ['me/app']);
    await run({ api: world([['me/app']], { 'me/app': { optIn: false } }), kv }); assert.deepEqual(stored(kv), []);
    for (const [status, mode] of [[404, 'shadow'], [422, 'live']]) {
      await run({ api: world([['me/app']]), kv }); assert.deepEqual(stored(kv), ['me/app']);
      const api = world([]);
      const f = async (url, init) => (/access_tokens/.test(url) ? json(status, {}) : api.fetch(url, init));
      await run({ api: { fetch: f, calls: api.calls }, kv, mode });
      assert.deepEqual(stored(kv), [], String(status));
    }
    await kv.put(CURSOR_KEY, '1:0:1:0 {broken');
    const { s } = await run({ api: world([['me/app']]), kv }); assert.equal(s.checked, 1);
  });
});

describe('tick-cron: nobody known is left out (T24k review)', () => {
  const later = (k) => NOW + k * 900 * 1000;
  const state = (kv) => parseState(kv.store.get(CURSOR_KEY));
  const seed = async (kv, names, extra = {}) => kv.put(CURSOR_KEY, `1:0:1:0 ${JSON.stringify({ p: names.map((r, k) => ({ i: 100 + k, r, b: 'trunk' })), ...extra })}`);
  const served = (sink) => sink.out.flatMap((l) => /^tick-cron (?:live|shadow) (\S+):/.exec(l)?.[1] ?? []);
  /** Runs `runs` times; returns the longest gap (in runs) between two services of each name. */
  async function gaps({ installs, repos, names, kv = fakeKv(), runs, mode = 'live' }) {
    const last = Object.fromEntries(names.map((n) => [n, -1])); const worst = { ...last };
    for (let k = 0; k < runs; k += 1) {
      const api = fakeApi({ installs, repos }); const { sink } = await run({ api, kv, mode, now: later(k) });
      assert.ok(api.calls.length <= SUBREQUEST_BUDGET, `${api.calls.length}`);
      for (const n of served(sink)) if (n in last) { worst[n] = Math.max(worst[n], k - last[n]); last[n] = k; }
    }
    return Math.max(...names.map((n) => Math.max(worst[n], runs - 1 - last[n])));
  }

  test('watched projects of 2..9 owners all get served within K runs', async () => {
    for (let owners = 2; owners <= 9; owners += 1) {
      const names = Array.from({ length: owners }, (_, k) => `o${k}/x`);
      const repos = Object.fromEntries(names.map((n, k) => [n, { issues: work, watch: k % 2 === 0 }]));
      const gap = await gaps({ installs: names.map((n) => [n]), repos, names, runs: 60 });
      assert.ok(gap <= owners, `${owners} owners: gap ${gap}`);
    }
  });
  test('one installation with 4..6 opted-in projects: all served in every run, as without the list', async () => {
    for (const count of [4, 5, 6]) {
      const names = Array.from({ length: count }, (_, k) => `me/p${k}`);
      const gap = await gaps({ installs: [names], repos: Object.fromEntries(names.map((n) => [n, { issues: work }])), names, runs: 10 });
      assert.equal(gap, 1, `${count}`);
    }
  });
  test('a known project is served every run although discovery alone cannot reach it each time', async () => {
    const installs = [...Array.from({ length: 300 }, (_, k) => [`evil${k}/e`]), ['me/app']];
    const repos = { ...Object.fromEntries(installs.map(([n]) => [n, { workflow: false }])), 'me/app': { issues: work } };
    const kv = fakeKv(); let k = 0;
    while (!state(kv).known.has('me/app') && k < 100) await run({ api: fakeApi({ installs, repos }), kv, mode: 'live', now: later(k++) });
    assert.ok(state(kv).known.has('me/app'), 'discovered');
    assert.equal(await gaps({ installs, repos, names: ['me/app'], kv, runs: 40 }), 1);
  });
  test('205 sliced installations: the project behind the first repository of the oldest one is found; uninstalled ones are dropped', async () => {
    const installs = Array.from({ length: 205 }, (_, k) => [`o${k}/a`, `o${k}/b`]);
    const repos = Object.fromEntries(installs.flat().map((n) => [n, { workflow: false }]));
    repos['o0/b'] = { issues: work };
    const kv = fakeKv(); await kv.put(CURSOR_KEY, `1:0:1:0 ${JSON.stringify({ c: 0, o: { 999999: [1, -1] } })}`);
    let k = 0;
    for (; k < 45 && !(state(kv).known.has('o0/b') && !state(kv).offsets.has('999999')); k += 1) await run({ api: fakeApi({ installs, repos }), kv, now: later(k) }); // two rounds are enough; a dropped place needs more
    assert.ok(state(kv).known.has('o0/b'), 'found');
    assert.ok(!state(kv).offsets.has('999999'));
  });
  test('a full list switches the priority off: a project that did not fit is walked as before, dead records leave after a round', async () => {
    const dead = Array.from({ length: KNOWN_MAX }, (_, k) => `gone${k}/x`);
    const kv = fakeKv(); await seed(kv, dead);
    const names = Array.from({ length: 6 }, (_, k) => `me/p${k}`);
    const api = fakeApi({ installs: [names], repos: Object.fromEntries(names.map((n) => [n, { issues: work }])) });
    const { s } = await run({ api, kv, mode: 'live' });
    assert.equal(s.dispatched, 6); assert.ok(!api.calls.some((c) => c.path.includes('/gone')));
    await run({ api: fakeApi({ installs: [names] }), kv, now: later(1) });
    assert.ok(state(kv).known.size < KNOWN_MAX, `${state(kv).known.size}`);
  });
  test('a failed repository listing keeps the saved place', async () => {
    const kv = fakeKv(); await kv.put(CURSOR_KEY, `1:0:1:0 ${JSON.stringify({ c: 0, o: { 100: [3, 0] } })}`);
    const api = fakeApi({ installs: [['o/a']] });
    const f = async (url, init) => (new URL(url).pathname === '/installation/repositories' ? json(500, {}) : api.fetch(url, init));
    await run({ api: { fetch: f, calls: api.calls }, kv });
    assert.equal(state(kv).offsets.get('100')?.[0], 3);
  });
  test('a new project at the 20th place of one installation is found within a fixed number of runs (main needed 4)', async () => {
    for (const [count, limit] of [[2, 4], [5, 10], [10, 14]]) {
      for (const at of [0, Math.floor(count / 2), count - 1]) {
        const big = Array.from({ length: 20 }, (_, k) => `big/r${k}`);
        const installs = Array.from({ length: count - 1 }, (_, k) => [`s${k}/a`]); installs.splice(at, 0, big);
        const repos = Object.fromEntries(installs.flat().map((n) => [n, { workflow: false }]));
        const kv = fakeKv(); let runs = 0; let found = false;
        while (!found && runs < 50) { const api = fakeApi({ installs, repos }); await run({ api, kv, now: later(runs++) }); found = api.calls.some((c) => c.path.startsWith('/repos/big/r19/')); }
        assert.ok(runs <= limit, `${count} installations, big at ${at}: ${runs}`);
      }
    }
  });
  test('a deferred watched project does not stop the ones behind it and keeps the front of the queue', async () => {
    const names = ['a/x', 'b/x', 'b/y'];
    const installs = [['a/x'], ['b/x'], ['b/y'], ...Array.from({ length: 8 }, (_, k) => [`j${k}/e`])];
    const repos = { ...Object.fromEntries(installs.map(([n]) => [n, { workflow: false }])), 'a/x': { issues: work, watch: true }, 'b/x': { issues: work, watch: true }, 'b/y': { issues: work } };
    const kv = fakeKv(); await seed(kv, names);
    const { sink } = await run({ api: fakeApi({ installs, repos }), kv, mode: 'live' });
    assert.deepEqual(served(sink).filter((n) => names.includes(n)), ['a/x', 'b/y']);
    assert.equal([...state(kv).known.keys()][0], 'b/x');
  });
  test('a failed KV read does not overwrite the stored list', async () => {
    const kv = fakeKv(); await seed(kv, ['me/app']); const before = kv.store.get(CURSOR_KEY);
    const get = kv.get.bind(kv); kv.get = async (key) => { if (key === CURSOR_KEY) throw new Error('kv'); return get(key); };
    await run({ api: fakeApi({ installs: [['o/a']] }), kv });
    assert.equal(kv.store.get(CURSOR_KEY), before);
  });
});
