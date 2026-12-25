// T2c2b2: the small captain CLIs — wiring checks (checklist items 4, 7): messages only through the notify adapter (always redacted), the approval request only through the approve
// adapter, names / defaultBranch from the DEFAULT BRANCH data, fail closed on unreadable data. Injected clients and adapters, no network, no real channel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main as tapMain } from '#core/train/cli/tap-captain.mjs';
import { main as reportMain } from '#core/train/cli/report.mjs';
import { main as recordMain } from '#core/train/cli/review-record.mjs';
import { main as vetoMain, planVeto } from '#core/train/cli/wf-veto-verify.mjs';
import { readCarry } from '#core/approval/wf-veto-verify.mjs';
import { main as approvalMain } from '#core/train/cli/approval.mjs';
import { project, scripted, jobEnv, quiet, SHA, KEY } from './cli-helpers.mjs';

/** Notify adapter spy: records what the channel got; its `redact` hides a token-like string. */
const spyNotify = () => {
  const sent = [];
  return { sent, send: async (m) => { sent.push(m); return { sent: true }; }, redact: (t) => t.replace(/ghp_\w+/g, '[redacted]') };
};
const call = async (main, { p = project(), env = {}, argv = [], routes = [], deps = {} } = {}) => {
  const s = scripted(routes);
  const j = jobEnv(env);
  try {
    const { result: code, lines } = await quiet(() => main({ argv, env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: s.makeGh, ...deps } }));
    return { code, lines, s, out: j.outputs() };
  } finally { j.cleanup(); p.cleanup(); }
};
const runs = (wf) => ['GET', new RegExp(`^/actions/workflows/${wf}/runs$`), { workflow_runs: [] }];
const allRuns = ['teamwain-captain.yml', 'teamwain-window.yml', 'teamwain-ship-workflows.yml'].map(runs);

test('tap-captain: schváleno + prázdná fronta → dispatch jména kapitána z konfigurace, ref = výchozí větev; neschváleno → žádný dispatch', async () => {
  const p = project({ edit: { 'deploy/release-train.json': (t) => { t.names = { captainWorkflow: 'my-captain.yml' }; } } });
  const ok = await call(tapMain, { p, env: { APPROVED: 'true' }, routes: [runs('my-captain.yml'), runs('teamwain-window.yml'), runs('teamwain-ship-workflows.yml'), ['POST', /dispatches$/, { status: 204, data: null }]] });
  assert.equal(ok.code, 0);
  const d = ok.s.calls.find((c) => c.method === 'POST');
  assert.equal(d.path, '/actions/workflows/my-captain.yml/dispatches');
  assert.deepEqual(d.body, { ref: 'main', inputs: { source: 'manual', dry_run: 'false' } });
  const no = await call(tapMain, { env: { APPROVED: 'false' }, routes: allRuns });
  assert.equal(no.s.calls.filter((c) => c.method === 'POST').length, 0);
});

test('tap-captain: selhání dispatche není červený běh (exit 0) a 🟡 zpráva jde jen přes notify adapter (redigovaná)', async () => {
  const notify = spyNotify();
  const r = await call(tapMain, { env: { APPROVED: 'true' }, routes: [...allRuns, ['POST', /dispatches$/, { status: 422, data: { message: 'bad ghp_SECRET123' } }]], deps: { notify } });
  assert.equal(r.code, 0);
  assert.equal(notify.sent.length, 1);
  assert.match(notify.sent[0].text, /^🟡/);
  assert.doesNotMatch(notify.sent[0].text, /ghp_SECRET123/);
});

test('tap-captain: konfigurace výchozí větve nečitelná → exit 0, žádný dispatch, žádná zpráva', async () => {
  const notify = spyNotify();
  const p = project();
  const r = await call(tapMain, { p: { ...p, readRef: async () => { throw new Error('404'); } }, env: { APPROVED: 'true' }, routes: allRuns, deps: { notify } });
  assert.equal(r.code, 0);
  assert.equal(r.s.calls.length, 0);
  assert.equal(notify.sent.length, 0);
});

