// T22c (#453): the beginner scenario against a fake GitHub (no network): the order (push -> issue -> bootstrap -> build), the judging, the clock, the token, the report, the render, the workflow.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { parseIssueForm } from '#core/setup/issue-form.mjs';
import { templateFiles } from '#core/template/build.mjs';
import { liveProfilesOf } from '../../release/plan.mjs';
import { fakeScratch, FAKE_TOKEN } from './fake-scratch-repo.mjs';
import { githubClient } from '../live/github.mjs';
import { runBeginner, startIssue } from '../live/beginner.mjs';
import { exitCode } from '../live/run.mjs';
import { publishReport } from '../live/report.mjs';
import { buildBeginnerTable, buildTable } from '../live/table.mjs';
import { BEGINNER_COMMENT_MARKER, BEGINNER_QUIET_MS, BEGINNER_QUIET_SETTLE_MS, BEGINNER_TIMEOUT_MS, COMMENT_MARKER } from '../live/constants.mjs';
import { main } from '../live.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const LIVE_DIR = join(import.meta.dirname, '..', 'live');
const files = () => new Map([['.github/workflows/teamwain-bootstrap.yml', { data: Buffer.from('name: x\n'), mode: 0o644 }]]);
/** Conclusions per workflow of the beginner scenario (the fake judges by workflow, the profile variable is gone). */
const jobs = (over = {}) => (_profile, workflow) => ({ 'teamwain-bootstrap.yml': { bootstrap: over.bootstrap ?? 'success' }, 'deploy-pages.yml': { build: over.build ?? 'success', deploy: 'skipped' } }[workflow] ?? {});
/** The jobs are `running` for the first `n` looks at each workflow (a real run takes minutes): the poll waits move the fake clock. */
const slow = (n, fn) => { const seen = {}; return (p, w) => { seen[w] = (seen[w] ?? 0) + 1; return seen[w] <= n ? Object.fromEntries(Object.keys(fn(p, w)).map((k) => [k, 'running'])) : fn(p, w); }; };
const go = (fake, o = {}) => runBeginner(githubClient({ token: FAKE_TOKEN, fetchImpl: fake.fetchImpl }), { files: files(), runId: '88-1', sleep: fake.sleep, now: fake.now, token: FAKE_TOKEN, ...o });
const paths = (fake) => fake.st.requests.map((r) => `${r.method} ${r.path.replace(/^\/repos\/[^/]+\/[^/]+/, '')}`);

/** A copy of beginner.mjs with ONE change; `#core/` and `./` imports point at the real files (a test must notice when the protection is switched off). */
async function mutant(from, to) {
  const src = readFileSync(join(LIVE_DIR, 'beginner.mjs'), 'utf8');
  assert.ok(src.includes(from), `mutation target not found: ${from}`);
  const text = src.replace(from, to)
    .replace(/from '#core\/([\w./-]+)'/g, (_, f) => `from '${pathToFileURL(join(ROOT, 'core', f)).href}'`)
    .replace(/from '\.\/([\w-]+\.mjs)'/g, (_, f) => `from '${pathToFileURL(join(LIVE_DIR, f)).href}'`);
  const dir = mkdtempSync(join(tmpdir(), 'e2e-beginner-mutant-'));
  writeFileSync(join(dir, 'beginner.mjs'), text);
  return import(pathToFileURL(join(dir, 'beginner.mjs')).href);
}

