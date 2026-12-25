// T2d1 (port tests): the secret scan reads its allowlist from the project data file `files.publicEndpoints`; every problem of that file is an
// ERROR (exit 2), never a "clean" result; a symlink or `..` in `files.*` is refused.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { cleanGateEnv } from '#core/checks/lib/clean-gate-env.mjs';
import { fakeKeys, scanTree } from '../secret-scan.mjs';
import { scanText } from '../secrets.mjs';
import { loadSecretAllowlist } from '../registry.mjs';
import { makeProject } from './project-helper.mjs';

const SCRIPT = join(import.meta.dirname, '..', 'bin', 'secret-scan.mjs');
const scan = (dir) => spawnSync(process.execPath, [SCRIPT, `--root=${dir}`], { encoding: 'utf8', env: cleanGateEnv() });
const withProject = (data, fn, extra) => { const dir = makeProject(data, extra); try { return fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); } };
const keys = fakeKeys();
const put = (dir, rel, text) => { mkdirSync(join(dir, rel, '..'), { recursive: true }); writeFileSync(join(dir, rel), text); };

describe('secret-scan data file (fail closed)', () => {
  test('files.publicEndpoints not configured: empty allowlist, the scan runs', () => withProject(null, (dir) => {
    assert.deepEqual(loadSecretAllowlist(dir), { allowlist: [], source: null });
    assert.equal(scan(dir).status, 0);
  }));
  test('no teamwain.config.json: tool error, not clean', () => withProject(null, (dir) => {
    rmSync(join(dir, 'teamwain.config.json'));
    put(dir, 'a.md', 'nothing\n');
    const r = scan(dir);
    assert.equal(r.status, 2, r.stdout + r.stderr);
  }));
  test('configured but missing / not JSON / without secretAllowlist: exit 2', () => {
    withProject({ secretAllowlist: [] }, (dir) => { rmSync(join(dir, 'deploy', 'public-endpoints.json')); assert.equal(scan(dir).status, 2); });
    withProject({ secretAllowlist: [] }, (dir) => { writeFileSync(join(dir, 'deploy', 'public-endpoints.json'), '{ broken'); assert.equal(scan(dir).status, 2); });
    withProject({ guards: ['gate'] }, (dir) => { const r = scan(dir); assert.equal(r.status, 2); assert.match(r.stderr, /secretAllowlist/); });
    withProject([], (dir) => assert.equal(scan(dir).status, 2));
  });
  test('a symlink as the data file, `..` and an absolute path in files.* are refused', () => {
    withProject({ secretAllowlist: [] }, (dir) => {
      renameSync(join(dir, 'deploy', 'public-endpoints.json'), join(dir, 'deploy', 'real.json'));
      symlinkSync(join(dir, 'deploy', 'real.json'), join(dir, 'deploy', 'public-endpoints.json'));
      const r = scan(dir);
      assert.equal(r.status, 2, r.stdout + r.stderr);
      assert.match(r.stderr, /symlink/);
    });
    for (const bad of ['../outside.json', '/etc/passwd']) {
      withProject({ secretAllowlist: [] }, (dir) => {
        const cfg = JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));
        cfg.files.publicEndpoints = bad;
        writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(cfg));
        assert.equal(scan(dir).status, 2, bad);
      });
    }
  });
  test('the allowlist from the data file relieves exactly one value; a new key in the same file is still reported; the output has no value', () => {
    const f = scanText(`x ${keys.google}\n`)[0];
    const entry = { file: 'site/firebase.ts', type: 'google-api', fingerprint: f.fp, reason: 'public Firebase web apiKey (browser)' };
    withProject({ secretAllowlist: [entry] }, (dir) => {
      put(dir, 'site/firebase.ts', `const apiKey = '${keys.google}';\n`);
      const ok = scan(dir);
      assert.equal(ok.status, 0, ok.stdout + ok.stderr);
      put(dir, 'site/firebase.ts', `const apiKey = '${keys.google}';\nconst second = '${keys.google2}';\n`);
      const bad = scan(dir);
      assert.equal(bad.status, 1);
      assert.match(bad.stderr, /site\/firebase\.ts:2/);
      assert.equal((bad.stdout + bad.stderr).includes(keys.google2.slice(0, 10)), false);
      assert.deepEqual(scanTree(dir, [entry]).findings.map((x) => x.line), [2]);
    });
  });
  test('an allowlist entry that relieves nothing is a warning (delete it), not an error', () => withProject({ secretAllowlist: [{ file: 'gone.md', type: 'github', fingerprint: 'abcdef012345', reason: 'a deleted file, kept by mistake' }] }, (dir) => {
    put(dir, 'a.md', 'clean\n');
    const r = scan(dir);
    assert.equal(r.status, 0);
    assert.match(r.stderr, /relieved nothing/);
  }));
});
