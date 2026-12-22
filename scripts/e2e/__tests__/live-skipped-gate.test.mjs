// T30 (#482): the scenario `skipped-gate` against a fake GitHub (no network): the probe workflow, the order of the calls (push -> ruleset -> PR -> variable -> second commit), the judging, the cleanup (ruleset, PR, variable),
// "no right to make a ruleset" = skipped (not red), nothing outside the scratch repository, the token, the table and the command line.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { fakeScratch, FAKE_TOKEN } from './fake-scratch-repo.mjs';
import { githubClient } from '../live/github.mjs';
import { buildProbeWorkflow, judgePhase, renderSkippedGate, rulesetBody, runSkippedGate } from '../live/skipped-gate.mjs';
import { cleanupRulesets } from '../live/cleanup.mjs';
import { exitCode } from '../live/run.mjs';
import { buildSkippedGateTable } from '../live/table.mjs';
import { RULESET_PREFIX, SCENARIOS, SKIPPED_GATE, SKIPPED_GATE_COMMENT_MARKER, SKIPPED_GATE_TIMEOUT_MS, COMMENT_MARKER, BEGINNER_COMMENT_MARKER } from '../live/constants.mjs';
import { main } from '../live.mjs';

const LIVE_DIR = join(import.meta.dirname, '..', 'live');
const files = () => new Map([['teamwain.config.json', { data: Buffer.from('{}\n'), mode: 0o644 }], ['.github/workflows/gate-probe.yml', { data: Buffer.from('name: x\n'), mode: 0o644 }]]);
const go = (fake, o = {}) => runSkippedGate(githubClient({ token: FAKE_TOKEN, fetchImpl: fake.fetchImpl }), { files: files(), runId: '91-1', sleep: fake.sleep, now: fake.now, token: FAKE_TOKEN, ...o });
const paths = (fake) => fake.st.requests.map((r) => `${r.method} ${r.path.replace(/^\/repos\/[^/]+\/[^/]+/, '').replace(/\?.*$/, '')}`);

describe('probe workflow', () => {
  const doc = parse(buildProbeWorkflow({ ref: 'v1.2.3' }));
  test('the real gate job (list [expo]) + the job `work` that needs it and runs only when the gate says on', () => {
    assert.deepEqual(Object.keys(doc.jobs), ['profile', 'work']);
    assert.deepEqual(Object.keys(doc.on).sort(), ['pull_request', 'workflow_dispatch']);
    assert.equal(doc.jobs.work.needs, 'profile');
    assert.equal(doc.jobs.work.if, "${{ needs.profile.outputs.on == 'true' }}");
    assert.match(doc.jobs.profile.if, /vars\.TEAMWAIN_PROFILE == ''/);
    assert.match(doc.jobs.profile.if, /\["expo"\]/);
    assert.equal(doc.jobs.profile.steps.at(-1).with.args, '--for=expo');
  });
  test('no placeholder is left, the ref is pinned, the required check name is the job name', () => {
    const text = buildProbeWorkflow({ ref: 'v1.2.3' });
    assert.doesNotMatch(text, /__[A-Z_]+__/);
    assert.match(text, /actions\/setup@v1\.2\.3/);
    assert.ok(SKIPPED_GATE.requiredCheck in doc.jobs, 'the ruleset requires a check that exists');
    assert.deepEqual(doc.permissions, {});
  });
  test('the project of the scenario = a web-pwa project + the probe (offline: the lockfile is a fake)', () => {
    const lockfile = () => `${JSON.stringify({ lockfileVersion: 3, requires: true, packages: {} })}\n`;
    const { files: f } = renderSkippedGate({ lockfile, ref: 'v1.2.3' });
    assert.equal(JSON.parse(f.get('teamwain.config.json').data.toString()).app.profile, 'web-pwa');
    assert.equal(f.get('.github/workflows/gate-probe.yml').data.toString(), buildProbeWorkflow({ ref: 'v1.2.3' }));
  });
});

