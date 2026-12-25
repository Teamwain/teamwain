// T2g1: the helper scripts behind the workflows (run-task allowlist, trusted project, scan gate, verify-records CLI, registry-check CLI).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { copyProject } from '#core/fixtures/project.mjs';
import { STATUS } from '#adapters/deploy-firebase/lib/plan.mjs';
import { formatRegistry } from '#adapters/deploy-firebase/lib/registry-format.mjs';
import { CONFIG, REGISTRY, makeProject } from '#adapters/deploy-firebase/__tests__/fixture.mjs';
import { ARG_RE, REPO_ROOT, TASKS, main as runTask, resolveTask } from '../run-task.mjs';
import { materialize, main as trustedMain, trustedPaths } from '../trusted-project.mjs';
import { judge, main as scanGate } from '../scan-gate.mjs';
import { main as verifyRecords } from '../verify-records.mjs';
import { FROZEN_OFF, main as registryCheck } from '../registry-check.mjs';

const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' });
const write = (root, rel, data) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), typeof data === 'string' ? data : `${JSON.stringify(data, null, 2)}\n`); };
const collect = () => { const out = []; const err = []; return { out, err, o: (t) => out.push(String(t)), e: (t) => err.push(String(t)) }; };

describe('run-task: allowlist', () => {
  test('every task points at an existing script of this repo', () => {
    for (const [name, rel] of Object.entries(TASKS)) assert.ok(existsSync(join(REPO_ROOT, rel)), `${name} -> ${rel}`);
  });
  test('unknown task, path-like names and prototype keys are refused (exit 2, nothing runs)', () => {
    for (const t of ['rm', '../core/x', 'local-checks;id', '', undefined, '__proto__', 'constructor', 'hasOwnProperty']) {
      const ran = [];
      assert.equal(runTask([t], { run: (...a) => ran.push(a), err: () => {} }), 2, String(t));
      assert.deepEqual(ran, []);
    }
  });
  test('arguments: only --flag, --flag=value and bare safe words; shell characters, spaces, .. and a lone dash are refused', () => {
    for (const a of ['--full', '--areas=a,b', '--run-url=https://github.com/o/r/actions/runs/1', 'origin/main', '--base-ref']) assert.ok(ARG_RE.test(a), a);
    for (const a of ['--x=$(id)', '--x=a b', '--x;rm', '`id`', '-rf', '--', '--x=../../etc', '--X', '']) assert.ok(!ARG_RE.test(a) || a.includes('..'), a);
    assert.equal(resolveTask('local-checks', ['--areas=a;b']).ok, false);
    assert.equal(resolveTask('local-checks', ['--areas=../x']).ok, false);
    assert.equal(resolveTask('local-checks', ['--full', '--no-sibling']).ok, true);
  });
  test('the script runs without a shell: the exit code of the script is returned', () => {
    let seen;
    assert.equal(runTask(['verify-records', '--changed-only'], { run: (script, args) => { seen = { script, args }; return 7; } }), 7);
    assert.equal(seen.script, join(REPO_ROOT, TASKS['verify-records']));
    assert.deepEqual(seen.args, ['--changed-only']);
    assert.equal(runTask(['local-checks'], { run: () => null }), 2, 'a killed script is never "ok"');
  });
});

