// T5d: the runner of the adapter `command` (lib/run.mjs) with an injected process runner and fetch: no process is started, no network is used.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { starterConfig } from '#core/init/init.mjs';
import { TOKEN_VAR, childEnv, main } from '../lib/run.mjs';
import { resolveOptions } from '../lib/options.mjs';

function project(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-dc-'));
  const cfg = starterConfig({ repo: 'acme/web', deploy: 'command' });
  cfg.adapterOptions['deploy-command'] = { deployCommand: ['npx', 'vercel', 'deploy', '--prod'], buildCommand: ['npm', 'run', 'build'], rollbackCommand: ['npx', 'vercel', 'rollback'], tokenEnv: 'VERCEL_TOKEN', tokenSecret: 'VERCEL_TOKEN', environment: 'deploy-command', smokeUrl: 'https://example.com/health', env: { VERCEL_ORG_ID: 'team_1' }, ...opts };
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(cfg));
  return dir;
}
const io = (extra = {}) => {
  const calls = []; const out = []; const errs = [];
  return { calls, out, errs, io: { log: (m) => out.push(m), err: (m) => errs.push(m), run: (cmd, args, cwd, env) => { calls.push({ cmd, args, cwd, env }); return { status: 0 }; }, sleep: async () => {}, env: { PATH: '/bin', [TOKEN_VAR]: 'secret-value' }, ...extra } };
};
const run = async (dir, which, x, extra = []) => main([`--which=${which}`, `--config=${join(dir, 'teamwain.config.json')}`, ...extra], x.io);

describe('commands run without a shell and the token only where it belongs', () => {
  test('build: no token (neither carrier nor tokenEnv), plain env from the config', async () => {
    const dir = project(); const x = io();
    assert.equal(await run(dir, 'build', x), 0);
    const { cmd, args, env } = x.calls[0];
    assert.equal(cmd, 'npm'); assert.deepEqual(args, ['run', 'build']);
    assert.equal(env[TOKEN_VAR], undefined); assert.equal(env.VERCEL_TOKEN, undefined); assert.equal(env.VERCEL_ORG_ID, 'team_1');
    assert.ok(!JSON.stringify([x.out, x.errs]).includes('secret-value'));
    rmSync(dir, { recursive: true });
  });
  test('deploy: the token reaches the child under tokenEnv, the carrier does not; the argv is passed as is', async () => {
    const dir = project(); const x = io();
    assert.equal(await run(dir, 'deploy', x), 0);
    const { cmd, args, env } = x.calls[0];
    assert.equal(cmd, 'npx'); assert.deepEqual(args, ['vercel', 'deploy', '--prod']);
    assert.equal(env.VERCEL_TOKEN, 'secret-value'); assert.equal(env[TOKEN_VAR], undefined);
    assert.ok(!JSON.stringify([x.out, x.errs]).includes('secret-value'));
    rmSync(dir, { recursive: true });
  });
  test('deploy / rollback without the token = exit 1, nothing runs', async () => {
    const dir = project();
    for (const which of ['deploy', 'rollback']) { const x = io({ env: { PATH: '/bin' } }); assert.equal(await run(dir, which, x), 1, which); assert.equal(x.calls.length, 0); }
    rmSync(dir, { recursive: true });
  });
  test('a project without a token needs none; a failing command = exit 1; a start error = exit 1', async () => {
    const dir = project({ tokenEnv: null, tokenSecret: null });
    assert.equal(await run(dir, 'deploy', io({ env: { PATH: '/bin' } })), 0);
    assert.equal(await run(dir, 'deploy', io({ run: () => ({ status: 3 }) })), 1);
    assert.equal(await run(dir, 'deploy', io({ run: () => ({ error: Object.assign(new Error('x'), { code: 'ENOENT' }) }) })), 1);
    rmSync(dir, { recursive: true });
  });
  test('rollback runs the rollbackCommand with the token; without one it is NOT available (exit 1)', async () => {
    const dir = project(); const x = io();
    assert.equal(await run(dir, 'rollback', x), 0); assert.deepEqual(x.calls[0].args, ['vercel', 'rollback']); assert.equal(x.calls[0].env.VERCEL_TOKEN, 'secret-value');
    const dir2 = project({ rollbackCommand: null }); const y = io();
    assert.equal(await run(dir2, 'rollback', y), 1); assert.equal(y.calls.length, 0); assert.match(y.errs.join(), /not available/);
    rmSync(dir, { recursive: true }); rmSync(dir2, { recursive: true });
  });
  test('an optional build command is skipped when not configured', async () => {
    const dir = project({ buildCommand: null }); const x = io();
    assert.equal(await run(dir, 'build', x), 0); assert.equal(x.calls.length, 0);
    rmSync(dir, { recursive: true });
  });
  test('childEnv never leaks the carrier and never lets the config env override the token', () => {
    const o = resolveOptions({ config: { adapterOptions: { 'deploy-command': { deployCommand: ['x'], tokenEnv: 'T_VAR', tokenSecret: 'S', env: { A: 'b' } } } } });
    assert.deepEqual(childEnv(o, { [TOKEN_VAR]: 't', T_VAR: 'stale', K: 'v' }, { withToken: false }), { K: 'v', A: 'b' });
    assert.deepEqual(childEnv(o, { [TOKEN_VAR]: 't', K: 'v' }, { withToken: true }), { K: 'v', A: 'b', T_VAR: 't' });
  });
});

describe('check and usage', () => {
  test('check prints the plan and writes the outputs of the workflow', async () => {
    const dir = project(); const x = io(); const out = join(dir, 'gh-output');
    x.io.env.GITHUB_OUTPUT = out;
    assert.equal(await run(dir, 'check', x, ['--github-output']), 0);
    assert.equal(readFileSync(out, 'utf8'), 'unit=app\nhas-build=true\nhas-smoke=true\nhas-rollback=true\n');
    assert.equal(x.calls.length, 0);
    rmSync(dir, { recursive: true });
  });
  test('a shell in the config = exit 2 (nothing runs); unknown --which = exit 2', async () => {
    const dir = project({ deployCommand: ['sh', '-c', 'x'] }); const x = io();
    assert.equal(await run(dir, 'deploy', x), 2); assert.equal(x.calls.length, 0);
    assert.equal(await main(['--which=nope'], io().io), 2);
    rmSync(dir, { recursive: true });
  });
});

describe('smoke: HTTPS, status 200, no redirect', () => {
  const smoke = async (answers) => {
    const dir = project(); const x = io(); const seen = [];
    x.io.fetchImpl = async (url, o) => { seen.push({ url, redirect: o.redirect }); const a = answers.shift(); if (a === 'throw') throw new Error('boom'); return { status: a }; };
    const code = await run(dir, 'smoke', x); rmSync(dir, { recursive: true });
    return { code, seen, errs: x.errs };
  };
  test('200 passes at once; the request does not follow redirects', async () => { const r = await smoke([200]); assert.equal(r.code, 0); assert.equal(r.seen.length, 1); assert.equal(r.seen[0].redirect, 'manual'); });
  test('retries after a not-yet-ready answer', async () => { const r = await smoke([503, 'throw', 200]); assert.equal(r.code, 0); assert.equal(r.seen.length, 3); });
  test('a redirect (301 / 302) is a failure after all attempts', async () => { const r = await smoke([302, 302, 302, 302, 302]); assert.equal(r.code, 1); assert.equal(r.seen.length, 5); });
  test('no smokeUrl = skipped', async () => { const dir = project({ smokeUrl: null }); const x = io(); assert.equal(await run(dir, 'smoke', x), 0); rmSync(dir, { recursive: true }); });
});
