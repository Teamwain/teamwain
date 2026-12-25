// Parity port of upstream gate-stamp.test.mjs: gate stamp payloads, stampGate (fake GitHub client) and the gate-stamp CLI (fake fetch).
// The workflow/merge-pr.sh wiring tests of upstream are not ported (no workflows in core yet), see docs/parity-skip/gate.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DOCS_VERIFY_CONTEXT, GATE_CONTEXT, docsVerifyStatusPayload, gateStatusPayload, stampGate } from '#core/gate/gate-status.mjs';

const REPO = 'acme/demo'; // fixture project (upstream: the product repo)
const SHA = 'c'.repeat(40);

/** Fake client: `runs` = Docs Verify check runs (array or function of the poll index), `failPost` = writing a status fails. */
function fakeGh({ runs = [], failPost = false } = {}) {
  const calls = [];
  let polls = 0;
  return {
    repo: REPO,
    calls,
    async call(method, path, body) {
      calls.push([method, path, body]);
      if (method === 'POST' && path === `/statuses/${SHA}`) { if (failPost) throw new Error('HTTP 403 Resource not accessible'); return { id: 1 }; }
      if (method === 'GET' && path.startsWith(`/commits/${SHA}/check-runs?`)) {
        const list = typeof runs === 'function' ? runs(polls++) : runs;
        return { total_count: list.length, check_runs: list };
      }
      throw new Error(`neočekávané volání ${method} ${path}`);
    },
  };
}
const posts = (gh) => gh.calls.filter((c) => c[0] === 'POST').map((c) => `${c[2].context}=${c[2].state}`);

test('payload: zelená → success, červená → failure, brána neproběhla → nic (null)', () => {
  const ok = gateStatusPayload({ result: 'success', kind: 'code', source: 'captain', tree: 't'.repeat(40), sha: SHA });
  assert.equal(ok.state, 'success');
  assert.equal(ok.context, GATE_CONTEXT);
  assert.match(ok.description, /check:full · kapitán · strom tttttttt, hlava cccccccc/);
  assert.ok(ok.description.length <= 140);
  assert.equal(gateStatusPayload({ result: 'failure' }).state, 'failure');
  for (const r of ['skipped', 'cancelled', '', undefined, 'SUCCESS']) assert.equal(gateStatusPayload({ result: r }), null, `výsledek ${r}`);
});

test('payload: třída docs / records se v popisu pozná, neznámá třída = code (fail closed)', () => {
  assert.match(gateStatusPayload({ result: 'success', kind: 'docs' }).description, /--docs-only/);
  assert.match(gateStatusPayload({ result: 'success', kind: 'records', source: 'records' }).description, /jen otisky/);
  assert.match(gateStatusPayload({ result: 'success', kind: '../evil' }).description, /✅ check:full ·/);
  assert.equal(docsVerifyStatusPayload({}).context, DOCS_VERIFY_CONTEXT);
});

test('zelená brána, hlava bez Docs Verify (update-branch GITHUB_TOKENem) → razítko + Docs Verify', async () => {
  const gh = fakeGh();
  const r = await stampGate(gh, { sha: SHA, result: 'success', source: 'captain' });
  assert.equal(r.ok, true);
  assert.deepEqual(posts(gh), [`${GATE_CONTEXT}=success`, `${DOCS_VERIFY_CONTEXT}=success`]);
});

test('zelená brána, Docs Verify na hlavě už běžel (i červeně) → jen razítko, check run se nepřepisuje', async () => {
  for (const conclusion of ['success', 'failure']) {
    const gh = fakeGh({ runs: [{ name: DOCS_VERIFY_CONTEXT, status: 'completed', conclusion }] });
    const r = await stampGate(gh, { sha: SHA, result: 'success' });
    assert.deepEqual(posts(gh), [`${GATE_CONTEXT}=success`], conclusion);
    assert.match(r.notes.join(), /nepřepisuje/);
  }
});

test('červená brána → razítko failure, Docs Verify se nezapisuje ani nečte', async () => {
  const gh = fakeGh();
  const r = await stampGate(gh, { sha: SHA, result: 'failure' });
  assert.equal(r.ok, true);
  assert.deepEqual(posts(gh), [`${GATE_CONTEXT}=failure`]);
  assert.equal(gh.calls.some((c) => c[0] === 'GET'), false);
});

test('brána neproběhla (skipped / cancelled) → žádné volání GitHubu', async () => {
  for (const result of ['skipped', 'cancelled', '']) {
    const gh = fakeGh();
    const r = await stampGate(gh, { sha: SHA, result });
    assert.equal(r.ok, true);
    assert.equal(gh.calls.length, 0, result);
    assert.match(r.notes.join(), /neproběhla/);
  }
});

test('protitest: špatné sha / selhaný zápis → ok:false (nikdy nevyhazuje)', async () => {
  const gh = fakeGh();
  assert.equal((await stampGate(gh, { sha: 'abc', result: 'success' })).ok, false);
  assert.equal(gh.calls.length, 0);
  const bad = fakeGh({ failPost: true });
  const r = await stampGate(bad, { sha: SHA, result: 'success' });
  assert.equal(r.ok, false);
  assert.match(r.notes.join(), /403/);
});