describe('judging', () => {
  const ok = { profile: 'success', work: 'skipped' };
  test('only the expected states and a mergeable PR are green', () => {
    assert.equal(judgePhase(ok, ok, 'clean').state, 'success');
    assert.equal(judgePhase({ profile: 'success', work: 'success' }, ok, 'clean').state, 'failure', 'work ran: the gate did not switch it off');
    assert.equal(judgePhase(ok, ok, 'blocked').state, 'failure', 'a skipped job that blocks the PR is exactly what is tested');
    assert.match(judgePhase(ok, ok, 'blocked').reason, /blocked/);
    assert.equal(judgePhase({ profile: 'skipped', work: 'skipped' }, ok, 'clean').state, 'failure');
  });
  test('mutation: ignoring the merge state would call a blocked PR green', async () => {
    const src = readFileSync(join(LIVE_DIR, 'skipped-gate.mjs'), 'utf8');
    const from = "if (mergeState !== 'clean')";
    assert.ok(src.includes(from));
    const text = src.replace(from, 'if (false)').replace(/from '(#core\/[\w./-]+)'/g, (_, f) => `from '${pathToFileURL(join(LIVE_DIR, '..', '..', '..', f.replace('#', '')))}'`).replace(/from '\.\/([\w-]+\.mjs)'/g, (_, f) => `from '${pathToFileURL(join(LIVE_DIR, f)).href}'`);
    const dir = mkdtempSync(join(tmpdir(), 'e2e-gate-mutant-'));
    writeFileSync(join(dir, 'skipped-gate.mjs'), text);
    const m = await import(pathToFileURL(join(dir, 'skipped-gate.mjs')).href);
    assert.equal(m.judgePhase(ok, ok, 'blocked').state, 'success', 'the mutant is lenient: the test above is what catches it');
  });
});

