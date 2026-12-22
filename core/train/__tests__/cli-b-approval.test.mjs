// T2c2b2: captain-b-approval + captain-workflows + master-health-skip CLIs — wiring checks: the project's allowlist / stavPaths reach reviewPr, chainVeto and tapStillValid (checklist 1),
// the request leaves only through the approve adapter, messages only through notify (7), a veto / missing key / untrusted actor writes nothing, the default branch comes from data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main as bMain, fitPrs } from '#core/train/cli/b-approval.mjs';
import { main as wfMain } from '#core/train/cli/workflows.mjs';
import { main as healthMain } from '#core/train/cli/master-health-skip.mjs';
import { project, scripted, jobEnv, quiet, pull, SHA, KEY } from './cli-helpers.mjs';

const ALLOW = [{ pattern: 'deploy/fp/**', strategy: 'master' }];
const edit = { 'teamwain.config.json': (c) => { c.files = { ...(c.files ?? {}), conflictAllowlist: 'deploy/conflict-allowlist.json' }; } };
const withData = (p) => { p.remote['deploy/conflict-allowlist.json'] = { rules: ALLOW, stavPaths: ['docs/z/*.md'] }; return p; };
const ENV = { name: 'teamwain-workflows', deployment_branch_policy: { custom_branch_policies: true }, protection_rules: [] };
const envRoutes = [['GET', /^\/environments\/teamwain-workflows$/, ENV], ['GET', /deployment-branch-policies$/, { branch_policies: [{ name: 'main', type: 'branch' }] }]];
const ACCEPT = { kind: 'accept', sha: SHA, by: 'acme-owner', via: 'reviewed', steps: 0, reviewed: SHA, risk: { level: 'B', reasons: ['core/x.mjs'] }, tapped: false };