test('docsVerifyBlocked / skip → jen razítko (otisky s kotvou, record.mjs --pr)', async () => {
  const a = fakeGh();
  await stampGate(a, { sha: SHA, result: 'success', docsVerifyBlocked: 'kotva' });
  assert.deepEqual(posts(a), [`${GATE_CONTEXT}=success`]);
  const b = fakeGh();
  await stampGate(b, { sha: SHA, result: 'success', docsVerify: 'skip' });
  assert.deepEqual(posts(b), [`${GATE_CONTEXT}=success`]);
});

test('wait (merge-pr.sh): check run se objeví a doběhne → nepřepisuje se; neobjeví se do grace → zapíše se', async () => {
  const run = (status) => [{ name: DOCS_VERIFY_CONTEXT, status, conclusion: status === 'completed' ? 'success' : null }];
  const appears = fakeGh({ runs: (i) => (i === 0 ? [] : i === 1 ? run('in_progress') : run('completed')) });
  const r = await stampGate(appears, { sha: SHA, result: 'success', docsVerify: 'wait', graceMs: 30, pollMs: 10, maxWaitMs: 100, sleep: async () => {} });
  assert.deepEqual(posts(appears), [`${GATE_CONTEXT}=success`]);
  assert.match(r.notes.join(), /zelený/);
  const never = fakeGh();
  await stampGate(never, { sha: SHA, result: 'success', docsVerify: 'wait', graceMs: 30, pollMs: 10, sleep: async () => {} });
  assert.deepEqual(posts(never), [`${GATE_CONTEXT}=success`, `${DOCS_VERIFY_CONTEXT}=success`]);
});

// ── CLI gate-stamp.mjs (fake fetch through --import) ───────────────────────────────────────────────────────────
const CLI = join(import.meta.dirname, '..', 'bin', 'gate-stamp.mjs');
const PRELOAD = `import { appendFileSync } from 'node:fs';
globalThis.fetch = async (url, init = {}) => {
  appendFileSync(process.env.FAKE_LOG, JSON.stringify({ method: init.method, url: String(url), body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.Authorization ? 'set' : 'none' }) + '\\n');
  if (process.env.FAKE_FAIL === '1') return new Response(JSON.stringify({ message: 'nope' }), { status: 403 });
  if (String(url).includes('/check-runs')) return new Response(JSON.stringify({ total_count: 0, check_runs: [] }), { status: 200 });
  return new Response(JSON.stringify({ id: 1 }), { status: 201 });
};`;
// `node --import <abs path>` is rejected on Windows without a file:// URL (same guard as upstream).
const SKIP_WIN = process.platform === 'win32' ? 'Windows: --import s absolutní cestou (ověřeno na Linuxu)' : false;

function cli(args, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-stamp-'));
  const pre = join(dir, 'pre.mjs');
  const logFile = join(dir, 'log.jsonl');
  writeFileSync(pre, PRELOAD);
  writeFileSync(logFile, '');
  const r = spawnSync(process.execPath, ['--import', pre, CLI, ...args], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: dir, GH_TOKEN: 'tajny-token-123', GITHUB_REPOSITORY: REPO, FAKE_LOG: logFile, ...env },
  });
  const calls = readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { ...r, calls };
}

test('CLI kapitán: GATE_RESULT=success → POST razítka + Docs Verify, token se nevypíše', { skip: SKIP_WIN }, () => {
  const r = cli(['--sha', SHA, '--source', 'captain'], { GATE_RESULT: 'success', GATE_KIND: 'docs' });
  assert.equal(r.status, 0, r.stderr);
  const p = r.calls.filter((c) => c.method === 'POST');
  assert.deepEqual(p.map((c) => c.body.context), [GATE_CONTEXT, DOCS_VERIFY_CONTEXT]);
  assert.match(p[0].body.description, /--docs-only · kapitán/);
  assert.ok(p.every((c) => c.url.endsWith(`/repos/${REPO}/statuses/${SHA}`)));
  assert.doesNotMatch(r.stdout + r.stderr, /tajny-token-123/);
});

test('CLI: brána neproběhla → žádné volání, exit 0; neplatný --source → exit 2', { skip: SKIP_WIN }, () => {
  const r = cli(['--sha', SHA, '--source', 'captain'], { GATE_RESULT: 'skipped' });
  assert.equal(r.status, 0);
  assert.equal(r.calls.length, 0);
  assert.equal(cli(['--sha', SHA, '--source', 'kdokoli'], { GATE_RESULT: 'success' }).status, 2);
});

test('CLI merge-pr.sh cesta (--source manual --strict): selhaný zápis → exit 1; bez --strict exit 0', { skip: SKIP_WIN }, () => {
  const strict = cli(['--sha', SHA, '--source', 'manual', '--result', 'success', '--kind', 'code', '--docs-verify', 'wait', '--strict'], { FAKE_FAIL: '1' });
  assert.equal(strict.status, 1);
  assert.equal(cli(['--sha', SHA, '--source', 'captain'], { GATE_RESULT: 'success', FAKE_FAIL: '1' }).status, 0);
});

// c1: the repository comes from the environment, not from the code (GITHUB_REPOSITORY of the project).
test('c1: the stamp is written to the repo given by GITHUB_REPOSITORY', { skip: SKIP_WIN }, () => {
  const r = cli(['--sha', SHA, '--source', 'captain', '--docs-verify', 'skip'], { GATE_RESULT: 'success', GITHUB_REPOSITORY: 'other/project' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.calls.filter((c) => c.method === 'POST').every((c) => c.url.includes('/repos/other/project/statuses/')));
});