describe('beginner scenario', () => {
  test('green: push -> variable gone -> form issue -> bootstrap -> build on the commit the bootstrap made; the clock runs from the push', async () => {
    const fake = fakeScratch({ jobs: slow(4, jobs()) });
    fake.st.variables.TEAMWAIN_PROFILE = 'expo'; // left by an earlier profile run
    const t0 = fake.now();
    const r = await go(fake);
    assert.equal(r.state, 'success');
    assert.equal(r.profile, 'beginner');
    assert.deepEqual(r.checks.map((c) => `${c.workflow}/${c.job}/${c.state}`), ['(first push)/quiet/success', 'teamwain-bootstrap.yml/bootstrap/success', 'deploy-pages.yml/build/success']);
    assert.ok(fake.st.refs['refs/heads/e2e/beginner-88-1']);
    assert.ok(!('TEAMWAIN_PROFILE' in fake.st.variables), 'a real beginner has no profile variable (the gate reads the config)');
    const order = paths(fake);
    const at = (needle) => order.findIndex((p) => p.includes(needle));
    assert.ok(at('/git/commits') < at('DELETE /actions/variables/TEAMWAIN_PROFILE') && at('DELETE /actions/variables') < at('POST /issues') && at('POST /issues') < at('/dispatches'), order.join('\n'));
    assert.equal(r.minutes, Math.round((fake.now() - t0) / 6000) / 10, 'minutes = the fake clock from the push to the end of the build, one decimal');
    assert.ok(r.minutes > 0);
    assert.notEqual(r.sha, fake.st.runs[0].head_sha, 'the build is judged on the commit AFTER the bootstrap, not on the pushed one');
    assert.equal(r.sha, fake.st.runs[1].head_sha);
    assert.equal(fake.st.issues[0].state, 'closed', 'the start issue is closed afterwards');
    assert.equal(exitCode([r]), 0);
  });
  test('T28a: a repository fresh from the template is quiet - a red run or a new issue right after the first push fails the scenario before the form is even opened', async () => {
    const red = fakeScratch({ jobs: jobs(), firstPush: { runs: [{ name: 'Default branch watcher (check:full after every merge)', conclusion: 'failure' }], issues: [{ title: 'master-red: the default branch is red' }] } });
    const r = await go(red);
    assert.equal(r.state, 'failure');
    assert.match(r.reason, /red run "Default branch watcher/);
    assert.match(r.reason, /a new issue "master-red/);
    assert.equal(r.checks[0].job, 'quiet');
    assert.equal(r.checks[0].state, 'failure');
    assert.ok(!red.st.requests.some((q) => q.method === 'POST' && q.path.endsWith('/issues')), 'the start form is never opened after a noisy first push');
    // a red run alone, an issue alone: each one is enough
    assert.equal((await go(fakeScratch({ jobs: jobs(), firstPush: { runs: [{ name: 'Setup checklist', conclusion: 'failure' }] } }))).state, 'failure');
    assert.equal((await go(fakeScratch({ jobs: jobs(), firstPush: { issues: [{ title: 'anything' }] } }))).state, 'failure');
    // not red: cancelled / skipped / success runs and a pull request do not count
    const calm = fakeScratch({ jobs: jobs(), firstPush: { runs: [{ name: 'a', conclusion: 'success' }, { name: 'b', conclusion: 'skipped' }, { name: 'c', conclusion: 'cancelled' }], issues: [{ title: 'a PR', pull_request: {} }] } });
    assert.equal((await go(calm)).state, 'success');
  });
  test('T28a: the quiet window is 3 minutes when nothing runs, and ends after a minute once the runs are finished and nothing new came', async () => {
    const quietFor = async (firstPush) => {
      const fake = fakeScratch({ jobs: jobs(), firstPush });
      const t0 = fake.now();
      let formAt = null;
      const orig = fake.fetchImpl;
      const spy = async (u, i) => { if (i?.method === 'POST' && u.endsWith('/issues') && formAt === null) formAt = fake.now(); return orig(u, i); };
      await runBeginner(githubClient({ token: FAKE_TOKEN, fetchImpl: spy }), { files: files(), runId: '6', sleep: fake.sleep, now: fake.now, token: FAKE_TOKEN });
      return formAt - t0;
    };
    const nothing = await quietFor({});
    assert.ok(nothing >= BEGINNER_QUIET_MS && nothing < BEGINNER_QUIET_MS + 60000, `waited ${nothing} ms with no run at all`);
    const finished = await quietFor({ runs: [{ name: 'a', conclusion: 'success' }] });
    assert.ok(finished >= BEGINNER_QUIET_SETTLE_MS && finished < BEGINNER_QUIET_MS, `waited ${finished} ms for finished quiet runs`);
    const busy = await quietFor({ runs: [{ name: 'a', status: 'in_progress', conclusion: null }] });
    assert.ok(busy >= BEGINNER_QUIET_MS, `a run that is still going keeps the window open (${busy} ms)`);
  });
  test('mutation: without the quiet check a noisy first push goes on to the form (the test above catches it)', async () => {
    const m = await mutant("if (quiet.state !== 'success') {", "if (false) {");
    const noisy = fakeScratch({ jobs: jobs(), firstPush: { runs: [{ name: 'x', conclusion: 'failure' }] } });
    await m.runBeginner(githubClient({ token: FAKE_TOKEN, fetchImpl: noisy.fetchImpl }), { files: files(), runId: '5', sleep: noisy.sleep, now: noisy.now, token: FAKE_TOKEN, timeoutMs: 10 * 60 * 1000 });
    assert.ok(noisy.st.requests.some((q) => q.method === 'POST' && q.path.endsWith('/issues')), 'the mutant opens the form although the repository was noisy');
  });
  test('the start issue is what the form of the template renders: the real parser reads it without an error', () => {
    const { title, body } = startIssue();
    assert.ok(title.startsWith('[teamwain:start]'), 'the title prefix starts the bootstrap (a new repository has no labels)');
    const parsed = parseIssueForm(body);
    assert.deepEqual(parsed.errors, []);
    assert.deepEqual(parsed.answers, { projectLanguage: 'en', trialIssue: 'ne', design: 'none' });
    assert.equal(parsed.advisor, '', 'no advisor block: the default profile web-pwa');
  });
  test('bootstrap failed -> failure, the build is never started', async () => {
    const fake = fakeScratch({ jobs: jobs({ bootstrap: 'failure' }) });
    const r = await go(fake);
    assert.equal(r.state, 'failure');
    assert.equal(fake.st.requests.filter((q) => q.path.endsWith('/dispatches')).length, 0);
    assert.equal(exitCode([r]), 1);
  });
  test('bootstrap skipped (the workflow did not run its job) is not green', async () => {
    const r = await go(fakeScratch({ jobs: jobs({ bootstrap: 'skipped' }) }));
    assert.equal(r.state, 'not-green');
  });
  test('build failed / skipped -> not green, the verdict names the step', async () => {
    const bad = await go(fakeScratch({ jobs: jobs({ build: 'failure' }) }));
    assert.equal(bad.state, 'failure');
    assert.equal(bad.checks.at(-1).state, 'failure');
    assert.equal((await go(fakeScratch({ jobs: jobs({ build: 'skipped' }) }))).state, 'not-green');
  });
  test('a build that never finishes ends as `timeout` after the time limit (the clock is measured)', async () => {
    const fake = fakeScratch({ jobs: jobs({ build: 'running' }) });
    const r = await go(fake, { timeoutMs: 10 * 60 * 1000 });
    assert.equal(r.state, 'timeout');
    assert.ok(r.minutes >= 10 && r.minutes < 12, `minutes=${r.minutes}`);
    assert.equal(exitCode([r]), 1);
  });
  test('the bootstrap run never appears -> timeout; the default limit is 30 minutes', async () => {
    const fake = fakeScratch({ jobs: jobs() });
    const orig = fake.fetchImpl;
    const noBootstrap = async (url, init) => ((init?.method === 'POST' && url.endsWith('/issues')) ? { ok: true, status: 201, text: async () => '{"number":1}' } : orig(url, init));
    const r = await runBeginner(githubClient({ token: FAKE_TOKEN, fetchImpl: noBootstrap }), { files: files(), runId: '1', sleep: fake.sleep, now: fake.now, token: FAKE_TOKEN });
    assert.equal(r.state, 'timeout');
    assert.equal(BEGINNER_TIMEOUT_MS, 30 * 60 * 1000);
    assert.ok(r.minutes >= 30);
  });
  test('an error (the push is refused) is a result, never a throw, and carries no token', async () => {
    const fake = fakeScratch({ leakTokenInErrors: true });
    const r = await go(fake);
    assert.equal(r.state, 'error');
    assert.ok(!JSON.stringify(r).includes(FAKE_TOKEN));
    assert.ok(!fake.st.requests.some((q) => q.url.includes(FAKE_TOKEN) || JSON.stringify(q.body ?? '').includes(FAKE_TOKEN)));
    assert.equal(fake.st.issues.length, 0, 'nothing was opened after the failed push');
  });
  test('only the run of the bootstrap EVENT counts: a manual run of the same workflow is not taken for it', async () => {
    const fake = fakeScratch({ jobs: jobs({ bootstrap: 'failure' }) });
    const orig = fake.fetchImpl;
    // the bootstrap would be green, but only as a dispatched run (the wrong event): the scenario must not judge it
    const r = await runBeginner(githubClient({ token: FAKE_TOKEN, fetchImpl: async (u, i) => { const out = await orig(u, i); if (i?.method === 'POST' && u.endsWith('/issues')) fake.st.runs[0].event = 'workflow_dispatch'; return out; } }), { files: files(), runId: '2', sleep: fake.sleep, now: fake.now, token: FAKE_TOKEN, timeoutMs: 120000 });
    assert.equal(r.state, 'timeout');
  });
  test('mutation: judging the build on the PUSHED commit (not the one after the bootstrap) finds no run', async () => {
    const m = await mutant('{ sha: head, since, deadline', '{ sha, since, deadline');
    const fake = fakeScratch({ jobs: jobs() });
    const r = await m.runBeginner(githubClient({ token: FAKE_TOKEN, fetchImpl: fake.fetchImpl }), { files: files(), runId: '3', sleep: fake.sleep, now: fake.now, token: FAKE_TOKEN, timeoutMs: 10 * 60 * 1000 });
    assert.equal(r.state, 'timeout', 'the mutant waits for a run on a commit nobody built');
    assert.equal((await go(fakeScratch({ jobs: jobs() }))).state, 'success');
  });
  test('mutation: going on after a red bootstrap would start the build (the test above catches it)', async () => {
    const m = await mutant("if (profileState(checks) !== 'success') return", "if (false) return");
    const fake = fakeScratch({ jobs: jobs({ bootstrap: 'failure' }) });
    await m.runBeginner(githubClient({ token: FAKE_TOKEN, fetchImpl: fake.fetchImpl }), { files: files(), runId: '4', sleep: fake.sleep, now: fake.now, token: FAKE_TOKEN, timeoutMs: 10 * 60 * 1000 });
    assert.ok(fake.st.requests.some((q) => q.path.endsWith('/dispatches')), 'the mutant dispatches the build after a red bootstrap');
  });
});

describe('beginner report', () => {
  const green = { profile: 'beginner', state: 'success', minutes: 7.46, checks: [{ workflow: 'teamwain-bootstrap.yml', job: 'bootstrap', state: 'success', url: 'https://x/1' }, { workflow: 'deploy-pages.yml', job: 'build', state: 'success', url: 'https://x/2' }] };
  test('the row says `beginner: install → preview, X min`; a red run says what and how long', () => {
    const t = buildBeginnerTable({ ...green, minutes: 7.5 }, { when: new Date('2026-12-16T10:00:00Z') });
    assert.match(t, /✅ beginner: install → preview, 7\.5 min/);
    assert.ok(t.startsWith(BEGINNER_COMMENT_MARKER));
    assert.match(t, /Without AI/);
    const red = buildBeginnerTable({ ...green, state: 'timeout', minutes: 30, checks: [{ ...green.checks[0], state: 'timeout' }] });
    assert.match(red, /❌ beginner: timeout, after 30\.0 min/);
    assert.doesNotMatch(red, /install → preview/);
  });
  test('its own comment: the table of the profiles is never overwritten', async () => {
    const st = { comments: [{ id: 1, body: `${COMMENT_MARKER}\nprofiles` }], next: 2 };
    const send = (status, data) => ({ ok: true, status, text: async () => JSON.stringify(data) });
    const api = githubClient({ token: 'x'.repeat(8), fetchImpl: async (url, init = {}) => {
      const path = url.replace('https://api.github.com', ''); const method = init.method ?? 'GET'; const body = init.body ? JSON.parse(init.body) : undefined;
      if (method === 'GET' && path.includes('/issues?')) return send(200, [{ number: 5, title: 'Živý test' }]);
      if (method === 'GET' && path.includes('/comments')) return send(200, st.comments);
      if (method === 'POST' && path.includes('/comments')) { const c = { id: st.next++, body: body.body }; st.comments.push(c); return send(201, c); }
      if (method === 'PATCH') { st.comments.find((c) => path.endsWith(`/${c.id}`)).body = body.body; return send(200, {}); }
      return send(500, {});
    } });
    const a = await publishReport(api, { repo: 'o/r', body: buildBeginnerTable(green), marker: BEGINNER_COMMENT_MARKER });
    assert.equal(a.created, true);
    const b = await publishReport(api, { repo: 'o/r', body: buildBeginnerTable({ ...green, minutes: 9 }), marker: BEGINNER_COMMENT_MARKER });
    assert.equal(b.created, false);
    assert.equal(st.comments.length, 2);
    assert.match(st.comments[0].body, /profiles/);
    assert.match(st.comments[1].body, /9\.0 min/);
    assert.notEqual(buildTable([]).split('\n')[0], buildBeginnerTable(green).split('\n')[0]);
  });
});

describe('beginner via the command line', () => {
  const tmp = () => mkdtempSync(join(tmpdir(), 'e2e-beginner-cli-'));
  test('render --scenario beginner writes exactly the template of `template build` and a manifest; no config (the bootstrap writes it)', async () => {
    const out = tmp(); const lines = [];
    assert.equal(await main(['render', '--scenario', 'beginner', '--out', out], { env: {}, write: (l) => lines.push(l) }), 0);
    const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
    assert.deepEqual([manifest.scenario, manifest.profiles], ['beginner', ['beginner']]);
    const expected = templateFiles({ lang: 'en' }).files;
    const walk = (d, b = d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name), b) : [join(d, e.name).slice(b.length + 1)]));
    assert.deepEqual(walk(join(out, 'beginner')).sort(), [...expected.keys()].sort());
    assert.ok(!existsSync(join(out, 'beginner', 'teamwain.config.json')));
    assert.equal(readFileSync(join(out, 'beginner', '.github/workflows/teamwain-bootstrap.yml'), 'utf8'), expected.get('.github/workflows/teamwain-bootstrap.yml').text);
  });
  test('an unknown scenario is a bad input (exit 2)', async () => {
    const lines = [];
    assert.equal(await main(['render', '--scenario', 'nope', '--out', tmp()], { env: {}, write: (l) => lines.push(l) }), 2);
    assert.match(lines[0], /--scenario must be one of/);
  });
  test('render -> run -> report: results file, exit code, the issue comment with its own marker; the token appears nowhere', async () => {
    const dir = tmp(); const out = []; const rendered = join(dir, 'in');
    await main(['render', '--scenario', 'beginner', '--out', rendered], { env: {}, write: () => {} });
    const fake = fakeScratch({ jobs: jobs() });
    const code = await main(['run', '--in', rendered, '--run-id', '5-1', '--results', join(dir, 'res.json')], { env: { E2E_TOKEN: FAKE_TOKEN }, write: (l) => out.push(l), fetchImpl: fake.fetchImpl, sleep: fake.sleep, now: fake.now });
    assert.equal(code, 0);
    const res = JSON.parse(readFileSync(join(dir, 'res.json'), 'utf8'));
    assert.equal(res.scenario, 'beginner');
    assert.equal(res.results[0].state, 'success');
    assert.ok(fake.st.refs['refs/heads/e2e/beginner-5-1']);
    for (const t of [...out, JSON.stringify(res)]) assert.ok(!t.includes(FAKE_TOKEN));
    const posted = [];
    const api = async (url, init = {}) => {
      const path = url.replace('https://api.github.com', ''); const method = init.method ?? 'GET';
      const send = (d) => ({ ok: true, status: 200, text: async () => JSON.stringify(d) });
      if (method === 'GET' && path.includes('/issues?')) return send([{ number: 1, title: 'Živý test' }]);
      if (method === 'GET') return send([]);
      posted.push(JSON.parse(init.body).body); return send({ id: 7 });
    };
    assert.equal(await main(['report', '--results', join(dir, 'res.json')], { env: { GITHUB_TOKEN: 'ghs_x12345678', GITHUB_REPOSITORY: 'o/r' }, write: () => {}, fetchImpl: api }), 0);
    assert.ok(posted[0].startsWith(BEGINNER_COMMENT_MARKER));
    assert.match(posted[0], /beginner: install → preview, \d+\.\d min/);
  });
  test('a red beginner run exits 1', async () => {
    const dir = tmp(); const rendered = join(dir, 'in');
    await main(['render', '--scenario', 'beginner', '--out', rendered], { env: {}, write: () => {} });
    const fake = fakeScratch({ jobs: jobs({ build: 'failure' }) });
    assert.equal(await main(['run', '--in', rendered, '--run-id', '6-1', '--results', join(dir, 'res.json')], { env: { E2E_TOKEN: FAKE_TOKEN }, write: () => {}, fetchImpl: fake.fetchImpl, sleep: fake.sleep, now: fake.now }), 1);
  });
  test('beginner.mjs starts no process (it holds the token)', () => assert.doesNotMatch(readFileSync(join(LIVE_DIR, 'beginner.mjs'), 'utf8'), /child_process|execFile|spawn|\bexec\(/));
});

