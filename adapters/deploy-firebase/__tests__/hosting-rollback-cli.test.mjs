// Ported from <upstream> scripts/deploy/__tests__/hosting-rollback.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md): the CLI half (T2g4b2, #104).
// The CLI of the manual hosting rollback with a FAKE Hosting API (no network): arguments, the token from the environment variable, GITHUB_OUTPUT, the sites from the project config.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { API } from '../lib/hosting-rollback.mjs';
import { main, parseArgs } from '../bin/hosting-rollback.mjs';

const SITE = 'acme-admin-1a2b';
const TOKEN = 'ya29.secret-token-value';
const v = (id) => `sites/${SITE}/versions/${id}`;
let clock = Date.parse('2026-11-13T10:00:00Z');
const rel = (id, { type = 'DEPLOY', status = 'FINALIZED' } = {}) => ({ name: `sites/${SITE}/channels/live/releases/r${id}`, type, releaseTime: new Date((clock -= 60_000)).toISOString(), version: { name: v(id), status } });

/** A fake Hosting API: keeps the list of releases (newest first); a POST adds a ROLLBACK on top when `postWorks`. */
function fakeApi(releases, { postWorks = true, status = 200 } = {}) {
  const calls = [];
  const state = [...releases];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, auth: init.headers.Authorization });
    if (status !== 200) return { ok: false, status, json: async () => ({ error: { message: `denied for ${TOKEN}` } }) };
    if (init.method === 'GET') return { ok: true, status: 200, json: async () => ({ releases: [...state].reverse() }) };
    const versionName = decodeURIComponent(new URL(url).searchParams.get('versionName'));
    const r = { name: `sites/${SITE}/channels/live/releases/new`, type: 'ROLLBACK', releaseTime: '2026-11-13T12:00:00Z', version: { name: versionName, status: 'FINALIZED' } };
    if (postWorks) state.unshift(r);
    return { ok: true, status: 200, json: async () => r };
  };
  return { fetchImpl, calls };
}

function project(targets = { admin: { dir: 'apps/admin', site: SITE }, web: 'apps/web' }) {
  const dir = mkdtempSync(join(tmpdir(), 'hrc-'));
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo' }, adapterOptions: { 'deploy-firebase': { projectId: 'demo-project-1', hostingTargets: targets } } }));
  return dir;
}
async function run(dir, argv, { env = { GCP_ACCESS_TOKEN: TOKEN }, api = fakeApi([rel('c3'), rel('b2')]) } = {}) {
  const out = []; const err = [];
  const code = await main(['--config', join(dir, 'teamwain.config.json'), ...argv], { env, fetchImpl: api.fetchImpl, log: (l) => out.push(l), stderr: (l) => err.push(l) });
  return { code, out: out.join('\n'), err: err.join('\n'), api };
}