describe('run', () => {
  test('green: push -> ruleset -> PR -> variable -> second commit; both cases success; everything is removed afterwards', async () => {
    const fake = fakeScratch();
    const r = await go(fake);
    assert.equal(r.state, 'success');
    assert.deepEqual(r.checks.map((c) => c.state), ['success', 'success']);
    assert.equal(exitCode([r]), 0);
    const p = paths(fake);
    const at = (needle) => p.findIndex((x) => x.includes(needle));
    assert.ok(at('PATCH /git/refs/heads/main') < at('POST /rulesets'), 'the ruleset only after the push: it would refuse the force update of main');
    assert.ok(at('POST /rulesets') < at('POST /pulls'));
    assert.ok(at('POST /pulls') < at('POST /actions/variables'));
    const puts = p.filter((x) => x === 'PUT /contents/README.md');
    assert.equal(puts.length, 2, 'two commits on the PR branch = two runs of the PR workflow');
    assert.deepEqual(fake.st.rulesets, [], 'the ruleset is deleted');
    assert.equal(fake.st.prs[0].state, 'closed');
    assert.ok(!('TEAMWAIN_PROFILE' in fake.st.variables), 'the variable is cleared');
    assert.equal(fake.st.prs[0].head, 'e2e/skipped-gate-91-1');
    assert.equal(fake.st.prs[0].base, 'main');
  });
  test('the ruleset requires the check `work` on the default branch only, under our prefix', async () => {
    const fake = fakeScratch();
    await go(fake);
    const body = fake.st.requests.find((q) => q.path.endsWith('/rulesets') && q.method === 'POST').body;
    assert.deepEqual(body, rulesetBody(`${RULESET_PREFIX}91-1`));
    assert.deepEqual(body.conditions.ref_name.include, ['refs/heads/main']);
    assert.deepEqual(body.rules[0].parameters.required_status_checks, [{ context: 'work' }]);
    assert.equal(body.enforcement, 'active');
    assert.ok(body.name.startsWith(RULESET_PREFIX));
  });
  test('the second case runs with the variable set (and the first without)', async () => {
    const seen = [];
    const fake = fakeScratch({ gate: { probe: (variable) => { seen.push(variable); return { profile: variable ? 'skipped' : 'success', work: 'skipped', mergeState: 'clean' }; } } });
    const r = await go(fake);
    assert.equal(r.state, 'success');
    assert.ok(seen.includes(null) && seen.includes('web-pwa'));
  });
  test('every request goes to the scratch repository and the token is never in a URL, a result or a log', async () => {
    const fake = fakeScratch(); const log = [];
    const r = await go(fake, { log: (l) => log.push(l) });
    for (const q of fake.st.requests) assert.ok(!q.url.includes(FAKE_TOKEN));
    assert.ok(fake.st.requests.every((q) => q.path.startsWith('/repos/FilHerCZ/tovarna-e2e/')), 'only the scratch repository');
    for (const t of [...log, JSON.stringify(r)]) assert.ok(!t.includes(FAKE_TOKEN));
  });
  test('no right to make a ruleset (403): the scenario is `skipped` with the reason, exit 0, no PR, nothing left', async () => {
    const fake = fakeScratch({ gate: { rulesets: 403 } });
    const r = await go(fake);
    assert.equal(r.state, 'skipped');
    assert.match(r.reason, /cannot create a ruleset.*403.*Administration/);
    assert.equal(exitCode([r]), 0);
    assert.equal(fake.st.prs.length, 0);
    assert.ok(!paths(fake).some((x) => x.includes('POST /pulls') || /^(POST|PATCH) \/actions\/variables/.test(x)));
  });
  test('the gate does not work (work ran in the first case) -> failure, exit 1, still cleaned up', async () => {
    const fake = fakeScratch({ gate: { probe: () => ({ profile: 'success', work: 'success', mergeState: 'clean' }) } });
    const r = await go(fake);
    assert.equal(r.state, 'failure');
    assert.match(r.reason, /job work: success \(expected skipped\)/);
    assert.equal(exitCode([r]), 1);
    assert.deepEqual(fake.st.rulesets, []);
  });
  test('the PR is BLOCKED by the required check (the thing this test exists to find) -> failure with the merge state', async () => {
    const fake = fakeScratch({ gate: { probe: (v) => ({ profile: v ? 'skipped' : 'success', work: 'skipped', mergeState: 'blocked' }) } });
    const r = await go(fake);
    assert.equal(r.state, 'failure');
    assert.match(r.reason, /blocked/);
    assert.equal(fake.st.prs[0].state, 'closed');
  });
  test('a job that never finishes -> timeout after the whole budget, not green', async () => {
    const fake = fakeScratch({ gate: { probe: () => ({ profile: 'running', work: 'running', mergeState: 'clean' }) } });
    const t0 = fake.now();
    const r = await go(fake);
    assert.equal(r.state, 'timeout');
    assert.ok(fake.now() - t0 >= SKIPPED_GATE_TIMEOUT_MS);
    assert.equal(exitCode([r]), 1);
  });
  test('a ruleset that cannot be deleted is loud: the result is `error` even when both cases passed (it would block the next push)', async () => {
    const fake = fakeScratch({ gate: { deleteRuleset: 403 } });
    const r = await go(fake);
    assert.equal(r.state, 'error');
    assert.match(r.reason, /was NOT deleted/);
    assert.equal(exitCode([r]), 1);
  });
  test('an API error is a result (never a throw) and the PR/ruleset created so far are removed', async () => {
    const fake = fakeScratch();
    const real = fake.fetchImpl;
    const api = githubClient({ token: FAKE_TOKEN, fetchImpl: async (url, init) => (String(url).endsWith('/pulls') && init?.method === 'POST' ? { ok: false, status: 500, text: async () => '{"message":"boom"}' } : real(url, init)) });
    const r = await runSkippedGate(api, { files: files(), runId: '92-1', sleep: fake.sleep, now: fake.now, token: FAKE_TOKEN });
    assert.equal(r.state, 'error');
    assert.deepEqual(fake.st.rulesets, []);
  });
});