describe('workflow e2e-live.yml: scenario input (T22c)', () => {
  const text = readFileSync(join(ROOT, '.github', 'workflows', 'e2e-live.yml'), 'utf8');
  const doc = parse(text);
  test('the run name of the beginner is NOT a run of all profiles (publish-public ignores it), the profile name stays as it was', () => {
    assert.match(doc['run-name'], /\(inputs\.scenario == 'beginner' \|\| inputs\.scenario == 'skipped-gate'\) && inputs\.scenario \|\| format\('profiles=\{0\}', inputs\.profiles \|\| 'changed'\)/);
    assert.equal(liveProfilesOf('E2E · Live · beginner'), null);
    assert.equal(liveProfilesOf('E2E · Live · skipped-gate'), null, 'T30: the skipped-gate scenario is not a run of all profiles either');
    assert.equal(liveProfilesOf('E2E · Live · profiles=all'), 'all');
  });
  test('the input exists for a hand run and for a call, defaults to the profiles, and reaches the render step through env (never into the command text)', () => {
    assert.equal(doc.on.workflow_dispatch.inputs.scenario.default, 'profiles');
    assert.deepEqual(doc.on.workflow_dispatch.inputs.scenario.options, ['profiles', 'beginner', 'skipped-gate']);
    assert.equal(doc.on.workflow_call.inputs.scenario.default, 'profiles');
    const render = doc.jobs.live.steps.find((s) => s.name?.startsWith('Render'));
    assert.equal(render.env.SCENARIO, '${{ inputs.scenario }}');
    assert.ok(!/\$\{\{/.test(render.run), 'no expression in the shell text');
    assert.match(render.run, /--scenario "\$\{SCENARIO:-profiles\}"/);
  });
});
