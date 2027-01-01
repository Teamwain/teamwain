// T8i (issue #229): the credential of an ACCOUNT. `fire({ secretEnv })` takes the token from the environment variable of that NAME (codex, claude-routines); no `secretEnv` = the default variable.
// Synthetic credentials are assembled at run time (the secret scan reads the tree as text). No network: a fake fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSessionsClaudeRoutines } from '#adapters/sessions-claude-routines/index.mjs';
import { readOptions, readRoutineSecret } from '#adapters/sessions-claude-routines/lib/options.mjs';
import { createSessionsCodex } from '../index.mjs';

const GH_DEFAULT = ['gh', 'p'].join('') + '_SYNTHETICdefault0123456789abcd';
const GH_TEAM = ['gh', 'p'].join('') + '_SYNTHETICteam0123456789abcdefg';
const CL_DEFAULT = ['sk', 'ant', 'SYNTHETICdefaultkey'].join('-');
const CL_TEAM = ['sk', 'ant', 'SYNTHETICteamkey'].join('-');
const NOW = new Date('2026-12-11T10:00:00Z');
const spy = (status, json = {}) => { const seen = []; const f = async (url, init) => { seen.push({ url, init }); return { status, json: async () => json, headers: new Map() }; }; f.seen = seen; return f; };

const codex = (fetchImpl, env) => createSessionsCodex({ config: { project: { repo: 'acme/app', defaultBranch: 'main' }, adapterOptions: { 'sessions-codex': { codexHome: '/var/lib/teamwain-codex/home' } } }, env, fetchImpl, clock: () => NOW });
const routines = (fetchImpl, env) => createSessionsClaudeRoutines({ config: { adapterOptions: { 'sessions-claude-routines': { routines: { implementator: 'ROUTINE_IMPL' } } } }, env, fetchImpl, clock: () => NOW });

test('codex: the token of the account (secretEnv) is used instead of the default one', async () => {
  const f = spy(204);
  const r = await codex(f, { CODEX_DISPATCH_TOKEN: GH_DEFAULT, TEAM_CODEX_TOKEN: GH_TEAM }).fire({ routine: 'implementator', payload: '#7' }, { secretEnv: 'TEAM_CODEX_TOKEN' });
  assert.equal(r.fired, true);
  assert.equal(f.seen[0].init.headers.Authorization, `Bearer ${GH_TEAM}`);
});

test('codex: no secretEnv = the default variable (nothing changes without accounts)', async () => {
  const f = spy(204);
  await codex(f, { CODEX_DISPATCH_TOKEN: GH_DEFAULT, TEAM_CODEX_TOKEN: GH_TEAM }).fire({ routine: 'implementator', payload: '#7' });
  assert.equal(f.seen[0].init.headers.Authorization, `Bearer ${GH_DEFAULT}`);
});

test('codex: a missing variable of the account names the variable, never falls back to the default token, never calls the network', async () => {
  const f = spy(204);
  const r = await codex(f, { CODEX_DISPATCH_TOKEN: GH_DEFAULT }).fire({ routine: 'implementator', payload: '#7' }, { secretEnv: 'TEAM_CODEX_TOKEN' });
  assert.equal(r.fired, false);
  assert.match(r.error, /missing environment variable: TEAM_CODEX_TOKEN/);
  assert.equal(f.seen.length, 0);
  assert.equal(JSON.stringify(r).includes('SYNTHETIC'), false);
});

test('codex / routines: a secretEnv that is not a variable NAME (a pasted key) is refused and not echoed', async () => {
  for (const make of [() => codex(spy(204), { CODEX_DISPATCH_TOKEN: GH_DEFAULT }), () => routines(spy(200), { ROUTINE_IMPL: 'trig_SYNTHETIC0123', CLAUDE_ROUTINE_TOKEN: CL_DEFAULT })]) {
    const r = await make().fire({ routine: 'implementator', payload: '#7' }, { secretEnv: CL_TEAM });
    assert.equal(r.fired, false);
    assert.match(r.error, /secretEnv must be the NAME/);
    assert.equal(r.error.includes('SYNTHETIC'), false);
  }
});

test('claude-routines: the routine id stays per role, only the API key is the account\'s', async () => {
  const f = spy(200, { claude_code_session_id: 's1', claude_code_session_url: 'https://claude.ai/code/s1' });
  const r = await routines(f, { ROUTINE_IMPL: 'trig_SYNTHETIC0123', CLAUDE_ROUTINE_TOKEN: CL_DEFAULT, TEAM_CLAUDE_KEY: CL_TEAM }).fire({ routine: 'implementator', payload: '#7' }, { secretEnv: 'TEAM_CLAUDE_KEY' });
  assert.equal(r.fired, true);
  assert.equal(f.seen[0].init.headers['x-api-key'] ?? f.seen[0].init.headers.Authorization?.replace('Bearer ', ''), CL_TEAM);
  assert.match(f.seen[0].url, /trig_SYNTHETIC0123/);
});

test('claude-routines: readOptions with a secretEnv replaces the per-role variables too (readiness probe of an account); a missing one is named', () => {
  const config = { adapterOptions: { 'sessions-claude-routines': { routines: { implementator: 'ROUTINE_IMPL' }, tokenEnvByRole: { implementator: 'ROLE_KEY' } } } };
  const env = { ROUTINE_IMPL: 'trig_SYNTHETIC0123', CLAUDE_ROUTINE_TOKEN: CL_DEFAULT, ROLE_KEY: CL_DEFAULT, TEAM_CLAUDE_KEY: CL_TEAM };
  assert.equal(readRoutineSecret(readOptions({ config, secretEnv: 'TEAM_CLAUDE_KEY' }), 'implementator', env).token, CL_TEAM);
  assert.equal(readRoutineSecret(readOptions({ config }), 'implementator', env).token, CL_DEFAULT);
  assert.match(readRoutineSecret(readOptions({ config, secretEnv: 'OTHER_KEY' }), 'implementator', env).error, /missing environment variable\(s\): OTHER_KEY/);
  assert.throws(() => readOptions({ config, secretEnv: CL_TEAM }), (e) => /NAME of an environment variable/.test(e.message) && !e.message.includes('SYNTHETIC'));
});

test('github-copilot / agent-cli / codex: readOptions takes the account variable (the other adapters of the family behave the same)', async () => {
  const { readOptions: copilot } = await import('#adapters/sessions-github-copilot/lib/options.mjs');
  const { readOptions: cli } = await import('#adapters/sessions-agent-cli/lib/options.mjs');
  const project = { repo: 'acme/app', defaultBranch: 'main' };
  assert.equal(copilot({ config: { project }, secretEnv: 'TEAM_COPILOT_TOKEN' }).assignTokenEnv, 'TEAM_COPILOT_TOKEN');
  assert.throws(() => copilot({ config: { project }, secretEnv: GH_TEAM }), (e) => /NAME of an environment variable/.test(e.message) && !e.message.includes('SYNTHETIC'));
  const opts = { agent: 'aider', auth: 'api-key', runsOn: 'ubuntu-24.04', agentVersion: '0.86.1', apiKeyEnv: 'AIDER_KEY' };
  assert.equal(cli({ config: { project, adapterOptions: { 'sessions-agent-cli': opts } }, secretEnv: 'TEAM_CLI_TOKEN' }).dispatchTokenEnv, 'TEAM_CLI_TOKEN');
  assert.throws(() => cli({ config: { project, adapterOptions: { 'sessions-agent-cli': opts } }, secretEnv: GH_TEAM }), (e) => !e.message.includes('SYNTHETIC'));
});
