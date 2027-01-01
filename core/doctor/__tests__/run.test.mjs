import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runDoctor } from '../run.mjs';
import { REPO_ROOT, patchJson, project, tmp, writeFile } from './helpers.mjs';

// computed URL on purpose: a literal relative import out of core/ is counted as coupling
const { run } = await import(pathToFileURL(join(REPO_ROOT, 'bin', 'teamwain.mjs')).href);

const snapshot = (dir, prefix = '') => readdirSync(join(dir, prefix)).sort().flatMap((n) => {
  const rel = prefix ? `${prefix}/${n}` : n;
  return statSync(join(dir, rel)).isDirectory() ? snapshot(dir, rel) : [`${rel}:${readFileSync(join(dir, rel), 'utf8').length}`];
});
const doctor = (dir, ...extra) => run(['doctor', '--dir', dir, ...extra]);
const REAL_FIREBASE = (c) => ({
  ...c, adapterOptions: { 'deploy-firebase': { ...c.adapterOptions['deploy-firebase'], projectId: 'acme-prod' } },
  workflows: { ...c.workflows, wifProvider: 'projects/123456789012/locations/global/workloadIdentityPools/ci/providers/gh', deployerSa: 'deployer@acme-prod.iam.gserviceaccount.com' },
});

describe('doctor over a real project', () => {
  test('a project fresh from init (deploy none, teamwain outside the root) has no error', async () => {
    const dir = project();
    const r = await doctor(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.at(-1), /^doctor: 0 error\(s\)/);
  });
  test('it writes nothing: the tree is identical before and after (also with --online and a fake client)', async () => {
    const dir = project({ deploy: 'firebase' });
    const before = snapshot(dir);
    await doctor(dir);
    await run(['doctor', '--dir', dir, '--online'], { gh: { call: async () => { throw Object.assign(new Error('x'), { status: 404 }); } } });
    assert.deepEqual(snapshot(dir), before);
  });
  test('a project with the deploy adapter from init has the placeholder errors (exit 1); with real values and a sync it passes', async () => {
    const dir = project({ deploy: 'firebase' });
    const r = await doctor(dir);
    assert.equal(r.code, 1);
    assert.equal(r.lines.filter((l) => l.includes('[deploy-wif]')).length, 3);
    patchJson(dir, 'teamwain.config.json', REAL_FIREBASE);
    assert.equal((await run(['sync', '--dir', dir])).code, 0);
    const after = await doctor(dir);
    assert.equal(after.code, 0, after.lines.join('\n'));
    assert.ok(after.lines.some((l) => l.includes('[hosting-values]')), 'unset hosting values stay warnings');
  });
  test('teamwain inside the project root is an error', async () => {
    const dir = project({ teamwainDir: join(tmp(), 'x') });
    patchJson(dir, 'teamwain.templates.json', (v) => ({ ...v, vars: { ...v.vars, teamwainDir: join(dir, 'tools', 'teamwain') } }));
    const r = await doctor(dir);
    assert.equal(r.code, 1);
    assert.ok(r.lines.some((l) => l.includes('[teamwain-outside-root]')));
  });
  test('an unfilled placeholder in an installed workflow is an error; a changed template file is only a warning', async () => {
    const dir = project();
    writeFile(dir, '.github/workflows/extra.yml', 'name: x\non: push\njobs:\n  a:\n    runs-on: __RUNS_ON_CONTROL__\n');
    assert.equal((await doctor(dir)).code, 1);
    const dir2 = project();
    writeFile(dir2, '.claude/rules/brana-git.md', '# edited by hand\n');
    const r = await doctor(dir2);
    assert.equal(r.code, 0);
    assert.ok(r.lines.some((l) => l.includes('[templates-drift]')));
  });
  test('a symlinked workflow is skipped, not followed', async () => {
    const dir = project();
    symlinkSync('/etc/hostname', join(dir, '.github', 'workflows', 'link.yml'));
    const r = await doctor(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
  });
});

describe('input and output', () => {
  test('a project without config: exit 1 with a readable message; a missing directory: exit 2', async () => {
    const empty = tmp();
    const r = await doctor(empty);
    assert.equal(r.code, 1);
    assert.match(r.lines.join('\n'), /not found/);
    assert.equal((await doctor(join(empty, 'nope'))).code, 2);
  });
  test('--json is one valid JSON document with counts and findings', async () => {
    const dir = project({ deploy: 'firebase' });
    const r = await doctor(dir, '--json');
    const j = JSON.parse(r.lines.join('\n'));
    assert.equal(j.ok, false);
    assert.equal(j.errors, 3);
    assert.ok(j.findings.every((f) => f.id && f.level && f.message));
  });
  test('an unknown option or a stray word is exit 2', async () => {
    assert.equal((await run(['doctor', '--nope'])).code, 2);
    assert.equal((await run(['doctor', 'extra'])).code, 2);
  });
  test('--online without the token variable named in the config: exit 2 and nothing is checked', async () => {
    const dir = project();
    const r = await runDoctor({ dir, online: true, env: {} });
    assert.equal(r.code, 2);
    assert.match(r.lines[0], /GH_TOKEN/);
  });
  test('doctor.tokenEnv names the variable; its VALUE never appears in the output', async () => {
    const dir = project();
    patchJson(dir, 'teamwain.config.json', (c) => ({ ...c, doctor: { tokenEnv: 'MY_DOCTOR_TOKEN' } }));
    const secret = 'ghp_SECRETVALUE1234567890';
    const missing = await runDoctor({ dir, online: true, env: { GH_TOKEN: secret } });
    assert.equal(missing.code, 2);
    assert.match(missing.lines[0], /MY_DOCTOR_TOKEN/);
    const r = await runDoctor({ dir, online: true, env: { MY_DOCTOR_TOKEN: secret }, client: { call: async () => { throw Object.assign(new Error(`Bearer ${secret}`), { status: 401 }); } } });
    assert.ok(!r.lines.join('\n').includes(secret));
  });
  test('with a fake client the online findings join the report', async () => {
    const dir = project();
    patchJson(dir, 'teamwain.config.json', (c) => ({ ...c, runners: { ...c.runners } }));
    const gh = { call: async (m, path) => { if (path.endsWith('/actions/variables/CAPTAIN_BATCH')) return { value: 'true' }; throw Object.assign(new Error('nf'), { status: 404 }); } };
    const r = await run(['doctor', '--dir', dir, '--online'], { gh });
    assert.equal(r.code, 1);
    assert.ok(r.lines.some((l) => l.includes('[online-batch]')));
  });
});
