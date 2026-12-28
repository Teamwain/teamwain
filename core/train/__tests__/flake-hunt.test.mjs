// DLUH-125 (#1183): the night hunt for flaky checks — evaluation of three runs, the message, the skip and the CLI (core/train/flake-hunt.mjs + cli/flake-hunt.mjs). node --test, no network, no real child process.
// Ported from <upstream> scripts/release/__tests__/flake-hunt.test.mjs; the workflow-shape test of upstream lives with the reusable workflow in scripts/workflows/__tests__/health.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classifyRuns, parseRunOutput, huntMessage, huntSummary, skipReason, NO_RESULT } from '#core/train/flake-hunt.mjs';
import { main, RUNS, childEnv, hunt, notFinishedMessage, readHuntRecord, report } from '#core/train/cli/flake-hunt.mjs';
import { project, scripted, jobEnv, quiet } from './cli-helpers.mjs';

const ok = { failed: [], flaky: [] };
const bad = (...names) => ({ failed: names, flaky: [] });

test('(a) a check failed in 1 of 3 runs → flaky', () => { // parity: (a) kontrola padlá 1 ze 3 běhů → nestabilní
  assert.deepEqual(classifyRuns([bad('admin vitest'), ok, ok]), { flaky: ['admin vitest'], red: [], green: false });
});

test('(b) a check failed in 3 of 3 → red', () => { // parity: (b) kontrola padlá 3 ze 3 → červená
  assert.deepEqual(classifyRuns([bad('build'), bad('build'), bad('build')]), { flaky: [], red: ['build'], green: false });
});

test('(c) the message NESTABILNÍ → flaky even when the runs ended green', () => { // parity: (c) hláška NESTABILNÍ → nestabilní, i když běhy skončily zeleně
  const r = classifyRuns([{ failed: [], flaky: ['geo-redirect-worker'] }, ok, ok]);
  assert.deepEqual(r, { flaky: ['geo-redirect-worker'], red: [], green: false });
});

test('(d) all green → green and no message to the channel', () => {
  const r = classifyRuns([ok, ok, ok]);
  assert.deepEqual(r, { flaky: [], red: [], green: true });
  assert.equal(huntMessage(r, 'https://example.test/run'), null);
});

test('(e) an empty / unreadable output → red "run without a result" (fail closed)', () => { // parity: (e) prázdný / nečitelný výstup → červená „běh bez výsledku“ (fail closed)
  assert.deepEqual(parseRunOutput('', 0).failed, [NO_RESULT]);
  assert.deepEqual(parseRunOutput(undefined, 0).failed, [NO_RESULT]);
  const r = classifyRuns([ok, parseRunOutput('', 1), ok]);
  assert.deepEqual(r.red, [NO_RESULT]);
  assert.equal(r.green, false);
  assert.deepEqual(classifyRuns([ok, null, ok]).red, [NO_RESULT]);
  assert.deepEqual(classifyRuns([]).red, [NO_RESULT]);
});

test('mutation: "some" ≠ "all" — 2 of 3 is still flaky, 3 of 3 is not', () => { // parity: mutace: „některé“ ≠ „všechny“ — 2 ze 3 je pořád nestabilní, 3 ze 3 už ne
  assert.deepEqual(classifyRuns([bad('x'), bad('x'), ok]).flaky, ['x']);
  assert.deepEqual(classifyRuns([bad('x'), bad('x'), bad('x')]).flaky, []);
});

test('parseRunOutput reads the lines of local-checks (❌ name (s), NESTABILNÍ)', () => { // parity: parseRunOutput čte řádky local-checks (❌ jméno (s), NESTABILNÍ)
  const out = '  ✅ lint (1.0 s)\n  ⚠️ NESTABILNÍ: admin vitest padla, při opakování prošla (3.0 s → 4.0 s)\n  ❌ build (2.5 s)\n';
  assert.deepEqual(parseRunOutput(out, 1), { failed: ['build'], flaky: ['admin vitest'] });
  assert.deepEqual(parseRunOutput('  ✅ lint (1.0 s)\n', 0), { failed: [], flaky: [] });
  assert.deepEqual(parseRunOutput('  ✅ lint (1.0 s)\n', 1).failed, [NO_RESULT]);
});