describe('cleanup of left-over rulesets', () => {
  test('deletes only rulesets under our prefix', async () => {
    const fake = fakeScratch();
    fake.st.rulesets.push({ id: 1, name: `${RULESET_PREFIX}old` }, { id: 2, name: 'protect-main-of-a-person' });
    const r = await cleanupRulesets(githubClient({ token: FAKE_TOKEN, fetchImpl: fake.fetchImpl }), { repo: 'o/r' });
    assert.deepEqual(r.deleted, [`${RULESET_PREFIX}old`]);
    assert.deepEqual(fake.st.rulesets.map((x) => x.id), [2]);
  });
  test('no right to read rulesets (403) = nothing to delete, no error', async () => {
    const fake = fakeScratch({ gate: { rulesets: 403 } });
    assert.deepEqual((await cleanupRulesets(githubClient({ token: FAKE_TOKEN, fetchImpl: fake.fetchImpl }), { repo: 'o/r' })).deleted, []);
  });
});

describe('table and command line', () => {
  const green = { profile: 'skipped-gate', state: 'success', minutes: 4.2, checks: [{ workflow: 'gate-probe.yml', job: 'work: a', state: 'success', url: 'https://x/1' }, { workflow: 'gate-probe.yml', job: 'work: b', state: 'success', url: 'https://x/2' }] };
  test('own marker (it never replaces another comment), the three kinds of verdict', () => {
    const t = buildSkippedGateTable(green);
    assert.ok(t.startsWith(SKIPPED_GATE_COMMENT_MARKER));
    assert.notEqual(SKIPPED_GATE_COMMENT_MARKER, COMMENT_MARKER);
    assert.notEqual(SKIPPED_GATE_COMMENT_MARKER, BEGINNER_COMMENT_MARKER);
    assert.match(t, /^✅ skipped-gate/m);
    assert.match(buildSkippedGateTable({ ...green, state: 'skipped', reason: 'no ruleset right', checks: [] }), /⏭️ skipped-gate: skipped \(no ruleset right\)/);
    assert.match(buildSkippedGateTable({ ...green, state: 'failure', reason: 'blocked' }), /❌ skipped-gate: failure \(blocked\)/);
  });
  test('the scenario is a known input', () => assert.ok(SCENARIOS.includes('skipped-gate')));
  test('run -> results file -> report through main(); the exit code follows the verdict', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'e2e-gate-cli-')); const rendered = join(dir, 'in');
    mkdirSync(join(rendered, 'skipped-gate'), { recursive: true });
    writeFileSync(join(rendered, 'skipped-gate', 'teamwain.config.json'), '{}\n');
    writeFileSync(join(rendered, 'manifest.json'), JSON.stringify({ scenario: 'skipped-gate', profiles: ['skipped-gate'], skipped: {}, ref: null }));
    const fake = fakeScratch(); const out = [];
    const code = await main(['run', '--in', rendered, '--run-id', '7-1', '--results', join(dir, 'res.json')], { env: { E2E_TOKEN: FAKE_TOKEN }, write: (l) => out.push(l), fetchImpl: fake.fetchImpl, sleep: fake.sleep, now: fake.now });
    assert.equal(code, 0);
    const res = JSON.parse(readFileSync(join(dir, 'res.json'), 'utf8'));
    assert.equal(res.scenario, 'skipped-gate');
    assert.equal(res.results[0].state, 'success');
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
    assert.ok(posted[0].startsWith(SKIPPED_GATE_COMMENT_MARKER));
    const bad = fakeScratch({ gate: { probe: () => ({ profile: 'success', work: 'success', mergeState: 'clean' }) } });
    assert.equal(await main(['run', '--in', rendered, '--run-id', '8-1', '--results', join(dir, 'res2.json')], { env: { E2E_TOKEN: FAKE_TOKEN }, write: () => {}, fetchImpl: bad.fetchImpl, sleep: bad.sleep, now: bad.now }), 1);
  });
  test('skipped-gate.mjs starts no process (it holds the token)', () => assert.doesNotMatch(readFileSync(join(LIVE_DIR, 'skipped-gate.mjs'), 'utf8'), /child_process|execFile|spawn|\bexec\(/));
});