test('CLI argumenty: neznámý site, --apply bez --expect, token z argumentu nejde', async () => {
  assert.throws(() => parseArgs(['--site', 'web', '--apply']), /--expect/);
  assert.throws(() => parseArgs(['--site', 'web', '--plan', '--apply']), /only one of/);
  assert.throws(() => parseArgs(['--site', 'web', '--plan', '--token', 'x']), /unknown argument/);
  assert.throws(() => parseArgs(['--site', 'web', '--plan', '--token=x']), /unknown argument/);
  assert.throws(() => parseArgs(['--plan']), /--site/);
  assert.throws(() => parseArgs(['--site', 'web']), /--plan or --apply/);
  assert.throws(() => parseArgs(['--site', 'web', '--plan', '--expect', 'web-b2']), /only with --apply/);
  assert.throws(() => parseArgs(['--site', '--plan']), /--site needs a value/);
  assert.deepEqual(parseArgs(['--site=web', '--apply', '--expect=web-b2', '--config', 'x.json']), { site: 'web', mode: 'apply', expect: 'web-b2' });
  const dir = project();
  try {
    const r = await run(dir, ['--site', 'blog', '--plan']);
    assert.equal(r.code, 1);
    assert.match(r.err, /unknown site "blog" \(allowed: admin, web\)/);
    assert.equal(r.api.calls.length, 0, 'an unknown site never reaches the API');
    assert.equal((await run(dir, ['--site', 'web', '--apply'])).code, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the sites are the targets of the project config (target -> site id); no target configured = a usage error', async () => {
  const dir = project();
  const none = project({});
  try {
    const r = await run(dir, ['--site', 'admin', '--plan']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.api.calls[0].url, new RegExp(`^${API}/sites/${SITE}/channels/live/releases\\?`));
    const web = await run(dir, ['--site', 'web', '--plan']);
    assert.match(web.api.calls[0].url, /\/sites\/web\/channels\/live/, 'a plain directory: the target name is the site id');
    const n = await run(none, ['--site', 'admin', '--plan']);
    assert.equal(n.code, 2);
    assert.match(n.err, /no hosting target is configured/);
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(none, { recursive: true, force: true }); }
});

// parity: plan: jen GET, výstup do GITHUB_OUTPUT
test('plan: only GET, the outputs go to GITHUB_OUTPUT, the token is in no output', async () => {
  const dir = project();
  try {
    const go = join(dir, 'out');
    const r = await run(dir, ['--site', 'admin', '--plan'], { env: { GCP_ACCESS_TOKEN: TOKEN, GITHUB_OUTPUT: go } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.api.calls.map((c) => c.method), ['GET']);
    assert.equal(r.api.calls[0].auth, `Bearer ${TOKEN}`);
    const o = readFileSync(go, 'utf8');
    assert.match(o, /^approval=admin-b2$/m);
    assert.match(o, new RegExp(`^current=${v('c3')}$`, 'm'));
    assert.match(o, new RegExp(`^target=${v('b2')}$`, 'm'));
    assert.match(o, /^target_time=/m);
    assert.ok(!r.out.includes(TOKEN));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('apply with the right --expect: GET, one POST of the target version, GET and the check; a wrong --expect = no POST', async () => {
  const dir = project();
  try {
    const ok = await run(dir, ['--site', 'admin', '--apply', '--expect', 'admin-b2']);
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.api.calls.map((c) => c.method), ['GET', 'POST', 'GET'], 'plan GET, POST, verifying GET');
    assert.equal(new URL(ok.api.calls[1].url).searchParams.get('versionName'), v('b2'));
    assert.match(ok.out, /rolled back: acme-admin-1a2b/);
    const wrong = await run(dir, ['--site', 'admin', '--apply', '--expect', 'admin-zz9']);
    assert.equal(wrong.code, 1);
    assert.match(wrong.err, /the state changed, a new approval is needed/);
    assert.deepEqual(wrong.api.calls.map((c) => c.method), ['GET']);
    const lost = await run(dir, ['--site', 'admin', '--apply', '--expect', 'admin-b2'], { api: fakeApi([rel('c3'), rel('b2')], { postWorks: false }) });
    assert.equal(lost.code, 1);
    assert.match(lost.err, /after the rollback the live version is/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the token: from the variable named by --token-env, never an argument; a missing token ends with exit 2 before any call; HTTP errors carry the code and never the token', async () => {
  const dir = project();
  try {
    const custom = await run(dir, ['--site', 'admin', '--plan', '--token-env', 'MY_TOKEN'], { env: { MY_TOKEN: TOKEN } });
    assert.equal(custom.code, 0, custom.err);
    for (const env of [{}, { GCP_ACCESS_TOKEN: '' }]) {
      const r = await run(dir, ['--site', 'admin', '--plan'], { env });
      assert.equal(r.code, 2);
      assert.equal(r.api.calls.length, 0);
    }
    assert.equal((await run(dir, ['--site', 'admin', '--plan', '--token-env', 'bad name'])).code, 2);
    for (const status of [403, 503]) {
      const r = await run(dir, ['--site', 'admin', '--plan'], { api: fakeApi([], { status }) });
      assert.equal(r.code, 1);
      assert.match(r.err, new RegExp(`HTTP ${status}`));
      assert.ok(!r.err.includes(TOKEN) && !r.out.includes(TOKEN));
    }
    const nofetch = [];
    const code = await main(['--config', join(dir, 'teamwain.config.json'), '--site', 'admin', '--plan'], { env: { GCP_ACCESS_TOKEN: TOKEN }, stderr: (l) => nofetch.push(l) });
    assert.equal(code, 1, 'no injected client = an error, never a default client');
    assert.match(nofetch.join(), /fetchImpl was not injected/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