test('report: zpráva jde jen přes adaptér notify a je vždy redigovaná; dry-run nese štítek, prázdný běh nepošle nic', async () => {
  const notify = spyNotify();
  const results = JSON.stringify([{ n: 7, status: 'blocked', reason: 'HTTP 403 ghp_TOPSECRET', title: 'T2 x' }]);
  const r = await call(reportMain, { argv: ['--window', 'noon', '--dry-run'], env: { RESULTS: results, DEFERRED: '[]' }, deps: { notify } });
  assert.equal(r.code, 0);
  assert.equal(notify.sent.length, 1);
  assert.match(notify.sent[0].text, /^\[DRY-RUN — nic se nesloučilo\]/);
  assert.doesNotMatch(JSON.stringify(notify.sent), /ghp_TOPSECRET/);
  assert.match(notify.sent[0].text, /\[redacted\]/, 'the reason reached the message and was redacted');
  assert.equal(r.s.calls.length, 0, 'the report never calls GitHub');
  const empty = spyNotify();
  await call(reportMain, { argv: ['--window', 'noon'], env: { RESULTS: '[]', DEFERRED: '[]' }, deps: { notify: empty } });
  assert.equal(empty.sent.length, 0);
});

test('report: selhání kanálu notify neshodí příkaz (zpráva je informace)', async () => {
  const bad = { send: async () => { throw new Error('channel down'); }, redact: (t) => t };
  const r = await call(reportMain, { argv: ['--window', 'noon'], env: { RESULTS: JSON.stringify([{ n: 7, status: 'merged', reason: 'ok', title: 'T2 x' }]), DEFERRED: '[]' }, deps: { notify: bad } });
  assert.equal(r.code, 0);
  assert.ok(r.lines.some((l) => /notify selhalo/.test(l)));
});

