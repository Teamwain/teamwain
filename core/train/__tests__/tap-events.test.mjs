// T94c (#904): `approval-done` leaves only after the result of a tap was written. The real CLIs with a scripted GitHub; the dashboard is an injected fetch, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main as bMain } from '#core/train/cli/b-approval.mjs';
import { main as nfMain } from '#core/train/cli/newfn-request.mjs';
import { main as approvalMain } from '#core/train/cli/approval.mjs';
import { main as reportMain, SHIP_FINAL } from '#core/train/cli/report.mjs';
import { APPROVAL_CONTEXT, nonceMark, pendingDescription as wfPending } from '#core/approval/workflows-approval.mjs';
import { B_CONTEXT, B_CREATOR, bMark, pendingDescription as bPending } from '#core/approval/b-approval.mjs';
import { NF_CONTEXT, listHash, nfMark, pendingDescription as nfPending } from '#core/train/newfn-approval.mjs';
import { project, scripted, jobEnv, quiet, pull, SHA, KEY } from './cli-helpers.mjs';

const NONCE = { approve: 'n'.repeat(22), reject: 'r'.repeat(22) };
const RUN = '77', NAMES = ['fnA', 'fnB'];
const T = Math.floor(Date.now() / 1000) - 60;
const status = (context, description, state = 'pending') => ({ context, state, description, creator: { login: B_CREATOR }, created_at: new Date(T * 1000).toISOString() });
const bStatus = (n = 7) => { const m = (action) => bMark(KEY, { action, run: RUN, t: T, n, sha: SHA, nonce: NONCE[action] }); return status(B_CONTEXT, bPending({ run: RUN, t: T, mark: m('approve'), rejectMark: m('reject') })); };
const nfStatus = () => { const h = listHash(NAMES), m = (action) => nfMark(KEY, { action, run: RUN, t: T, sha: SHA, h, nonce: NONCE[action] }); return status(NF_CONTEXT, nfPending({ run: RUN, t: T, h, mark: m('approve'), rejectMark: m('reject') })); };
const ENV_ROUTES = [
  ['GET', /^\/environments\/[^/]+$/, { name: 'teamwain-workflows', deployment_branch_policy: { custom_branch_policies: true }, protection_rules: [] }],
  ['GET', /deployment-branch-policies$/, { branch_policies: [{ name: 'main', type: 'branch' }] }],
];

