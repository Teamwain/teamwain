// T2g4b3w (#123): port of the upstream new-fn-input.test.mjs and of the workflow part of iam-preflight.test.mjs: the REAL step "Check the inputs" of teamwain-deploy-new-fn.yml is taken out of the YAML and run by
// bash (no copy of the logic in the test). The only process started is `bash` over the validation script; nothing here starts a workflow or touches a network. Structure rules: deploy-new-fn.test.mjs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WF_DIR, read, stripComments, jobsOf } from './wf-helpers.mjs';

const TEXT = read(join(WF_DIR, 'teamwain-lib-deploy-new-fn.yml'));
const CODE = stripComments(TEXT);
const NF_MAX_FUNCTIONS = 6;
const SERVICE = "service_account: ${{ env.IN_DRY_RUN == 'false' && inputs.admin-deployer-sa || inputs.reader-sa }}";
const stepsOf = (block) => block.split(/\n {6}- /).slice(1).map((s) => `- ${s}`);
const stepNamed = (block, re) => stepsOf(block).find((s) => re.test(/name: (.*)/.exec(s)?.[1] ?? ''));
const jobOf = (t, id) => jobsOf(t)[id] ?? '';

// The REAL validation step of the workflow is run by bash (like the upstream new-fn-input.test.mjs): no copy of the logic in the test.
function stepScript(name, env = {}) {
  const step = stepNamed(jobOf(TEXT, 'guard'), new RegExp(name));
  const lines = step.split('\n');
  const r = lines.findIndex((l) => /^ {8}run: \|$/.test(l));
  assert.ok(r >= 0, 'the step has a run block');
  return lines.slice(r + 1).map((l) => l.slice(10)).join('\n');
}
const GOOD = {
  IN_LIST_HASH: '', IN_REQUEST_SHA: '', IN_APPROVAL_ENV: 'approval', IN_PROJECT: 'demo-project-1', IN_WIF: 'projects/123/locations/global/workloadIdentityPools/pool/providers/prov',
  IN_ADMIN_SA: 'admin-deployer@demo-project-1.iam.gserviceaccount.com', IN_READER_SA: 'reader-sa@demo-project-1.iam.gserviceaccount.com', IN_ROLE: 'roles/iam.serviceAccountUser', IN_CALLER: 'deploy-new-fn.yml',
  IN_TZ: 'Europe/Prague', IN_FPDIR: 'ops/fingerprints', IN_BUILD_LIST: 'ops/build-sa-migrated.json', IN_LINE: 'FOO=bar', IN_DEFAULTS: 'ops/live-env.json', IN_ROTATED: '', IN_NODE_OPTIONS: '',
};
function runCheck(raw, patch = {}, script = stepScript('Check the inputs')) {
  const dir = mkdtempSync(join(tmpdir(), 'newfn-input-'));
  const out = join(dir, 'out');
  writeFileSync(out, '');
  const r = spawnSync('bash', ['-e', '-c', script], { env: { PATH: process.env.PATH, ...GOOD, IN_FUNCTION_RAW: raw, ...patch, GITHUB_OUTPUT: out }, encoding: 'utf8' });
  return { code: r.status, output: readFileSync(out, 'utf8') };
}