test('the message carries only names and the run link', () => { // parity: zpráva nese jen jména a odkaz na běh
  const t = huntMessage({ flaky: ['a'], red: [] }, 'https://example.test/run');
  assert.match(t, /^🟡/);
  assert.match(t, /nestabilní: a/);
  assert.match(t, /https:\/\/example\.test\/run/);
  assert.match(huntMessage({ flaky: [], red: ['b'] }), /^🔴/);
  assert.match(huntSummary(classifyRuns([ok, ok, ok]), 3), /3× zelené/);
});

const SKIP = { readyLabel: 'ready-to-ship', workflows: ['captain.yml', 'window.yml'] };

test('skip: a PR with the ready label, a running captain / window, an unreadable state', () => { // parity: přeskočení: PR ready-to-ship, běžící kapitán / okno, nečitelný stav
  assert.equal(skipReason({ prs: [], runs: [], ...SKIP }), null);
  assert.match(skipReason({ prs: [{ labels: [{ name: 'ready-to-ship' }] }], runs: [], ...SKIP }), /ready-to-ship/);
  assert.match(skipReason({ prs: [], runs: [{ id: 1 }], ...SKIP }), /captain\.yml nebo window\.yml/);
  assert.ok(skipReason({ prs: null, runs: [], ...SKIP }));
});

test('skip: the ready label is a parameter (a renamed label is honoured); a missing label fails closed (skip), never a guess', () => {
  assert.match(skipReason({ prs: [{ labels: ['go'] }], runs: [], readyLabel: 'go' }), /go/);
  assert.equal(skipReason({ prs: [{ labels: [{ name: 'ready-to-ship' }] }], runs: [], readyLabel: 'go' }), null, 'the old literal is no longer special');
  assert.ok(skipReason({ prs: [], runs: [] }), 'no label = skip');
  assert.ok(skipReason({ prs: [], runs: [], readyLabel: '' }));
});

// ── CLI ──
const spyNotify = () => { const sent = []; return { sent, send: async (m) => { sent.push(m); return { sent: true }; }, redact: (t) => t.replace(/SECRET\w*/g, '[x]') }; };
const run = async ({ argv = [], env = {}, routes = [], edit = {}, spawn } = {}) => {
  const p = project({ edit });
  const s = scripted(routes);
  const j = jobEnv(env);
  const notify = spyNotify();
  try {
    const { result: code, lines } = await quiet(() => main({ argv, env: j.env, deps: { root: p.dir, readRef: p.readRef, repoInfo: { default_branch: 'main' }, makeGh: s.makeGh, notify, spawn } }));
    const text = (() => { try { return readFileSync(j.env.GITHUB_STEP_SUMMARY, 'utf8'); } catch { return ''; } })();
    return { code, lines, s, out: j.outputs(), sent: notify.sent, summary: () => text };
  } finally { j.cleanup(); p.cleanup(); }
};
const wfRuns = (wf, runs = []) => ['GET', new RegExp(`^/actions/workflows/${wf}/runs$`), { workflow_runs: runs }];
const quietState = [['GET', /^\/pulls$/, []], wfRuns('teamwain-captain.yml'), wfRuns('teamwain-window.yml')];

test('CLI --check-skip: nothing in the way → skip=false; the workflows of the project names and the ready label of the project data are used', async () => {
  const free = await run({ argv: ['--check-skip'], routes: quietState });
  assert.equal(free.code, 0);
  assert.equal(free.out.skip, 'false');
  const ready = await run({ argv: ['--check-skip'], routes: [['GET', /^\/pulls$/, [{ labels: [{ name: 'ready-to-ship' }] }]], wfRuns('teamwain-captain.yml'), wfRuns('teamwain-window.yml')] });
  assert.equal(ready.out.skip, 'true');
  const busy = await run({ argv: ['--check-skip'], routes: [['GET', /^\/pulls$/, []], wfRuns('my-captain.yml', [{ id: 1 }]), wfRuns('teamwain-window.yml')], edit: { 'deploy/release-train.json': (t) => { t.names = { captainWorkflow: 'my-captain.yml' }; } } });
  assert.equal(busy.out.skip, 'true', 'the captain workflow name comes from names.captainWorkflow');
  assert.match(busy.summary(), /my-captain\.yml/);
});

test('CLI --check-skip: an API error or an unreadable data = skip (fail safe), exit 0', async () => {
  const r = await run({ argv: ['--check-skip'], routes: [['GET', /^\/pulls$/, { status: 500, data: { message: 'boom' } }]] });
  assert.equal(r.code, 0);
  assert.equal(r.out.skip, 'true');
});