test('review-record: štítek ready → status review-sha na SHA události; jiný štítek / fork → nic nebo chyba, konfigurace z výchozí větve', async () => {
  const env = { PR: '7', SHA, LOGIN: 'acme-owner', LABEL: 'ready-to-ship', HEAD_REPO: 'acme/demo', RELEASE_APPROVAL_HMAC_KEY: KEY };
  const routes = [['POST', /^\/statuses\//, {}]];
  const ok = await call(recordMain, { env, routes });
  assert.equal(ok.code, 0);
  const post = ok.s.calls.find((c) => c.method === 'POST');
  assert.equal(post.path, `/statuses/${SHA}`);
  assert.equal(post.body.context, 'release-train/review-sha');
  const other = await call(recordMain, { env: { ...env, LABEL: 'bug' }, routes });
  assert.equal(other.code, 0);
  assert.equal(other.s.calls.length, 0);
  const fork = await call(recordMain, { env: { ...env, HEAD_REPO: 'evil/fork' }, routes });
  assert.equal(fork.code, 1);
  assert.equal(fork.s.calls.length, 0);
  // the ready label comes from the default branch data: a renamed label there decides
  const renamed = project({ edit: { 'deploy/release-train.json': (t) => { t.labels = { ...(t.labels ?? {}), ready: 'go' }; } } });
  const r2 = await call(recordMain, { p: renamed, env, routes });
  assert.equal(r2.s.calls.length, 0, 'label ready-to-ship is no longer the ready label');
});

const gate = (sha = SHA) => [{ context: 'brana/check-full', state: 'success', creator: { login: 'github-actions[bot]' }, description: '✅ check:full · kapitán', sha }];
const cfgOf = (over = {}) => ({ riskB: { vetoMin: 30, workflowVeto: true, ...over } });

test('planVeto: bez výchozí větve nebo jména workflow → klepnutí (fail closed), žádné volání GitHubu', async () => {
  const s = scripted([]);
  const gh = s.makeGh();
  const base = { n: 7, sha: SHA, cfg: cfgOf(), send: async () => {}, sleep: async () => {}, gather: async () => { throw new Error('must not be called'); } };
  assert.equal((await planVeto(gh, { ...base, names: { shipWorkflows: 'x.yml' } })).decision, 'tap');
  assert.equal((await planVeto(gh, { ...base, defaultBranch: 'main', names: {} })).decision, 'tap');
  assert.equal(s.calls.length, 0);
});

test('planVeto: rozhodnutí blocked → žádný dispatch; veto → dispatch jména z `names` na výchozí větev, jen PR + SHA + mode', async () => {
  const names = { shipWorkflows: 'my-ship.yml' };
  const mk = (decision, extra = {}) => async () => ({ decision, reason: 'r', nb: 1, statuses: [], ...extra });
  const s1 = scripted([]);
  const blocked = await planVeto(s1.makeGh(), { n: 7, sha: SHA, cfg: cfgOf(), send: async () => {}, sleep: async () => {}, defaultBranch: 'main', names, gather: mk('blocked') });
  assert.equal(blocked.decision, 'blocked');
  assert.equal(s1.calls.length, 0);
  const sent = [];
  const s2 = scripted([['GET', /^\/commits\/[0-9a-f]{40}\/statuses$/, gate()], ['POST', /dispatches$/, { status: 204, data: null }]]);
  const veto = await planVeto(s2.makeGh(), { n: 7, sha: SHA, cfg: cfgOf(), send: async (t) => sent.push(t), sleep: async () => {}, defaultBranch: 'main', names, now: () => new Date(2 * 1000), gather: mk('veto', { nb: 1 }) });
  assert.equal(veto.decision, 'veto');
  const d = s2.calls.find((c) => c.method === 'POST');
  assert.equal(d.path, '/actions/workflows/my-ship.yml/dispatches');
  assert.deepEqual(d.body, { ref: 'main', inputs: { pr: '7', sha: SHA, mode: 'veto' } });
  assert.equal(sent.length, 1, 'the veto notice goes through `send` (the notify adapter in main)');
});

test('planVeto: výchozí gather = gatherDecision s výchozí větví projektu (vypnuté veto → klepnutí bez volání GitHubu); readCarry bez větve nic nepřenáší', async () => {
  const s = scripted([]);
  const r = await planVeto(s.makeGh(), { n: 7, sha: SHA, cfg: { riskB: {} }, send: async () => {}, sleep: async () => {}, defaultBranch: 'trunk', names: { shipWorkflows: 'w.yml' } });
  assert.equal(r.decision, 'tap');
  assert.equal(s.calls.length, 0);
  const c = await readCarry(s.makeGh(), { n: 7, sha: SHA, files: [], cfg: { riskB: {} }, now: () => new Date() });
  assert.equal(c.ok, false);
  assert.match(c.reason, /defaultBranch/);
  assert.equal(s.calls.length, 0);
});

test('wf-veto-verify --plan: vypnuté riskB.workflowVeto nebo nečitelná konfigurace → decision=tap bez volání GitHubu', async () => {
  const argv = ['--plan', '--pr', '7', '--sha', SHA];
  const off = await call(vetoMain, { argv });
  assert.equal(off.out.decision, 'tap');
  assert.equal(off.s.calls.length, 0);
  const p = project();
  const unreadable = await call(vetoMain, { p: { ...p, readRef: async () => { throw new Error('404'); } }, argv });
  assert.equal(unreadable.out.decision, 'tap');
  assert.equal(unreadable.s.calls.length, 0);
});

test('wf-veto-verify --verify: konfigurace nečitelná → ok=false (nesloučí se); neplatné argumenty → exit 2', async () => {
  const p = project();
  const r = await call(vetoMain, { p: { ...p, readRef: async () => { throw new Error('404'); } }, argv: ['--verify', '--pr', '7', '--sha', SHA] });
  assert.equal(r.out.ok, 'false');
  assert.match(JSON.parse(r.out.result).reason, /nečitelná|selhalo/);
  assert.equal((await call(vetoMain, { argv: ['--verify', '--pr', 'x', '--sha', 'y'] })).code, 2);
});

test('approval --request: žádost o schválení se doručí jen přes approve adaptér (deps.approve), ne přímo', async () => {
  const delivered = [];
  const approve = { deliver: async (req) => { delivered.push(req); return { sent: true }; } };
  const routes = [
    ['GET', /^\/pulls\/7$/, { number: 7, state: 'open', head: { sha: SHA, repo: { full_name: 'acme/demo' } }, base: { ref: 'main' }, labels: [{ name: 'ready-to-ship' }] }],
    ['GET', /^\/commits\/[0-9a-f]{40}\/statuses$/, gate()],
    ['POST', /^\/statuses\//, {}],
  ];
  const r = await call(approvalMain, { argv: ['--request', '--pr', '7', '--sha', SHA], env: { RELEASE_APPROVAL_HMAC_KEY: KEY }, routes, deps: { approve } });
  assert.equal(r.code, 0);
  assert.equal(r.s.unexpected.length, 0, r.s.unexpected.join(', '));
  assert.equal(delivered.length, 1);
  assert.equal(JSON.parse(r.out.result).status, 'awaiting');
});