describe('trusted-project: the rules come from the default branch, not from the PR tree', () => {
  function repo() {
    const dir = copyProject();
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'base');
    return dir;
  }
  test('files.* of the base ref are extracted; a change of the same file in the working tree (the PR) is NOT', () => {
    const dir = repo();
    write(dir, 'src/unrelated.txt', 'x');
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'unrelated');
    const base = readFileSync(join(dir, 'deploy/gate-risk.json'), 'utf8');
    writeFileSync(join(dir, 'deploy/gate-risk.json'), '{"pr":"changed"}');
    const dest = join(mkdtempSync(join(tmpdir(), 'trusted-')), 'out');
    const paths = materialize({ ref: 'main', dest, git: (a, o) => execFileSync('git', a, { cwd: dir, encoding: o?.buffer ? 'buffer' : 'utf8', maxBuffer: 1 << 28 }) });
    assert.ok(paths.includes('teamwain.config.json') && paths.includes('deploy/gate-risk.json'));
    assert.equal(readFileSync(join(dest, 'deploy/gate-risk.json'), 'utf8'), base);
    assert.ok(!existsSync(join(dest, 'src')), 'only the control files are extracted');
  });
  test('a ref that is not a plain branch name is refused before git is called; no config at the ref = exit 2 (fail closed)', () => {
    for (const ref of ['--output=x', '-x', 'a..b', 'a b', 'x;id', '', null]) {
      assert.throws(() => materialize({ ref, dest: '/tmp/x', git: () => assert.fail('git must not run') }), /invalid ref/);
    }
    const c = collect();
    assert.equal(trustedMain(['--ref', 'origin/nope', '--dest', join(tmpdir(), 'x-trusted')], { log: c.o, err: c.e, git: () => { throw new Error('fatal: bad revision'); } }), 2);
    assert.match(c.err[0], /trusted-project/);
    assert.equal(trustedMain(['--ref', 'main'], { log: c.o, err: c.e }), 2, '--dest is required');
  });
  test('trustedPaths = the config file and every files.* entry (also the findings allowlist)', () => {
    const p = trustedPaths({ files: { risk: 'deploy/risk.json', fingerprintsDir: 'fp' }, findings: { dir: 'f' } });
    assert.ok(['teamwain.config.json', 'deploy/risk.json', 'fp'].every((x) => p.includes(x)));
    assert.ok(p.some((x) => x.endsWith('verify-allowlist.json')));
  });
});

describe('scan-gate: a project with a deploy adapter never passes on applicable:false', () => {
  test('judge', () => {
    assert.equal(judge({ adapters: { deploy: 'firebase' } }, { applicable: false }).ok, false);
    assert.equal(judge({ adapters: { deploy: 'none' } }, { applicable: false }).ok, true);
    assert.equal(judge({ adapters: { deploy: 'firebase' } }, { red: [] }).ok, true);
  });
  const project = (deploy) => { const root = copyProject(); const c = JSON.parse(readFileSync(join(root, 'teamwain.config.json'), 'utf8')); c.adapters.deploy = deploy; write(root, 'teamwain.config.json', c); return root; };
  test('main: firebase + applicable:false = exit 2; none + applicable:false = 0; a red scan keeps its own code', async () => {
    const run = async (deploy, scanMain) => { const c = collect(); const code = await scanGate([`--root=${project(deploy)}`], { out: c.o, err: c.e, scanMain }); return { code, ...c }; };
    const blind = async (_a, { out }) => { out(JSON.stringify({ applicable: false })); return 0; };
    const r1 = await run('firebase', blind);
    assert.equal(r1.code, 2);
    assert.match(r1.err.join(''), /applicable:false/);
    assert.equal(r1.out.length, 0, 'nothing is printed as a green result');
    assert.equal((await run('none', blind)).code, 0);
    assert.equal((await run('firebase', async () => 1)).code, 1);
    assert.equal((await run('firebase', async (_a, { out }) => { out(JSON.stringify({ red: [], endpoints: [1] })); return 0; })).code, 0);
  });
});