/** Runs one CLI; `events` = what the dashboard got, `order` = the GitHub writes, the message and the event in the order they happened. */
async function run(main, argv, { inputs = {}, statuses = [], pulls = () => pull(), runs = [], env = {}, deps = {}, on = true, fail = false } = {}) {
  const p = project({ edit: { 'teamwain.config.json': (c) => { if (on) c.events = { url: 'https://dash.example.test/in' }; } } });
  const order = [], events = [];
  const s = scripted([
    ...ENV_ROUTES, ['GET', /^\/pulls\/(\d+)$/, (m) => pulls(Number(m[1]))], ['GET', /\/commits\/[^/]+\/statuses$/, () => statuses], ['GET', /\/actions\/workflows\/[^/]+\/runs$/, { workflow_runs: runs }], ['GET', /\/comments$/, []],
    ['POST', /^\/statuses\//, (_, body) => { order.push(`status ${body.state}`); return {}; }], ['POST', /./, {}], ['DELETE', /./, { status: 204, data: null }],
  ]);
  const dir = mkdtempSync(join(tmpdir(), 'tap-events-'));
  const file = join(dir, 'event.json');
  writeFileSync(file, JSON.stringify({ inputs }));
  const j = jobEnv({ RELEASE_APPROVAL_HMAC_KEY: KEY, FACTORY_EVENT_HMAC: 'test-signing-value', GITHUB_ACTOR: 'acme-owner', GITHUB_EVENT_PATH: file, GITHUB_SHA: SHA, ...env });
  try {
    const { result: code, lines } = await quiet(() => main({ argv, env: j.env, deps: {
      root: p.dir, readRef: p.readRef, makeGh: s.makeGh, git: () => ({ code: 0, status: 0, stdout: '' }), deploy: { newFunctions: async () => ({ candidates: NAMES }) },
      notify: { send: async () => { order.push('message'); return { sent: true }; }, redact: (t) => t },
      eventFetch: async (url, init) => { order.push('event'); events.push(JSON.parse(init.body)); if (fail) throw new Error('down'); return { ok: true, status: 204 }; }, ...deps,
    } }));
    return { code, events, order, out: j.outputs(), lines: lines.join('\n') };
  } finally { j.cleanup(); p.cleanup(); rmSync(dir, { recursive: true, force: true }); }
}
const bTap = (o = {}, action = 'approve', prs = '7') => run(bMain, ['--tap'], { inputs: { action, prs, run: RUN, nonce: NONCE[action] }, statuses: [bStatus()], ...o });
const nfTap = (o = {}, action = 'approve') => run(nfMain, ['--tap'], { inputs: { action, sha: SHA, run: RUN, nonce: NONCE[action] }, statuses: [nfStatus()], ...o });
const done = (r) => r.events.map((e) => [e.kind, e.type, e.nonce]);

test('a written tap is announced once, after the status and the message; approve and reject', async () => {
  for (const [tap, type] of [[bTap, 'b'], [nfTap, 'nf']]) for (const [action, state] of [['approve', 'success'], ['reject', 'failure']]) {
    const r = await tap({}, action);
    assert.equal(r.code, 0);
    assert.deepEqual(done(r), [['approval-done', type, NONCE[action]]], `${type} ${action}`);
    assert.deepEqual(r.order, [`status ${state}`, 'message', 'event']);
    assert.equal(r.out.approved, String(action === 'approve'));
  }
});

test('a refused tap ends with 0 too, but writes nothing and is not announced: the request still waits', async () => {
  const other = [{ id: 5, display_title: `tap r=${RUN} x` }];
  const cases = {
    'b: used before': () => bTap({ runs: other }), 'b: no request on the head': () => bTap({ statuses: [] }), 'b: closed PR': () => bTap({ pulls: () => pull({ state: 'closed' }) }),
    'b: already settled': () => bTap({ statuses: [status(B_CONTEXT, 'x', 'failure'), bStatus()] }),
    'nf: used before': () => nfTap({ runs: other }), 'nf: no request': () => nfTap({ statuses: [] }), 'nf: another list': () => nfTap({ deps: { deploy: { newFunctions: async () => ({ candidates: ['other'] }) } } }),
  };
  for (const [name, tap] of Object.entries(cases)) {
    const r = await tap();
    assert.equal(r.code, 0, name);
    assert.ok(!r.order.some((x) => x.startsWith('status')), name);
    assert.deepEqual(r.events, [], name);
    assert.equal(r.out.approved, 'false', name);
  }
});

test('an untrusted actor or invalid inputs = no announcement', async () => {
  assert.deepEqual([(await bTap({ env: { GITHUB_ACTOR: 'mallory' } }))].map((r) => [r.code, r.events.length]), [[1, 0]]);
  assert.deepEqual([(await nfTap({ inputs: {} }))].map((r) => [r.code, r.events.length]), [[2, 0]]);
});

test('one written PR of a request settles it (its code cannot be used again), one announcement', async () => {
  const r = await bTap({ pulls: (n) => pull(n === 9 ? { number: 9, state: 'closed' } : {}) }, 'approve', '7,9');
  assert.deepEqual(r.order, ['status success', 'message', 'event']);
  assert.equal(r.events.length, 1);
});

test('a dashboard that is down changes neither the exit code nor the outputs, and the code is in no log line', async () => {
  for (const tap of [bTap, nfTap]) {
    const [bad, off] = [await tap({ fail: true }), await tap({ on: false })];
    assert.deepEqual([bad.code, bad.out], [off.code, off.out]);
    assert.deepEqual([bad.events.length, off.events.length], [1, 0]);
    assert.ok(!bad.lines.replace(/^::add-mask::.*$/gm, '').includes(NONCE.approve));
  }
});

test('a workflow approval is announced only with the final result of the merge', async () => {
  const report = (RESULT, inputs = { nonce: NONCE.approve }) => run(reportMain, ['--ship-workflows', '--pr', '7'], { inputs, env: { RESULT } });
  assert.deepEqual([...SHIP_FINAL].sort(), ['blocked', 'deferred', 'merged']);
  for (const st of SHIP_FINAL) {
    const r = await report(JSON.stringify({ n: 7, status: st, reason: 'x' }));
    assert.deepEqual(done(r), [['approval-done', 'wf', NONCE.approve]], st);
    assert.deepEqual(r.order, ['message', 'event'], st);
  }
  // `skipped` with this reason is what `captain-approval --verify` writes before the merge.
  for (const res of [{ status: 'skipped', reason: 'ověřeno, před sloučením' }, { status: 'refused' }, { status: 'regate' }, {}]) assert.deepEqual((await report(JSON.stringify({ n: 7, ...res }))).events, [], JSON.stringify(res));
  for (const raw of ['', 'null', '{']) assert.deepEqual((await report(raw)).events, [], raw);
  assert.deepEqual((await report('{"n":7,"status":"merged"}', {})).events, [], 'a veto run has no code');
});

const wfStatus = (nonce = NONCE.approve) => status(APPROVAL_CONTEXT, wfPending({ t: T, mark: nonceMark(KEY, { n: 7, sha: SHA, nonce, t: T }) }));
/** `--verify` or `--close` on the scripted GitHub (no gate stamp, so a verify is refused), then the job `report` with what the workflow hands over. */
async function settle(mode, { statuses = [wfStatus()], result = '', ...o } = {}) {
  const inputs = { nonce: NONCE.approve };
  const a = await run(approvalMain, [`--${mode}`, '--pr', '7', '--sha', SHA], { inputs, statuses, env: { RESULT: result }, ...o });
  const r = await run(reportMain, ['--ship-workflows', '--pr', '7'], { inputs, env: { RESULT: mode === 'verify' ? a.out.result : result, CLOSED: a.out.closed ?? '' }, ...o });
  return { a, r };
}

test('a refused workflow tap that closed the status is announced once by the report; the command that closes sends nothing itself', async () => {
  const { a, r } = await settle('verify');
  assert.deepEqual([a.code, a.out.ok, a.order, a.events], [0, 'false', ['status failure'], []]);
  assert.deepEqual([JSON.parse(a.out.result).status, JSON.parse(a.out.result).closed], ['refused', true]);
  assert.ok(!JSON.stringify(a.out).includes(NONCE.approve), 'the code is in no output');
  assert.deepEqual(done(r), [['approval-done', 'wf', NONCE.approve]]);
});

test('a refused tap that closed nothing (an older button, a closed PR) stays open in the dashboard', async () => {
  for (const o of [{ statuses: [wfStatus('x'.repeat(22))] }, { statuses: [] }, { pulls: () => pull({ state: 'closed' }) }]) {
    const { a, r } = await settle('verify', o);
    assert.deepEqual([a.out.ok, a.order, r.events], ['false', [], []]);
    assert.ok(!('closed' in JSON.parse(a.out.result)));
  }
});

test('the job close: a run that ended early is announced too, a final result only once, an already closed status not at all', async () => {
  for (const [result, state] of [['', 'error'], ['{"n":7,"status":"regate"}', 'error'], ['{"n":7,"status":"merged"}', 'success']]) {
    const { a, r } = await settle('close', { result });
    assert.deepEqual([a.out.closed, a.order, a.events], ['true', [`status ${state}`], []], result);
    assert.deepEqual(done(r), [['approval-done', 'wf', NONCE.approve]], result);
  }
  const { a, r } = await settle('close', { statuses: [status(APPROVAL_CONTEXT, 'x', 'failure'), wfStatus()] });
  assert.deepEqual([a.out.closed, a.order, r.events], ['false', [], []]);
});

test('without `events` or with a dashboard that is down the verify, the close and the report end the same', async () => {
  for (const mode of ['verify', 'close']) {
    const [ok, off, bad] = [await settle(mode), await settle(mode, { on: false }), await settle(mode, { fail: true })];
    for (const x of [off, bad]) assert.deepEqual([x.a.code, x.a.out, x.a.order, x.r.code], [ok.a.code, ok.a.out, ok.a.order, ok.r.code]);
    assert.deepEqual(off.r.events, []);
  }
});