describe('new-fn deploy workflow: the real step "Check the inputs" (run by bash)', () => {
  // parity: krok existuje a čte jen IN_FUNCTION_RAW (surový vstup), výstup fn jde dál
  test('the step exists, reads only IN_FUNCTION_RAW (the raw input) and the output fn goes on; the strict regex stays', () => {
    const s = stepScript('Check the inputs');
    assert.match(s, /\^\[A-Za-z0-9_\]\+\(,\[A-Za-z0-9_\]\+\)\{0,5\}\$/);
    assert.equal(NF_MAX_FUNCTIONS, 6);
    assert.match(s, /at most 6 names/);
    assert.match(CODE, /IN_FUNCTION_RAW: \$\{\{ inputs\.function \}\}/);
    assert.match(CODE, /fn: \$\{\{ steps\.fn\.outputs\.fn \}\}/);
    assert.equal((CODE.match(/IN_FUNCTION: \$\{\{ needs\.guard\.outputs\.fn \}\}/g) ?? []).length, 3, 'every job after the guard takes the trimmed name, never the raw input');
    assert.equal(runCheck('platform_x1').code, 0);
  });
  // parity: mezera / tabulátor / konec řádku na okrajích → projde, oříznuté jméno ve výstupu i v env
  test('white space at the edges (space, tab, newline) passes and the trimmed name is in the output', () => {
    for (const raw of ['newFn ', ' newFn', '\tnewFn  ', 'newFn\n', 'platform_x1']) {
      const r = runCheck(raw);
      assert.equal(r.code, 0, `${JSON.stringify(raw)} passes`);
      assert.equal(r.output, `fn=${raw.trim()}\nhash=\nsha=\n`);
    }
  });
  // parity: #1084: seznam a,b,c (≤ 6 jmen, bez mezer) projde celý; ověření otisku dělá další krok guardu
  test('a list a,b,c (at most 6 names, no spaces) passes whole; the hash is verified by the next step of the guard', () => {
    const six = Array.from({ length: NF_MAX_FUNCTIONS }, (_, i) => `f${i}`).join(',');
    for (const raw of ['a,b', ' a,b,c ', six]) { const r = runCheck(raw, { IN_LIST_HASH: '0123456789abcdef', IN_REQUEST_SHA: 'a'.repeat(40) }); assert.equal(r.code, 0, raw); assert.equal(r.output, `fn=${raw.trim()}\nhash=0123456789abcdef\nsha=${'a'.repeat(40)}\n`); }
  });
  // parity: mezera uvnitř, mezera u čárky, prázdné jméno, 7 jmen (> NF_MAX_FUNCTIONS), prázdno, nepovolené znaky → chyba, nic se nezapíše
  test('a space inside, a space at the comma, an empty name, 7 names, empty, forbidden characters -> an error and nothing is written; every other input is validated too', () => {
    const seven = Array.from({ length: NF_MAX_FUNCTIONS + 1 }, (_, i) => `f${i}`).join(',');
    for (const raw of ['a b', 'a, b', 'a ,b', ',a', 'a,', 'a,,b', seven, ' a  b ', '', '   ', 'a\nb', 'a;b', 'a$(id)', 'fn-x']) {
      const r = runCheck(raw);
      assert.notEqual(r.code, 0, `${JSON.stringify(raw)} is refused`);
      assert.equal(r.output, '');
    }
    for (const patch of [{ IN_LIST_HASH: 'xyz' }, { IN_REQUEST_SHA: 'abc' }, { IN_APPROVAL_ENV: 'a b' }, { IN_PROJECT: 'A;b' }, { IN_WIF: 'projects/x' }, { IN_ADMIN_SA: 'x@evil.com' }, { IN_READER_SA: 'a b' }, { IN_ROLE: 'owner' },
      { IN_CALLER: '../x.yml' }, { IN_TZ: 'Europe/Prague;ls' }, { IN_FPDIR: '../x' }, { IN_FPDIR: 'a/' }, { IN_BUILD_LIST: '/etc/passwd' }, { IN_LINE: 'foo=bar' }, { IN_LINE: 'A=$(id)' }, { IN_DEFAULTS: 'a/../b' }, { IN_ROTATED: 'a b' }, { IN_NODE_OPTIONS: '$(id)' }]) {
      const r = runCheck('newFn', patch);
      assert.notEqual(r.code, 0, `${JSON.stringify(patch)} is refused`);
      assert.equal(r.output, '');
    }
    assert.equal(runCheck('newFn', { IN_APPROVAL_ENV: '' }).code, 0, 'an empty environment passes the check (the guard step refuses a REAL run without it)');
  });
  // parity: sebetest: bez ořezu by jméno s mezerou neprošlo (test opravdu spouští krok)
  test('self-test: without the trimming a name with a space would not pass (the test really runs the step)', () => {
    const s = stepScript('Check the inputs');
    const noTrim = s.replace(/^fn="\$\{IN_FUNCTION_RAW#.*\n/m, 'fn="$IN_FUNCTION_RAW"\n').replace(/^fn="\$\{fn%.*\n/m, '');
    assert.notEqual(noTrim, s);
    assert.notEqual(runCheck('newFn ', {}, noTrim).code, 0);
    assert.equal(runCheck('newFn ').code, 0);
  });
  // parity: #1084: workflow deploy-new-fn volá preflight s profilem new-fn-deploy pod účtem, který profil uvádí
  test('the preflight: the profile new-fn-deploy for a real run (the admin deployer logs in), admin-dryrun for a dry run (the reader); both accounts are passed to the CLI', () => {
    const pre = stepNamed(jobOf(TEXT, 'iam-preflight'), /Permissions of the real run/);
    assert.match(pre, /--profile \$\{\{ inputs\.dry-run == 'false' && 'new-fn-deploy' \|\| 'admin-dryrun' \}\}/);
    assert.match(pre, /--functions \$\{\{ needs\.guard\.outputs\.fn \}\} --admin-deployer=\$\{\{ inputs\.admin-deployer-sa \}\} --reader=\$\{\{ inputs\.reader-sa \}\} --act-as-role=\$\{\{ inputs\.act-as-role \}\}/);
    assert.match(stepNamed(jobOf(TEXT, 'iam-preflight'), /Login/), new RegExp(SERVICE.replace(/[$.{}|&'()]/g, '\\$&')));
    assert.match(read(join(WF_DIR, '..', '..', 'adapters/deploy-firebase/bin/iam-preflight.mjs')), /new-fn-deploy/);
  });
});
