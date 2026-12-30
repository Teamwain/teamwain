// T206 (#1417): the notices of a green `deps-audit` go through runList to the reader; the output of any other check does not.
// The real bin/deps-audit.mjs runs over a made-up project; `npm` is a fake script on PATH (no network).
// Mutations that break a test here: no noticesOf() call, no name condition, no limit, `⚠️` let through on GitHub, `failed++` for a notice,
// a note printed without the mark, no room kept for the notes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, rmSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { makeGateProject, put } from '#core/security/__tests__/gate-helper.mjs';
import { cleanGateEnv } from '../lib/clean-gate-env.mjs';
import { runList, setGateRun, setRunAs } from '../run.mjs';

/** Temporarily sets process variables (undefined = delete) around `fn`. */
async function withEnv(vars, fn) {
  const set = (o) => { for (const [k, v] of Object.entries(o)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  set(vars);
  try { return await fn(); } finally { set(saved); }
}
async function run(checks, { github = false, root = process.cwd(), env = {} } = {}) {
  const log = [];
  const sink = { log: (s) => log.push(s), error: (s) => log.push(s) };
  const failed = await withEnv({ GITHUB_ACTIONS: github ? 'true' : undefined, ...env }, () => runList(root, checks, 't', { sink }));
  return { failed, log, notices: log.filter((l) => /^(?:::|⚠️)/.test(l)) };
}
const printing = (name, lines, code = 0) => ({ name, kind: 'fast', argv: ['node', '-e', `console.log(${JSON.stringify(lines.join('\n'))}); process.exitCode = ${code}`] });

test('the whole way: a new library with an unusual licence is seen in the output of the runner, in gate mode too; the result stays green', async () => {
  const lock = (libs) => ({ lockfileVersion: 3, packages: Object.fromEntries(libs.map((n) => [`node_modules/${n}`, { version: '1.0.0', license: 'MITNC-1.0' }])) });
  const dir = makeGateProject({ depsAudit: { dirs: ['api'] } });
  const git = (...a) => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, env: cleanGateEnv() }).status, 0, a.join(' '));
  try {
    put(dir, 'bin/npm', '#!/bin/sh\necho \'{"vulnerabilities":{}}\'\n');
    chmodSync(join(dir, 'bin', 'npm'), 0o755);
    put(dir, 'api/package-lock.json', lock(['old']));
    git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'base'); git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const check = { name: 'deps-audit', kind: 'fast', argv: ['node', '{TEAMWAIN}/core/security/bin/deps-audit.mjs', `--root=${dir}`] };
    const env = { PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}` };
    const quiet = await run([check], { github: true, root: dir, env });
    assert.deepEqual([quiet.failed, quiet.notices], [0, []], quiet.log.join('\n'));
    put(dir, 'api/package-lock.json', lock(['old', 'fresh']));
    const text = 'Přibyla knihovna fresh s neobvyklou licencí MITNC-1.0. Ukažte ji tomu, kdo u vás řeší smlouvy.';
    for (const gate of [false, true]) {
      setGateRun(gate);
      const r = await run([check], { github: true, root: dir, env });
      assert.deepEqual([r.failed, r.notices], [0, [`::warning::${text}`]], r.log.join('\n'));
      assert.ok(r.log.some((l) => /✅ deps-audit/.test(l)));
    }
    setGateRun(false);
    assert.deepEqual((await run([check], { root: dir, env })).notices, [`⚠️  ${text}`]);
    // Many libraries and a changed Python list: the libraries give way, the note does not.
    put(dir, 'api/package-lock.json', lock(['old', ...Array.from({ length: 14 }, (_, i) => `fresh${i}`)]));
    put(dir, 'requirements.txt', 'made-up==1.0');
    git('add', '-A'); git('commit', '-qm', 'change');
    for (const [gate, github] of [[false, true], [true, true], [false, false], [true, false]]) {
      setGateRun(gate);
      const { failed, notices, log } = await run([check], { github, root: dir, env });
      const mark = github ? '::warning::' : '⚠️  ';
      assert.deepEqual([failed, notices.length], [0, 10], log.join('\n'));
      assert.ok(notices.every((l) => l.startsWith(mark)));
      assert.equal(notices.filter((l) => /knihovna fresh\d+ /.test(l)).length, 8);
      assert.match(notices[8], /: 6\.$/, 'the count of the rest');
      assert.equal(notices[9], `${mark}U Pythonu licence neznáme: jeho seznam knihoven je neuvádí.`);
    }
  } finally { setGateRun(false); rmSync(dir, { recursive: true, force: true }); }
});

test('another check with the same lines prints nothing, not even one with a similar name', async () => {
  for (const name of ['unit tests', 'deps-audit (sebetest)', 'my-deps-audit']) for (const github of [true, false]) {
    const r = await run([printing(name, ['::warning::foreign', '⚠️  foreign'])], { github });
    assert.deepEqual([r.failed, r.notices], [0, []], name);
  }
});

test('only the notices of deps-audit, ten at most; other lines and other commands stay hidden', async () => {
  const lines = ['plain', '::error::no', ' ::warning::indented', '⚠️  local', ...Array.from({ length: 12 }, (_, i) => `::warning::n${i}`)];
  assert.deepEqual((await run([printing('deps-audit', lines)], { github: true })).notices, lines.slice(4, 14));
  const local = (await run([printing('deps-audit', lines)])).notices;
  assert.deepEqual(local, lines.slice(3, 13));
});

test('the number of failures does not change: a notice adds none, a red deps-audit stays one failure and prints as before', async () => {
  const ok = printing('deps-audit', ['::warning::n']);
  const bad = printing('deps-audit', ['::warning::n'], 1);
  assert.equal((await run([ok, ok], { github: true })).failed, 0);
  const r = await run([ok, bad], { github: true });
  assert.equal(r.failed, 1);
  assert.equal(r.notices.length, 1, 'the red one is printed by describeFailure only');
});

test('under --run-as the check does not know about GitHub: its ⚠️ notices still get through', async () => {
  const dir = makeGateProject({});
  try {
    put(dir, 'bin/sudo', '#!/bin/sh\nshift 4\ncase "$*" in *" /usr/bin/id -u") echo 4242; exit 0 ;; esac\nexec "$@"\n');
    chmodSync(join(dir, 'bin', 'sudo'), 0o755);
    const env = { PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}` };
    await withEnv(env, () => assert.equal(setRunAs('gateuser', join(dir, 'root')).ok, true));
    put(dir, 'root/a.txt', 'x');
    const r = await run([printing('deps-audit', ['⚠️  local'])], { github: true, root: join(dir, 'root'), env });
    assert.deepEqual([r.failed, r.notices], [0, ['⚠️  local']], r.log.join('\n'));
  } finally {
    setRunAs('gateuser', dir, { spawnFn: () => ({ status: 1 }) }); // a failed probe removes the wrapper
    rmSync(dir, { recursive: true, force: true });
  }
});
