// T14g3 (#367): Supabase keys in the secret scan. Fake keys are assembled at run time (nothing key-shaped rests in the repo).
// A secret key / service_role JWT / access token is a finding; a public key (sb_publishable_, anon JWT) is not. A value is never printed.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { cleanGateEnv } from '#core/checks/lib/clean-gate-env.mjs';
import { scanText, jwtClaims, isServiceRoleJwt } from '../secrets.mjs';
import { scanBuildOutput, formatFindings } from '../secret-scan.mjs';
import { makeProject } from './project-helper.mjs';

const SCRIPT = join(import.meta.dirname, '..', 'bin', 'secret-scan.mjs');
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const sig = 'Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZg';
const jwt = (role) => [b64({ alg: 'HS256', typ: 'JWT' }), b64({ iss: 'supabase', ref: 'abcdefghijklmnopqrst', role, iat: 1700000000, exp: 2000000000 }), sig].join('.');
const body = (n, seed = 3) => Array.from({ length: n }, (_, i) => 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'[(i * 7 + seed) % 36]).join('');
const KEYS = {
  secret: ['sb_', 'secret_', body(30)].join(''),
  token: ['sb', 'p_', '0123456789abcdef'.repeat(3).slice(0, 40)].join(''),
  serviceRole: jwt('service_role'),
  anon: jwt('anon'),
  authenticated: jwt('authenticated'),
  publishable: ['sb_', 'publishable_', body(30)].join(''),
};

describe('Supabase patterns', () => {
  test('secret key, access token and service_role JWT are findings with the right type and line', () => {
    const want = { secret: 'supabase-secret', token: 'supabase-token', serviceRole: 'supabase-service-role' };
    for (const [k, type] of Object.entries(want)) {
      const f = scanText(`line one\nconst k = '${KEYS[k]}';\n`);
      assert.equal(f.length, 1, `${k}: ${JSON.stringify(f)}`);
      assert.equal(f[0].type, type, k);
      assert.equal(f[0].line, 2, k);
      assert.deepEqual(Object.keys(f[0]).sort(), ['fp', 'line', 'prefix', 'type']);
      assert.equal(f[0].prefix.length, 4);
    }
  });
  test('public keys are NOT findings: anon / authenticated JWT and sb_publishable_', () => {
    for (const k of ['anon', 'authenticated', 'publishable']) assert.deepEqual(scanText(`key = "${KEYS[k]}"`), [], k);
  });
  test('the role is decoded: the word service_role alone is not a finding, a JWT with that role is', () => {
    assert.deepEqual(scanText('Never use the service_role key in the app. role: service_role'), []);
    assert.equal(isServiceRoleJwt(KEYS.serviceRole), true);
    assert.equal(isServiceRoleJwt(KEYS.anon), false);
    assert.equal(jwtClaims('not.a.jwt'), null);
    assert.equal(jwtClaims('a.b'), null);
    assert.equal(isServiceRoleJwt('eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0'), false, 'two parts only: not a JWT');
  });
  test('placeholders and short texts are not findings', () => {
    for (const t of ['sb_secret_xxxxxxxxxxxxxxxxxxxxxxxx', 'sb_secret_…', 'sb_secret_<your-key>', 'sbp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'sbp_', 'sb_secret_']) assert.deepEqual(scanText(t), [], t);
  });
  test('an other JWT (role not service_role, not valid JSON) is not a finding and does not throw', () => {
    assert.deepEqual(scanText(`eyJhbGciOiJIUzI1NiJ9.${Buffer.from('not json at all').toString('base64url')}.${sig}`), []);
  });
  test('the finding never carries the value: prefix is 4 chars, fp is a 12 hex digest', () => {
    const f = scanText(Object.values(KEYS).join('\n'));
    assert.equal(f.length, 3);
    const printed = JSON.stringify(f) + formatFindings(f.map((x) => ({ file: 'a', ...x })));
    for (const k of [KEYS.secret, KEYS.token, KEYS.serviceRole]) assert.equal(printed.includes(k.slice(0, 12)), false);
    assert.ok(f.every((x) => /^[0-9a-f]{12}$/.test(x.fp)));
  });
  test('mutation: dropping the role check (accepting every JWT) would flag the anon key; dropping the type would miss the secret', () => {
    // guards the test itself: the two outcomes must differ for the anon key and the service_role key
    assert.notEqual(scanText(KEYS.anon).length, scanText(KEYS.serviceRole).length);
  });
});

describe('build output (dist/) never holds a secret key', () => {
  const mk = () => mkdtempSync(join(tmpdir(), 'sb-build-'));
  const put = (dir, rel, text) => { const p = join(dir, rel); mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, text); };

  test('secret key, token and service_role JWT in dist/ are found; anon / publishable are not', () => {
    const dir = mk();
    try {
      put(dir, 'dist/assets/app.js', `var a='${KEYS.anon}',p='${KEYS.publishable}';`);
      assert.deepEqual(scanBuildOutput(dir), []);
      put(dir, 'dist/assets/chunk.js', `var s='${KEYS.secret}';`);
      put(dir, 'dist/index.html', `<script>window.k='${KEYS.serviceRole}'</script>\n<!-- ${KEYS.token} -->`);
      const f = scanBuildOutput(dir);
      assert.deepEqual(f.map((x) => `${x.file}:${x.type}`).sort(), ['dist/assets/chunk.js:supabase-secret', 'dist/index.html:supabase-service-role', 'dist/index.html:supabase-token']);
      assert.equal(JSON.stringify(f).includes(KEYS.secret.slice(0, 12)), false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('a missing dist/ is fine; symlinks are not followed; other build dirs can be passed', () => {
    const dir = mk();
    try {
      assert.deepEqual(scanBuildOutput(dir), []);
      put(dir, 'outside.txt', KEYS.secret);
      mkdirSync(join(dir, 'dist'));
      symlinkSync(join(dir, 'outside.txt'), join(dir, 'dist', 'link.txt'));
      assert.deepEqual(scanBuildOutput(dir), []);
      put(dir, 'out/x.js', KEYS.secret);
      assert.equal(scanBuildOutput(dir, ['out']).length, 1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('CLI: a secret key in an IGNORED dist/ fails the gate (exit 1) without printing the value; a clean dist/ passes', () => {
    const dir = makeProject();
    try {
      put(dir, 'src/a.md', 'nothing here\n');
      put(dir, 'dist/app.js', 'var ok = 1;\n');
      const ok = spawnSync(process.execPath, [SCRIPT, `--root=${dir}`], { encoding: 'utf8', env: cleanGateEnv() });
      assert.equal(ok.status, 0, ok.stdout + ok.stderr);
      put(dir, 'dist/app.js', `var s='${KEYS.secret}';\n`);
      const bad = spawnSync(process.execPath, [SCRIPT, `--root=${dir}`], { encoding: 'utf8', env: cleanGateEnv() });
      assert.equal(bad.status, 1, bad.stdout + bad.stderr);
      const out = bad.stdout + bad.stderr;
      assert.match(out, /dist\/app\.js:1\s+supabase-secret\s+sb_s/);
      assert.equal(out.includes(KEYS.secret.slice(0, 14)), false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('mutation: with no build dirs the same file passes (the dist/ scan is what catches it)', () => {
    const dir = mk();
    try {
      put(dir, 'dist/app.js', KEYS.secret);
      assert.equal(scanBuildOutput(dir, []).length, 0);
      assert.equal(scanBuildOutput(dir).length, 1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