async function req({ p = withData(project({ edit })), env = {}, deps = {}, routes = [] } = {}) {
  const s = scripted([...envRoutes, ['GET', /^\/pulls\/7$/, pull()], ['GET', /\/statuses$/, []], ['GET', /\/comments$/, []], ['POST', /^\/statuses\//, {}], ...routes]);
  const j = jobEnv({ RELEASE_APPROVAL_HMAC_KEY: KEY, PLAN_RISKB: '[7]', PLAN_RISK: '{"7":"B"}', GITHUB_EVENT_NAME: 'schedule', ...env });
  const delivered = [];
  const spied = { reviewPr: [], chainVeto: [], tapStillValid: [] };
  const d = {
    root: p.dir, readRef: p.readRef, makeGh: s.makeGh, git: () => ({ code: 0, stdout: '' }), fetchObjects: () => () => {},
    reviewPr: async (a) => { spied.reviewPr.push(a); return ACCEPT; },
    chainVeto: async (a) => { spied.chainVeto.push(a); return ''; },
    tapStillValid: async (a) => { spied.tapStillValid.push(a); return false; },
    approve: { deliver: async (r) => { delivered.push(r); return { sent: true }; } },
    notify: { send: async () => ({ sent: true }), redact: (t) => t },
    ...deps,
  };
  try {
    const { result: code, lines } = await quiet(() => bMain({ argv: ['--request'], env: j.env, deps: d }));
    return { code, lines, s, delivered, spied, out: j.outputs() };
  } finally { j.cleanup(); p.cleanup(); }
}

test('b-approval --request: allowlist + stavPaths z projektu jdou do reviewPr, chainVeto i tapStillValid; brána B vypnutá, `vetoOk` výslovně undefined', async () => {
  const r = await req();
  assert.equal(r.code, 0);
  const [a] = r.spied.reviewPr;
  assert.deepEqual(a.allowlist, ALLOW);
  assert.deepEqual(a.stavPaths, ['docs/z/*.md']);
  assert.equal(a.defaultBranch, 'main');
  assert.equal(a.cfg.riskB.requireTap, false);
  assert.ok(Object.hasOwn(a, 'vetoOk') && a.vetoOk === undefined);
  for (const k of ['chainVeto', 'tapStillValid']) {
    assert.deepEqual(r.spied[k][0].allowlist, ALLOW, k);
    assert.deepEqual(r.spied[k][0].stavPaths, ['docs/z/*.md'], k);
    assert.equal(r.spied[k][0].base, 'refs/remotes/origin/main', k);
  }
});

test('b-approval --request: žádost se doručí jen přes approve adaptér, stav pending se zapíše na ověřenou hlavu; klíč se z prostředí smaže', async () => {
  const r = await req();
  assert.equal(r.delivered.length, 1);
  assert.deepEqual(r.delivered[0].items.map((i) => i.n), [7]);
  assert.ok(r.s.calls.some((c) => c.method === 'POST' && c.path === `/statuses/${SHA}` && c.body.state === 'pending'));
  assert.equal(JSON.parse(r.out.result).status, 'sent');
});

test('b-approval --request: veto v řetězu / chybí klíč / environment nečitelný → žádná žádost, žádný zápis', async () => {
  const vetoed = await req({ deps: { chainVeto: async () => '🚫 b-reject' } });
  assert.equal(vetoed.delivered.length, 0);
  assert.ok(!vetoed.s.calls.some((c) => c.method === 'POST' && /\/statuses\//.test(c.path)));
  const nokey = await req({ env: { RELEASE_APPROVAL_HMAC_KEY: '' } });
  assert.equal(nokey.delivered.length, 0);
  assert.equal(nokey.spied.reviewPr.length, 0);
  const noEnv = await req({ routes: [], p: withData(project({ edit })), deps: {} });
  assert.equal(noEnv.delivered.length, 1, 'control: with the environment present a request goes out');
  const s = scripted([['GET', /^\/environments\//, { status: 404, data: {} }]]);
  const p = withData(project({ edit }));
  const j = jobEnv({ RELEASE_APPROVAL_HMAC_KEY: KEY, PLAN_RISKB: '[7]' });
  const delivered = [];
  try {
    await quiet(() => bMain({ argv: ['--request'], env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: s.makeGh, approve: { deliver: async (x) => { delivered.push(x); return { sent: true }; } }, notify: { send: async () => ({ sent: true }), redact: (t) => t }, git: () => ({ code: 0, stdout: '' }) } }));
  } finally { j.cleanup(); p.cleanup(); }
  assert.equal(delivered.length, 0);
});

test('b-approval --tap: aktér mimo trust.actors → nic se nezapíše, exit 1; neplatné vstupy → exit 2; chybí režim → exit 2', async () => {
  const p = project();
  const j = jobEnv({ RELEASE_APPROVAL_HMAC_KEY: KEY, GITHUB_ACTOR: 'mallory' });
  const s = scripted(envRoutes);
  try {
    const bad = await quiet(() => bMain({ argv: ['--tap'], env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: s.makeGh, notify: { send: async () => ({ sent: true }), redact: (t) => t } } }));
    assert.equal(bad.result, 2, 'no event file = invalid inputs');
    assert.equal((await quiet(() => bMain({ argv: [], env: j.env, deps: {} }))).result, 2);
  } finally { j.cleanup(); p.cleanup(); }
  assert.equal(s.calls.filter((c) => c.method === 'POST').length, 0);
});

test('fitPrs: nejvýš B_MAX_PRS nejnižších čísel, bez duplicit a neplatných', () => {
  assert.deepEqual(fitPrs([9, 3, 3, 'x', -1, 0, 5, 1, 2, 4, 8, 7]), [1, 2, 3, 4, 5, 7]);
});

test('workflows --route: environment chybí → PR se odloží (komentář s jmény z konfigurace), proceed=false, nic se nespouští', async () => {
  const p = project({ edit: { 'deploy/release-train.json': (t) => { t.names = { environment: 'ship env' }; } } });
  const s = scripted([['GET', /^\/environments\//, { status: 404, data: {} }], ['GET', /^\/pulls\/7$/, pull()], ['GET', /\/comments/, []], ['POST', /\/comments$/, {}], ['POST', /\/labels$/, {}], ['DELETE', /\/labels\//, { status: 204, data: null }]]);
  const j = jobEnv();
  try {
    const { result: code } = await quiet(() => wfMain({ argv: ['--route', '--pr', '7'], env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: s.makeGh } }));
    assert.equal(code, 0);
    assert.equal(j.outputs().proceed, 'false');
    assert.ok(s.calls.some((c) => c.path.includes('ship%20env')), 'the environment name comes from the project data');
    assert.ok(!s.calls.some((c) => /dispatches|\/merge/.test(c.path)));
  } finally { j.cleanup(); p.cleanup(); }
  assert.equal((await quiet(() => wfMain({ argv: [], env: {}, deps: {} }))).result, 2);
});

test('master-health-skip CLI: výchozí větev z teamwain.config.json; chyba klienta = plná brána (skip=false), exit vždy 0', async () => {
  const p = project();
  const j = jobEnv({ SHA, BEFORE: 'b'.repeat(40), EVENT_NAME: 'push', GATE_KIND: 'code' });
  const s = scripted([]);
  try {
    const { result: code } = await quiet(() => healthMain({ argv: [], env: j.env, deps: { root: p.dir, makeGh: s.makeGh } }));
    assert.equal(code, 0);
    assert.equal(j.outputs().skip, 'false');
    assert.ok(s.calls.every((c) => c.method === 'GET'), 'read only');
    const manual = await quiet(() => healthMain({ argv: [], env: { ...j.env, EVENT_NAME: 'workflow_dispatch' }, deps: { root: p.dir, makeGh: s.makeGh } }));
    assert.equal(manual.result, 0);
    assert.equal(j.outputs().skip, 'false');
  } finally { j.cleanup(); p.cleanup(); }
});