test('CLI hunt (no --out): runs local-checks --full --retry-failed RUNS times with FORCE_FULL and an ALLOW-LIST environment; it never notifies (the report is a separate job); a red check = exit 1', async () => {
  const seen = [];
  const outs = ['  ✅ a (1.0 s)\n', '  ✅ a (1.0 s)\n  ❌ b (2.0 s)\n', '  ✅ a (1.0 s)\n  ⚠️ NESTABILNÍ: c padla, při opakování prošla (1.0 s → 2.0 s)\n'];
  const spawn = (cmd, args, opts) => { seen.push({ args, env: opts.env }); const i = seen.length - 1; return { status: i === 1 ? 1 : 0, stdout: outs[i], stderr: '' }; };
  const r = await run({ env: { NOTIFY_BOT_TOKEN: 'SECRETBOT', NOTIFY_ROOM: 'SECRETROOM', FACTORY_EVENT_HMAC: 'SECRETHMAC', GITHUB_SERVER_URL: 'https://github.com', SEMGREP_STRICT: '1' }, spawn });
  assert.equal(seen.length, RUNS);
  for (const s of seen) {
    assert.deepEqual(s.args.slice(1), ['--full', '--retry-failed']);
    assert.match(s.args[0], /core\/checks\/bin\/local-checks\.mjs$/);
    assert.equal(s.env.FORCE_FULL, '1');
    assert.equal(s.env.SEMGREP_STRICT, '1');
    for (const k of ['NOTIFY_BOT_TOKEN', 'NOTIFY_ROOM', 'FACTORY_EVENT_HMAC']) assert.equal(s.env[k], undefined, `${k} never reaches the checks`);
  }
  assert.equal(r.code, 0, 'b failed in 1 of 3 runs only: flaky, not red');
  assert.equal(r.sent.length, 0, 'the hunt has no notification secrets and sends nothing');
  const red = await run({ spawn: () => ({ status: 1, stdout: '  ❌ build (1.0 s)\n', stderr: '' }) });
  assert.equal(red.code, 1);
  const green = await run({ spawn: () => ({ status: 0, stdout: '  ✅ lint (1.0 s)\n', stderr: '' }) });
  assert.equal(green.code, 0);
});

// ── AUDIT-FLAKE-1 (#2020): the hunt without secrets, the report apart (ported from upstream scripts/release/__tests__/flake-hunt.test.mjs) ──

test('allow-list environment of the child: secrets, tokens and runner files never reach check:full, PATH does', () => { // parity: allow-list prostředí dítěte: tajemství, tokeny a soubory runneru se do check:full nedostanou, PATH ano
  const env = {
    PATH: '/usr/bin', HOME: '/h', LANG: 'C.UTF-8', LC_ALL: 'C', JAVA_HOME: '/j', SEMGREP_STRICT: '1', CI: 'true', GITHUB_ACTIONS: 'true',
    FACTORY_EVENT_HMAC: 'x', CHANNEL_BOT_TOKEN: 'x', CHANNEL_ROOM: '1', GH_TOKEN: 'x', GITHUB_TOKEN: 'x', ANTHROPIC_API_KEY: 'x', NOTIFY_BOT_TOKEN: 'x', EVENT_HMAC: 'x',
    GITHUB_RELEASE_APPROVAL_TOKEN: 'x', GITHUB_ENV: 'f', GITHUB_OUTPUT: 'f', ACTIONS_RUNTIME_TOKEN: 'x', NODE_OPTIONS: '--require x',
  };
  assert.deepEqual(childEnv(env), { PATH: '/usr/bin', HOME: '/h', LANG: 'C.UTF-8', LC_ALL: 'C', JAVA_HOME: '/j', SEMGREP_STRICT: '1', CI: 'true', GITHUB_ACTIONS: 'true', FORCE_FULL: '1' });
  assert.equal(env.FORCE_FULL, undefined, 'the input is not changed');
});

const tmp = () => mkdtempSync(join(tmpdir(), 'flake-hunt-'));
const outOf = (stdout, status = 0) => ({ stdout, stderr: '', status });

