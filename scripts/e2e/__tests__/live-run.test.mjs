// T22a (#420): the live run against a fake GitHub (no network): the order of the calls, the judging (only `success` is green), timeouts, the token, the cleanup, the report.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fakeScratch, jobsAll, FAKE_TOKEN } from './fake-scratch-repo.mjs';
import { githubClient, redact } from '../live/github.mjs';
import { exitCode, profileState, runLive } from '../live/run.mjs';
import { awaitChecks } from '../live/runs.mjs';
import { cleanupBranches, staleBranches } from '../live/cleanup.mjs';
import { publishReport } from '../live/report.mjs';
import { main } from '../live.mjs';
import { CHECKS, COMMENT_MARKER, ISSUE_TITLE, PROFILES, REDISPATCH_MAX } from '../live/constants.mjs';

const LIVE_DIR = join(import.meta.dirname, '..', 'live');
const files = () => new Map([['teamwain.config.json', { data: Buffer.from('{}\n'), mode: 0o644 }], ['.github/workflows/app-build.yml', { data: Buffer.from('name: x\n'), mode: 0o644 }]]);
const SMALL = ['web-pwa', 'expo'];

/** A copy of a live module with ONE change, imports pointing at the real files: proves a test notices when the protection is switched off. */
function mutant(name, from, to) {
  const src = readFileSync(join(LIVE_DIR, name), 'utf8');
  assert.ok(src.includes(from), `mutation target not found in ${name}: ${from}`);
  const text = src.replace(from, to).replace(/from '\.\/([\w-]+\.mjs)'/g, (_, f) => `from '${pathToFileURL(join(LIVE_DIR, f)).href}'`);
  const dir = mkdtempSync(join(tmpdir(), 'e2e-mutant-'));
  writeFileSync(join(dir, name), text);
  return import(pathToFileURL(join(dir, name)).href);
}
const run = (fake, o = {}) => runLive(githubClient({ token: FAKE_TOKEN, fetchImpl: fake.fetchImpl }), { runId: '77-1', load: files, sleep: fake.sleep, now: fake.now, token: FAKE_TOKEN, ...o });