describe('verify-records CLI', () => {
  const fp = (functions, over = {}) => ({ commit: 'c'.repeat(40), recordedAt: 'x', codebase: 'mail', format: 2, functions, ...over });
  const fpProject = (deploy = 'firebase', dir = 'deploy/fingerprints') => {
    const root = copyProject();
    const c = JSON.parse(readFileSync(join(root, 'teamwain.config.json'), 'utf8'));
    c.adapters.deploy = deploy;
    if (dir) c.files = { ...c.files, fingerprintsDir: dir };
    write(root, 'teamwain.config.json', c);
    write(root, 'deploy/fingerprints/mail.json', fp({ a: '1', b: '2' }));
    return root;
  };
  const run = async (root, args, deps = {}) => { const c = collect(); const code = await verifyRecords(args, { out: c.o, err: c.e, env: { TEAMWAIN_PROJECT_ROOT: root }, cwd: root, ...deps }); return { code, out: c.out.join('\n'), err: c.err.join('\n') }; };

  // parity: CLI --records: sedí = exit 0, nesedí = exit 1 (proti otiskům v pracovním stromu repa)
  test('CLI --records: sedí = exit 0, nesedí = exit 1 (proti otiskům v pracovním stromu repa)', async () => {
    const root = fpProject();
    const dir = mkdtempSync(join(tmpdir(), 'rec-'));
    write(dir, 'deploy/fingerprints/mail.json', fp({ a: 'ffff', b: '2' }));
    const planFile = join(dir, 'plan.json');
    write(dir, 'plan.json', { rows: [{ name: 'a', status: STATUS.changed, codebase: 'mail', class: 'normal' }] });
    const ok = await run(root, ['--records', dir, '--plan', planFile, '--deployed', 'a']);
    assert.equal(ok.code, 0, ok.out + ok.err);
    const bad = await run(root, ['--records', dir, '--plan', planFile, '--deployed', 'otherFunction']);
    assert.equal(bad.code, 1);
    assert.match(bad.err, /was not deployed/);
    // The plan is missing (the artifact is uploaded with if-no-files-found: warn) or the list of deployed is empty -> exit 0 with a warning.
    const noPlan = await run(root, ['--records', dir, '--plan', join(dir, 'missing.json'), '--deployed', '']);
    assert.equal(noPlan.code, 0, noPlan.out + noPlan.err);
    assert.match(noPlan.out, /::warning::verify-records: plan .*missing\.json is missing/);
    assert.match(noPlan.out, /list of deployed functions is empty/);
    const empty = mkdtempSync(join(tmpdir(), 'rec-empty-'));
    const none = await run(root, ['--records', empty, '--plan', planFile]);
    assert.equal(none.code, 0, none.out + none.err);
    assert.match(none.out, /no fingerprint file to check/);
  });
  test('deploy-none: no fingerprints, exit 0; firebase without files.fingerprintsDir: exit 2 (fail closed); bad use / bad ref: exit 2', async () => {
    assert.equal((await run(fpProject('none'), ['--records', '/nonexistent'])).code, 0);
    assert.match((await run(fpProject('none'), [])).out, /nothing to verify/);
    assert.equal((await run(fpProject('firebase', null), ['--records', '/x'])).code, 2);
    assert.equal((await run(fpProject(), [])).code, 2);
    assert.equal((await run(fpProject(), ['--base-ref', '--output=x'])).code, 2);
    assert.equal((await run(fpProject(), ['--base-ref', 'a..b'])).code, 2);
  });
  test('--base-ref: changed file = checked against the base; --changed-only writes any=true|false; --compute uses the injected code hashes', async () => {
    const root = fpProject();
    git(root, 'init', '-q', '-b', 'main'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base');
    git(root, 'checkout', '-q', '-b', 'pr');
    const outFile = join(mkdtempSync(join(tmpdir(), 'gh-out-')), 'out');
    const env = { TEAMWAIN_PROJECT_ROOT: root, GITHUB_OUTPUT: outFile };
    const spy = async (args, deps = {}) => { const c = collect(); const code = await verifyRecords(args, { out: c.o, err: c.e, env, cwd: root, ...deps }); return { code, out: c.out.join('\n'), err: c.err.join('\n') }; };
    const none = await spy(['--base-ref', 'main', '--changed-only']);
    assert.equal(none.code, 0);
    assert.match(readFileSync(outFile, 'utf8'), /any=false/);
    write(root, 'deploy/fingerprints/mail.json', fp({ a: 'NEW', b: '2' }));
    git(root, 'commit', '-qam', 'fp');
    assert.equal((await spy(['--base-ref', 'main', '--changed-only'])).code, 0);
    assert.match(readFileSync(outFile, 'utf8'), /any=true/);
    const good = await spy(['--base-ref', 'main', '--compute'], { compute: async () => ({ a: 'NEW', b: '2' }) });
    assert.equal(good.code, 0, good.err);
    assert.match(good.out, /and with the code/);
    const wrong = await spy(['--base-ref', 'main', '--compute'], { compute: async () => ({ a: 'OTHER', b: '2' }) });
    assert.equal(wrong.code, 1);
    assert.match(wrong.err, /computed from the code/);
  });
});

describe('registry-check CLI', () => {
  const run = async (root, args = []) => { const c = collect(); const code = await registryCheck(args, { out: c.o, err: c.e, warn: c.e, env: { TEAMWAIN_PROJECT_ROOT: root }, cwd: root }); return { code, out: c.out.join('\n'), err: c.err.join('\n') }; };
  // The fixture codebase root is `backend` (a codebase named `backend`), so the registry records say so.
  const GOOD = { ...REGISTRY, functions: REGISTRY.functions.map((f) => ({ ...f, codebase: 'backend' })) };
  const registryText = (reg = GOOD) => formatRegistry(reg);

  test('deploy-none = nothing to check (exit 0); --fix and --self-test are refused (not part of the port, never silently skipped)', async () => {
    const root = copyProject();
    const r = await run(root);
    assert.equal(r.code, 0);
    assert.match(r.out, /nothing to check/);
    assert.equal((await run(root, ['--fix'])).code, 2);
    assert.equal((await run(root, ['--self-test'])).code, 2);
  });
  test('firebase project: registry == code passes and says that the frozen isolation is off; a missing / extra function and a bad format fail', async () => {
    const ok = makeProject({ 'deploy/registry.json': registryText() });
    const pass = await run(ok);
    assert.equal(pass.code, 0, pass.err);
    assert.ok(pass.out.includes(FROZEN_OFF), 'the run states that the frozen-copy isolation is off (no setting)');
    assert.doesNotMatch(pass.out, /not ported yet/);
    const dropped = makeProject({ 'deploy/registry.json': registryText({ ...GOOD, functions: GOOD.functions.slice(1) }) });
    const r1 = await run(dropped);
    assert.equal(r1.code, 1);
    assert.match(r1.err, /exported function is missing from the registry/);
    const ghost = makeProject({ 'deploy/registry.json': registryText({ ...GOOD, functions: [...GOOD.functions, { ...GOOD.functions[1], name: 'fnGhost' }] }) });
    assert.match((await run(ghost)).err, /in the registry but not in the code/);
    const badFormat = makeProject({ 'deploy/registry.json': `${JSON.stringify(GOOD, null, 2)}\n` });
    const r3 = await run(badFormat);
    assert.equal(r3.code, 1);
    assert.match(r3.err, /\[format\]/);
  });
  test('config problems are exit 2, never "clean": no registry file configured, unreadable data', async () => {
    const noFile = makeProject({ 'teamwain.config.json': { ...CONFIG, files: { ...CONFIG.files, functionsRegistry: undefined } } });
    assert.equal((await run(noFile)).code, 2);
    const broken = makeProject({ 'deploy/registry.json': '{not json' });
    assert.equal((await run(broken)).code, 2);
  });
  test('the CLI entry runs as a process (module graph resolves from any cwd)', () => {
    const root = copyProject();
    const r = spawnSync(process.execPath, [join(REPO_ROOT, 'scripts/workflows/registry-check.mjs')], { cwd: tmpdir(), env: { PATH: process.env.PATH, TEAMWAIN_PROJECT_ROOT: root }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  });
});