test('hunt: the child gets the allow-list only, the JSON carries names and counts only, hunted=true after the file is written; report sends the message through the injected notify', async () => {
  const dir = tmp();
  const out = join(dir, 'flake-hunt.json');
  const ghOut = join(dir, 'gh-output');
  writeFileSync(ghOut, '');
  const seen = [];
  const outputs = [outOf('  ✅ lint (1.0 s)\n  ❌ admin vitest (2.0 s)\n  tajný výstup testu\n', 1), outOf('  ✅ lint (1.0 s)\n'), outOf('  ✅ lint (1.0 s)\n')];
  const spawn = (cmd, args, opts) => { seen.push(opts.env); return outputs[seen.length - 1]; };
  const env = { PATH: '/usr/bin', FACTORY_EVENT_HMAC: 'x', CHANNEL_BOT_TOKEN: 'x', GITHUB_OUTPUT: ghOut };
  const r = hunt({ env, out, spawn, log: () => {} });
  assert.deepEqual(r.flaky, ['admin vitest']);
  assert.equal(seen.length, RUNS);
  for (const e of seen) assert.deepEqual(e, { PATH: '/usr/bin', FORCE_FULL: '1' });
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), { v: 1, runs: RUNS, flaky: ['admin vitest'], red: [] });
  assert.equal(readFileSync(ghOut, 'utf8'), 'hunted=true\n');

  const sent = [];
  const runEnv = { GITHUB_SERVER_URL: 'https://example.test', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '7' };
  const rec = await report(out, { env: runEnv, notifyFn: async (t) => { sent.push(t); } });
  assert.equal(rec.green, false);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^🟡 Noční lov: nalezeny nestabilní kontroly\nnestabilní: admin vitest\n/);
  assert.match(sent[0], /https:\/\/example\.test\/o\/r\/actions\/runs\/7$/);
  assert.doesNotMatch(sent[0], /tajný výstup/);
});

test('report: a green hunt sends nothing; a missing / unreadable JSON = "the hunt did not finish" with the run link', async () => { // parity: --report: zelený lov nic nepošle; chybějící / nečitelný JSON = „lov nedoběhl“ s odkazem na běh
  const dir = tmp();
  const sent = [];
  const notifyFn = async (t) => { sent.push(t); };
  const green = join(dir, 'green.json');
  writeFileSync(green, JSON.stringify({ v: 1, runs: 3, flaky: [], red: [] }));
  assert.equal((await report(green, { env: {}, notifyFn })).green, true);
  assert.equal(sent.length, 0);
  const runEnv = { GITHUB_SERVER_URL: 'https://example.test', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '8' };
  assert.equal(await report(join(dir, 'chybi.json'), { env: runEnv, notifyFn }), null);
  assert.equal(sent.at(-1), notFinishedMessage('https://example.test/o/r/actions/runs/8'));
  assert.match(sent.at(-1), /^🟡 Noční lov nedoběhl/);
  for (const bad of [{ v: 1, runs: 3, flaky: 'x', red: [] }, { v: 1, runs: 3, flaky: [1], red: [] }, { v: 2, runs: 3, flaky: [], red: [] }, null]) {
    writeFileSync(green, JSON.stringify(bad));
    assert.equal(readHuntRecord(green), null, JSON.stringify(bad));
  }
  writeFileSync(green, JSON.stringify({ v: 1, runs: 3, flaky: ['a\nb'], red: [] }));
  assert.deepEqual(readHuntRecord(green).flaky, ['a b']);
});

test('CLI --out / --report: a bare flag uses the file under RUNNER_TEMP; --report through the notify adapter; a missing JSON → the message, exit 0; no file and no RUNNER_TEMP → exit 2', async () => {
  const dir = tmp();
  const spawn = () => ({ status: 0, stdout: '  ✅ lint (1.0 s)\n  ⚠️ NESTABILNÍ: c padla, při opakování prošla (1.0 s → 2.0 s)\n', stderr: '' });
  const ghOut = join(dir, 'gh-output');
  writeFileSync(ghOut, '');
  const hunted = await run({ argv: ['--out'], env: { RUNNER_TEMP: dir, GITHUB_OUTPUT: ghOut }, spawn });
  assert.equal(hunted.code, 0);
  assert.deepEqual(readHuntRecord(join(dir, 'flake-hunt.json')).flaky, ['c']);
  assert.equal(hunted.sent.length, 0);
  const reported = await run({ argv: ['--report', join(dir, 'flake-hunt.json')], env: {} });
  assert.equal(reported.code, 0);
  assert.equal(reported.sent.length, 1);
  assert.match(reported.sent[0].text, /nestabilní: c/);
  const missing = await run({ argv: ['--report'], env: { RUNNER_TEMP: dir } });
  assert.equal(missing.code, 0);
  assert.match(missing.sent[0].text, /^🟡 Noční lov nedoběhl/);
  const noFile = await run({ argv: ['--report'], env: {} });
  assert.equal(noFile.code, 2);
});