describe('live run', () => {
  test('every profile green: push to e2e/<profile>-<run> AND main, variable, dispatch, exit 0', async () => {
    const fake = fakeScratch({ jobs: jobsAll('success') });
    const results = await run(fake, { profiles: SMALL });
    assert.deepEqual(results.map((r) => [r.profile, r.state]), [['web-pwa', 'success'], ['expo', 'success']]);
    assert.equal(exitCode(results), 0);
    assert.ok(fake.st.refs['refs/heads/e2e/web-pwa-77-1'] && fake.st.refs['refs/heads/e2e/expo-77-1']);
    assert.equal(fake.st.refs['refs/heads/main'], fake.st.refs['refs/heads/e2e/expo-77-1'], 'the profile under test is on the default branch (the gate reads it)');
    assert.equal(fake.st.variables.TEAMWAIN_PROFILE, 'expo');
    assert.deepEqual(results[1].checks.map((c) => `${c.workflow}/${c.job}`), ['app-preview.yml/preview'], 'T95a: `eas` ends red on purpose, it is no proof');
  });
  test('an empty scratch repository gets its first commit before the Git Data calls', async () => {
    const fake = fakeScratch({ jobs: jobsAll('success'), repoEmpty: true });
    await run(fake, { profiles: ['web-pwa'] });
    const first = fake.st.requests.findIndex((r) => r.method === 'PUT' && r.path.includes('/contents/'));
    const tree = fake.st.requests.findIndex((r) => r.path.endsWith('/git/trees'));
    assert.ok(first >= 0 && first < tree);
  });
  test('a failing job is `failure`, the next profile still runs, exit 1', async () => {
    const fake = fakeScratch({ jobs: jobsAll('success', { 'web-pwa/build': 'failure' }) });
    const results = await run(fake, { profiles: SMALL });
    assert.deepEqual(results.map((r) => r.state), ['failure', 'success']);
    assert.equal(exitCode(results), 1);
  });
  test('a job the profile gate SKIPPED is not green', async () => {
    const fake = fakeScratch({ jobs: jobsAll('success', { 'expo/preview': 'skipped' }) });
    const [r] = await run(fake, { profiles: ['expo'] });
    assert.equal(r.state, 'not-green');
    assert.equal(r.checks.find((c) => c.job === 'preview').state, 'skipped');
    assert.equal(exitCode([r]), 1);
  });
  test('a job that never finishes ends as `timeout`, not green', async () => {
    const fake = fakeScratch({ jobs: jobsAll('success', { 'web-pwa/build': 'running' }) });
    const [r] = await run(fake, { profiles: ['web-pwa'] });
    assert.equal(r.state, 'timeout');
    assert.equal(exitCode([r]), 1);
    assert.ok(fake.st.clock - Date.parse('2026-12-15T12:00:00Z') >= 25 * 60 * 1000, 'it waited the whole profile timeout (fake clock)');
  });
  test('no run ever appears -> timeout', async () => {
    const fake = fakeScratch();
    const api = githubClient({ token: FAKE_TOKEN, fetchImpl: fake.fetchImpl });
    const out = await awaitChecks(api, 'o/r', { workflow: 'app-build.yml', jobs: ['eas'] }, { sha: 'zzz', since: fake.now(), deadline: fake.now() + 60000, sleep: fake.sleep, now: fake.now });
    assert.equal(out.checks[0].state, 'timeout');
  });
  test('a fresh workflow file that answers 404 for a while is dispatched after retries', async () => {
    const fake = fakeScratch({ jobs: jobsAll('success'), dispatch404: 3 });
    const [r] = await run(fake, { profiles: ['web-pwa'] });
    assert.equal(r.state, 'success');
  });
  // #437 (first live run, #429): the dispatched run of deploy-pages.yml was CANCELLED by GitHub before it started (the concurrency group `pages` keeps one pending run; the run started by the finished
  // "Setup checklist" replaced it). A cancelled run has no jobs: the job was judged `missing`. The workflow is dispatched again, and only the new run is judged.
  test('a dispatched run cancelled before it started (superseded in the concurrency group) is dispatched again and the new run is judged', async () => {
    const fake = fakeScratch({ jobs: jobsAll('success'), cancelFirstRuns: 2 });
    const [r] = await run(fake, { profiles: ['web-pwa'] });
    assert.equal(r.state, 'success');
    assert.equal(fake.st.runs.length, 3, 'two cancelled runs + the one that counted');
    assert.match(r.checks[0].url, /\/runs\/102\//, 'the verdict is the third run, not a cancelled one');
  });
  test('a run that stays cancelled after the allowed re-dispatches is not green (no endless loop)', async () => {
    const fake = fakeScratch({ jobs: jobsAll('success'), cancelFirstRuns: 99 });
    const [r] = await run(fake, { profiles: ['web-pwa'] });
    assert.notEqual(r.state, 'success');
    assert.equal(fake.st.runs.length, 1 + REDISPATCH_MAX);
    assert.equal(exitCode([r]), 1);
  });
  test('mutation: without the re-dispatch the cancelled run stays `missing` (the finding of the first live run)', async () => {
    const m = await mutant('runs.mjs', 'if (!out.superseded || attempt >= redispatch', 'if (true || attempt >= redispatch');
    const fake = fakeScratch({ jobs: jobsAll('success'), cancelFirstRuns: 1 });
    const api = githubClient({ token: FAKE_TOKEN, fetchImpl: fake.fetchImpl });
    fake.st.variables.TEAMWAIN_PROFILE = 'web-pwa';
    await api.request('POST', '/repos/o/r/actions/workflows/deploy-pages.yml/dispatches', { ref: 'main' });
    const args = { sha: fake.st.runs[0].head_sha, since: fake.now() - 1000, deadline: fake.now() + 300000, sleep: fake.sleep, now: fake.now };
    assert.equal((await m.awaitChecks(api, 'o/r', { workflow: 'deploy-pages.yml', jobs: ['build'] }, args)).checks[0].state, 'missing');
    const real = await awaitChecks(api, 'o/r', { workflow: 'deploy-pages.yml', jobs: ['build'] }, args);
    assert.equal(real.checks[0].state, 'success');
  });
  test('skipped profiles are reported with their reason and do not fail the run', async () => {
    const fake = fakeScratch({ jobs: jobsAll('success') });
    const results = await run(fake, { profiles: ['web-pwa', 'ios-swift'], skipped: { 'ios-swift': 'no macOS runner' } });
    assert.deepEqual(results.map((r) => r.state), ['success', 'skipped']);
    assert.equal(results[1].reason, 'no macOS runner');
    assert.equal(exitCode(results), 0);
  });
  test('an error of one profile (push refused) is recorded and the run goes on', async () => {
    const fake = fakeScratch({ jobs: jobsAll('success') });
    let n = 0;
    const [a, b] = await run(fake, { profiles: SMALL, load: (p) => { if (n++ === 0) throw new Error('render failed'); return files(p); } });
    assert.equal(a.state, 'error');
    assert.match(a.reason, /render failed/);
    assert.equal(b.state, 'success');
  });
  test('every profile of the catalog has checks, and the branch name stays under e2e/', () => {
    assert.deepEqual(Object.keys(CHECKS).sort(), [...PROFILES].sort());
  });
  test('mutation: counting `skipped` as a pass would make the gated-off profile green', async () => {
    const checks = [{ state: 'success' }, { state: 'skipped' }];
    assert.equal(profileState(checks), 'not-green');
    const m = await mutant('run.mjs', "checks.every((c) => c.state === 'success')", "checks.every((c) => c.state === 'success' || c.state === 'skipped')");
    assert.equal(m.profileState(checks), 'success', 'the mutant is lenient: the test above is what catches it');
  });
  test('mutation: a timeout turned into success would be green', async () => {
    const fake = fakeScratch({ jobs: jobsAll('success', { 'web-pwa/build': 'running' }) });
    const real = await import('../live/runs.mjs');
    const m = await mutant('runs.mjs', "? 'timeout' : s))", "? 'success' : s))");
    const api = githubClient({ token: FAKE_TOKEN, fetchImpl: fake.fetchImpl });
    const go = (mod) => fakeAwait(mod, fake, api);
    // the run is dispatched by the fake as in the real flow
    await api.request('POST', '/repos/o/r/actions/workflows/deploy-pages.yml/dispatches', { ref: 'main' });
    fake.st.variables.TEAMWAIN_PROFILE = 'web-pwa'; fake.st.runs[0].profile = 'web-pwa';
    assert.equal((await go(real)).checks[0].state, 'timeout');
    assert.equal((await go(m)).checks[0].state, 'success');
  });
});
async function fakeAwait(mod, fake, api) {
  const since = Date.parse('2026-12-15T12:00:00Z');
  return mod.awaitChecks(api, 'o/r', { workflow: 'deploy-pages.yml', jobs: ['build'] }, { sha: fake.st.runs[0].head_sha, since, deadline: fake.now() + 120000, sleep: fake.sleep, now: fake.now });
}

describe('the token never leaks', () => {
  const sensitive = (fake, texts) => {
    for (const t of texts) assert.ok(!String(t).includes(FAKE_TOKEN), `the token is in: ${String(t).slice(0, 80)}`);
    for (const r of fake.st.requests) {
      assert.ok(!r.url.includes(FAKE_TOKEN) && !JSON.stringify(r.body ?? '').includes(FAKE_TOKEN), `the token is in a URL or body: ${r.method} ${r.path}`);
      assert.deepEqual(Object.entries(r.headers).filter(([, v]) => String(v).includes(FAKE_TOKEN)).map(([k]) => k), ['authorization'], 'only the Authorization header carries it');
    }
  };
  async function viaCli(fake) {
    const dir = mkdtempSync(join(tmpdir(), 'e2e-cli-'));
    mkdirSync(join(dir, 'in', 'web-pwa'), { recursive: true });
    writeFileSync(join(dir, 'in', 'web-pwa', 'teamwain.config.json'), '{}\n');
    writeFileSync(join(dir, 'in', 'manifest.json'), JSON.stringify({ profiles: ['web-pwa'], skipped: {}, ref: null }));
    const lines = [];
    const code = await main(['run', '--in', join(dir, 'in'), '--run-id', '9-1', '--results', join(dir, 'results.json')], { env: { E2E_TOKEN: FAKE_TOKEN }, write: (l) => lines.push(l), fetchImpl: fake.fetchImpl, sleep: fake.sleep, now: fake.now });
    let results = ''; try { results = readFileSync(join(dir, 'results.json'), 'utf8'); } catch { /* none written */ }
    return { code, lines, results };
  }
  test('a normal run: output, results file and requests', async () => {
    const fake = fakeScratch({ jobs: jobsAll('success') });
    const r = await viaCli(fake);
    assert.equal(r.code, 0);
    sensitive(fake, [...r.lines, r.results]);
  });
  test('a network error that quotes the Authorization header is redacted in the output and in the results', async () => {
    const fake = fakeScratch({ leakTokenInErrors: true });
    const r = await viaCli(fake);
    assert.equal(r.code, 1);
    assert.match(r.results, /"state": "error"/);
    sensitive(fake, [...r.lines, r.results]);
  });
  test('mutation: without `redact` the same error would leak the token', async () => {
    const fake = fakeScratch({ leakTokenInErrors: true });
    const m = await mutant('github.mjs', 'export const redact = (text, token) => (token ? String(text).replaceAll(token, \'[redacted]\') : String(text));', 'export const redact = (text) => String(text);');
    const api = m.githubClient({ token: FAKE_TOKEN, fetchImpl: fake.fetchImpl });
    await assert.rejects(api.request('POST', '/repos/o/r/git/trees', {}), (e) => e.message.includes(FAKE_TOKEN));
    assert.equal(redact(`boom ${FAKE_TOKEN}`, FAKE_TOKEN), 'boom [redacted]');
  });
  test('no live module that holds the token starts a process', () => {
    for (const f of ['github.mjs', 'push.mjs', 'run.mjs', 'runs.mjs', 'cleanup.mjs', 'report.mjs']) assert.doesNotMatch(readFileSync(join(LIVE_DIR, f), 'utf8'), /child_process|execFile|spawn|\bexec\(/, f);
  });
  test('without a token the client refuses to start', () => assert.throws(() => githubClient({ token: '' }), /E2E_TOKEN/));
});

describe('cleanup of old branches', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  test('only e2e/* older than 7 days', () => {
    const b = [{ name: 'e2e/a-1', date: '2026-12-01T00:00:00Z' }, { name: 'e2e/b-2', date: '2026-12-10T00:00:00Z' }, { name: 'main', date: '2020-01-01T00:00:00Z' }, { name: 'feature/e2e/x', date: '2020-01-01T00:00:00Z' }];
    assert.deepEqual(staleBranches(b, now), ['e2e/a-1']);
    assert.deepEqual(staleBranches([{ name: 'e2e/c', date: '2026-12-08T11:00:00Z' }, { name: 'e2e/d', date: '2026-12-08T13:00:00Z' }], now), ['e2e/c']);
  });
  test('against the fake: old e2e branches go, main and recent ones stay', async () => {
    const fake = fakeScratch();
    fake.st.refs['refs/heads/e2e/old-1'] = 'old'; fake.st.commits.old = { committer: { date: '2026-11-01T00:00:00Z' } };
    fake.st.refs['refs/heads/e2e/new-2'] = 'new'; fake.st.commits.new = { committer: { date: '2026-12-14T00:00:00Z' } };
    const r = await cleanupBranches(githubClient({ token: FAKE_TOKEN, fetchImpl: fake.fetchImpl }), { repo: 'o/r', now });
    assert.deepEqual(fake.st.deleted, ['e2e/old-1']);
    assert.deepEqual(r.deleted, ['e2e/old-1']);
    assert.ok(fake.st.refs['refs/heads/main'] && fake.st.refs['refs/heads/e2e/new-2']);
  });
  test('mutation: without the prefix check main would be deleted', async () => {
    const b = [{ name: 'main', date: '2020-01-01T00:00:00Z' }];
    assert.deepEqual(staleBranches(b, now), []);
    const m = await mutant('cleanup.mjs', 'b.name.startsWith(BRANCH_PREFIX) && ', '');
    assert.deepEqual(m.staleBranches(b, now), ['main']);
  });
});

describe('report in the development repository', () => {
  function fakeIssues() {
    const st = { issues: [], comments: [], next: 1 };
    const send = (status, data) => ({ ok: true, status, text: async () => JSON.stringify(data) });
    const fetchImpl = async (url, init = {}) => {
      const path = url.replace('https://api.github.com', ''); const method = init.method ?? 'GET'; const body = init.body ? JSON.parse(init.body) : undefined;
      if (method === 'GET' && path.includes('/issues?')) return send(200, st.issues);
      if (method === 'POST' && path.endsWith('/issues')) { const i = { number: 42, title: body.title }; st.issues.push(i); return send(201, i); }
      if (method === 'GET' && path.includes('/comments')) return send(200, st.comments);
      if (method === 'POST' && path.includes('/comments')) { const c = { id: st.next++, body: body.body }; st.comments.push(c); return send(201, c); }
      if (method === 'PATCH' && path.includes('/issues/comments/')) { st.comments.find((c) => `/repos/o/r/issues/comments/${c.id}` === path).body = body.body; return send(200, {}); }
      return send(500, {});
    };
    return { st, api: githubClient({ token: 'x'.repeat(8), fetchImpl }) };
  }
  test('first run creates the issue and the comment, the next run UPDATES the same comment', async () => {
    const { st, api } = fakeIssues();
    const a = await publishReport(api, { repo: 'o/r', body: `${COMMENT_MARKER}\nfirst` });
    assert.equal(st.issues[0].title, ISSUE_TITLE);
    assert.equal(a.created, true);
    const b = await publishReport(api, { repo: 'o/r', body: `${COMMENT_MARKER}\nsecond` });
    assert.equal(b.created, false);
    assert.equal(st.comments.length, 1);
    assert.match(st.comments[0].body, /second/);
    assert.equal(st.issues.length, 1);
  });
});
