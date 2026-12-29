// T7e (#193): doctor messages come from the catalog `doctor` in the language of the project. Finding ids and levels never change with the language; texts do.
// One test per translated area (offline checks, online checks, report) + the language of a real project + "no dead keys in the catalog".
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { OPTIONS_KEY as NOTIFY_KEY } from '#adapters/notify-webhook/lib/constants.mjs';
import { LOCALES_DIR, missingKeys, resetMissing, translator } from '#core/i18n/index.mjs';
import { checkReadable, checkDrift, checkPlaceholders, checkSecretNames } from '../checks-config.mjs';
import { checkDeployIdentity, checkHosting, checkApprovalEnvironments } from '../checks-deploy.mjs';
import { checkDeployCommand } from '../checks-deploy-command.mjs';
import { checkDispatchActionsOnline, checkDispatchMode } from '../checks-dispatch.mjs';
import { checkGate } from '../checks-gate.mjs';
import { checkNotifyWebhook } from '../checks-notify.mjs';
import { checkRunners } from '../checks-runners.mjs';
import { checkSessionBots } from '../checks-session-bots.mjs';
import { checkSessionsAgentCli, checkSessionsCodex, checkSessionsCopilot } from '../checks-sessions.mjs';
import { checkReleaseTimer } from '../checks-timer.mjs';
import { checkEndpoints, checkPins, checkTeamwainPlacement } from '../checks-train.mjs';
import { checkBuild, loadBuildDiagnose } from '../checks-build.mjs';
import { checkSetupSecretsOnline } from '../checks-setup-secrets.mjs';
import { runChecks } from '../finding.mjs';
import { gcpOnlineChecks } from '../online-gcp.mjs';
import { onlineChecks } from '../online.mjs';
import { formatText, runDoctor } from '../run.mjs';
import { baseFacts, firebaseFacts, patchJson, project } from './helpers.mjs';

const cs = translator('cs');
const withCs = (f) => ({ ...f, tr: cs });
const shape = (list) => list.map((f) => `${f.level}:${f.id}`);

/** Same findings (id + level) in en and cs, but different texts, and no key left unresolved. `make` builds fresh facts per call. */
async function bothLanguages(make, run) {
  resetMissing();
  const en = await run(make());
  const czech = await run(withCs(make()));
  assert.ok(en.length > 0, 'the trigger produces findings');
  assert.deepEqual(shape(czech), shape(en), 'ids and levels do not depend on the language');
  assert.notDeepEqual(czech.map((f) => f.message), en.map((f) => f.message), 'the texts do');
  for (const f of [...en, ...czech]) assert.ok(!/^doctor\.[a-z]/i.test(f.message), `a key leaked into the output: ${f.message}`);
  assert.deepEqual(missingKeys(), []);
  return { en, czech };
}

/** Facts whose config is patched AFTER validation (the schema would refuse the broken values these checks exist to report). */
const raw = (over, patch) => { const b = baseFacts(over); return { ...b, config: patch(b.config) }; };
const failing = (status) => ({ call: async () => { throw Object.assign(new Error('boom'), { status }); } });

describe('offline checks: same ids, other language', () => {
  test('config: readable, secret names, placeholders, drift', async () => {
    await bothLanguages(() => ({ errors: { releaseTrain: 'bad' } }), (f) => checkReadable(f));
    await bothLanguages(() => baseFacts({}, (c) => ({ ...c, workflows: { ...c.workflows, notifyBotTokenSecret: '' } })), (f) => checkSecretNames(f));
    await bothLanguages(() => ({ workflows: { 'a.yml': 'x: __WIF_PROVIDER__\n' } }), (f) => checkPlaceholders(f));
    await bothLanguages(() => ({ sync: null, errors: { sync: 'boom' } }), (f) => checkDrift(f));
    await bothLanguages(() => ({ sync: { code: 1, lines: ['would update: a.md'] }, errors: {} }), (f) => checkDrift(f));
  });
  test('deploy (firebase): identity, hosting, approval environments', async () => {
    await bothLanguages(() => firebaseFacts(), (f) => checkDeployIdentity(f));
    await bothLanguages(() => firebaseFacts({ workflows: { 'deploy-hosting.yml': 'name: x' } }), (f) => checkHosting(f));
    await bothLanguages(() => firebaseFacts({ workflows: { 'deploy-manual-gate.yml': 'name: x' } }), (f) => checkApprovalEnvironments(f));
  });
  test('deploy adapter `command`', async () => {
    await bothLanguages(() => raw({}, (c) => ({ ...c, adapters: { ...c.adapters, deploy: 'command' }, adapterOptions: { 'deploy-command': { deployCommand: ['sh', '-c'], environment: '', tokenEnv: 'X' } } })), (f) => checkDeployCommand(f));
  });
  test('dispatch mode', async () => {
    const mk = () => baseFacts({}, (c) => ({ ...c, dispatch: { mode: 'actions' }, server: {}, files: { ...c.files, dispatch: 'd.json' }, adapters: { ...c.adapters, sessions: 'none' } }));
    await bothLanguages(mk, (f) => checkDispatchMode(f));
  });
  test('gate (secrets inherit, unreadable pinned workflows, hosted prepare, self-hosted gate)', async () => {
    await bothLanguages(() => baseFacts({ workflows: { 'a.yml': 'jobs:\n  x:\n    secrets: inherit\n' } }, (c) => ({ ...c, commands: { ...c.commands, prepare: 'npm ci' } })), (f) => checkGate(f));
    await bothLanguages(() => baseFacts({}, (c) => ({ ...c, runners: { ...c.runners, gate: ['self-hosted', 'g'], control: ['self-hosted', 'g'], deploy: ['self-hosted', 'g'] } })), (f) => checkGate(f));
  });
  test('notify webhook', async () => {
    await bothLanguages(() => raw({}, (c) => ({ ...c, adapters: { ...c.adapters, notify: 'webhook' }, adapterOptions: { [NOTIFY_KEY]: { format: 'nope', minLevel: 'nope', mention: 'nope', urlEnv: 'https://x' } } })), (f) => checkNotifyWebhook(f));
  });
  test('runners', async () => {
    await bothLanguages(() => baseFacts({}, (c) => ({ ...c, runners: { ...c.runners, light: ['self-hosted', 'Linux'] } })), (f) => checkRunners(f));
  });
  test('session bots', async () => {
    await bothLanguages(() => baseFacts({}, (c) => ({ ...c, adapters: { ...c.adapters, sessions: 'codex' } })), (f) => checkSessionBots(f));
  });
  test('sessions adapters: codex, agent-cli, copilot', async () => {
    await bothLanguages(() => raw({}, (c) => ({ ...c, adapters: { ...c.adapters, sessions: 'codex' }, adapterOptions: { 'sessions-codex': { auth: 'chatgpt', runsOn: 'ubuntu-24.04', codexEnvironment: '' } } })), (f) => checkSessionsCodex(f));
    await bothLanguages(() => raw({}, (c) => ({ ...c, adapters: { ...c.adapters, sessions: 'agent-cli' }, adapterOptions: { 'sessions-agent-cli': { auth: 'home', agentEnvironment: '' } } })), (f) => checkSessionsAgentCli(f));
    await bothLanguages(() => baseFacts({ env: {} }, (c) => ({ ...c, adapters: { ...c.adapters, sessions: 'github-copilot' } })), (f) => checkSessionsCopilot(f));
  });
  test('release train: timer, placement, pins, endpoints', async () => {
    const CRON = "name: x\non:\n  schedule:\n    - cron: '30 9 * * *'\n";
    await bothLanguages(() => baseFacts({ workflows: { 'teamwain-captain.yml': CRON } }, (c) => ({ ...c, server: {}, servers: { releaseTimer: { enabled: true } } })), (f) => checkReleaseTimer(f));
    await bothLanguages(() => ({ teamwainDir: null }), (f) => checkTeamwainPlacement(f));
    await bothLanguages(() => ({ teamwainDir: '/p/t', insideRoot: true, root: '/p' }), (f) => checkTeamwainPlacement(f));
    await bothLanguages(() => ({ workflows: { 'a.yml': 'jobs:\n  x:\n    uses: acme/teamwain/.github/workflows/teamwain-x.yml@main\n' }, manifest: { ref: 'v1.0.0' } }), (f) => checkPins(f));
    await bothLanguages(() => ({ config: { adapters: { deploy: 'firebase' } }, publicEndpoints: { applicable: false } }), (f) => checkEndpoints(f));
  });
  test('build adapter: the loader message and the finding of a broken check', async () => {
    resetMissing();
    const en = await loadBuildDiagnose({ adapters: { build: '../x' } });
    const czech = await loadBuildDiagnose({ adapters: { build: '../x' } }, undefined, cs);
    assert.notEqual(czech.error, en.error);
    assert.match(en.error, /is not a valid adapter name/);
    const f = raw({ buildDiagnose: en }, (c) => ({ ...c, adapters: { ...c.adapters, build: '../x' } }));
    assert.deepEqual(shape(checkBuild(withCs(f))), ['error:build-adapter']);
    await bothLanguages(() => ({}), (f) => runChecks([['boom', () => { throw new Error('bad'); }]], f));
    assert.deepEqual(missingKeys(), []);
  });
});

describe('online checks: same ids, other language', () => {
  test('GitHub (online.mjs): an unreadable repository gives the "could not read" warnings', async () => {
    await bothLanguages(() => baseFacts({ releaseTrain: {} }), (f) => onlineChecks(f, failing(403)));
  });
  test('dispatch actions: environment and secrets', async () => {
    const mk = () => baseFacts({}, (c) => ({ ...c, dispatch: { mode: 'actions' }, files: { ...c.files, dispatch: 'd.json' } }));
    await bothLanguages(mk, (f) => checkDispatchActionsOnline(failing(404), f));
    await bothLanguages(mk, (f) => checkDispatchActionsOnline({ call: async (m, p) => (p.includes('/secrets') ? { secrets: [] } : {}) }, f));
  });
  test('setup secrets', async () => {
    await bothLanguages(() => raw({}, (c) => ({ ...c, adapters: { ...c.adapters, sessions: 'agent-cli' }, adapterOptions: { 'sessions-agent-cli': { agentEnvironment: 'agents' } } })), (f) => checkSetupSecretsOnline(failing(404), f));
    await bothLanguages(() => raw({}, (c) => ({ ...c, adapters: { ...c.adapters, sessions: 'agent-cli' }, adapterOptions: { 'sessions-agent-cli': { agentEnvironment: 'agents' } } })), (f) => checkSetupSecretsOnline({ call: async () => ({ secrets: [] }) }, f));
  });
  test('Google Cloud: not run without a token', async () => {
    await bothLanguages(() => firebaseFacts(), (f) => gcpOnlineChecks(f, { env: {} }));
  });
});

describe('the report and the language of a real project', () => {
  test('summary line in both languages', () => {
    assert.equal(formatText([])[0], 'doctor: 0 error(s), 0 warning(s) — nothing found');
    assert.equal(formatText([], cs)[0], 'doctor: chyb 0, varování 0 — nic nenalezeno');
    assert.equal(formatText([{ level: 'error', id: 'x', message: 'm' }, { level: 'warn', id: 'y', message: 'n' }], cs).at(-1), 'doctor: chyb 1, varování 1');
  });

  test('project.language decides; unset keeps today\'s English; --json keeps the ids', async () => {
    const dir = project();
    patchJson(dir, 'teamwain.config.json', (c) => { c.project.language = 'en'; c.workflows.notifyBotTokenSecret = ''; return c; });
    const en = await runDoctor({ dir, env: {}, json: true });
    patchJson(dir, 'teamwain.config.json', (c) => { c.project.language = 'cs'; return c; });
    const czech = await runDoctor({ dir, env: {}, json: true });
    patchJson(dir, 'teamwain.config.json', (c) => { delete c.project.language; return c; });
    const unset = await runDoctor({ dir, env: {}, json: true });
    const [a, b, u] = [en, czech, unset].map((r) => JSON.parse(r.lines[0]).findings);
    assert.ok(a.length > 0);
    assert.deepEqual(b.map((f) => f.id), a.map((f) => f.id));
    assert.deepEqual(b.map((f) => f.level), a.map((f) => f.level));
    const secret = (list) => list.find((f) => f.id === 'secret-names' && f.level === 'error').message;
    assert.match(secret(a), /is empty — the callers pass this secret by NAME/);
    assert.match(secret(b), /je prázdné — volající předávají tajemství podle JMÉNA/);
    // T7p: the starter data differ by language (cs tokens and routines when unset), so the count of drifting files may differ; every other finding is identical
    const noDrift = (list) => list.filter((f) => f.id !== 'templates-drift');
    assert.deepEqual(noDrift(u), noDrift(a), 'a config without project.language prints exactly what doctor printed before T7e');
    assert.equal(en.code, czech.code);
    const text = await runDoctor({ dir, env: {} });
    assert.match(text.lines.at(-1), /^doctor: \d+ error\(s\)/);
    patchJson(dir, 'teamwain.config.json', (c) => { c.project.language = 'cs'; return c; });
    assert.match((await runDoctor({ dir, env: {} })).lines.at(-1), /^doctor: chyb \d+, varování \d+/);
    const online = await runDoctor({ dir, env: {}, online: true });
    assert.match(online.lines[0], /--online potřebuje token v proměnné prostředí GH_TOKEN/);
  });
});

describe('the catalog', () => {
  test('every key of locales/*/doctor.json is used by the code of core/doctor (no dead keys)', () => {
    const code = readdirSync(join(import.meta.dirname, '..')).filter((n) => n.endsWith('.mjs')).map((n) => readFileSync(join(import.meta.dirname, '..', n), 'utf8')).join('\n');
    const used = new Set([...code.matchAll(/'(doctor\.[A-Za-z0-9.]+)'/g)].map((m) => m[1]));
    const keys = Object.keys(JSON.parse(readFileSync(join(LOCALES_DIR, 'en', 'doctor.json'), 'utf8'))).map((k) => `doctor.${k}`);
    assert.deepEqual(keys.filter((k) => !used.has(k)), [], 'unused keys');
    assert.deepEqual([...used].filter((k) => !keys.includes(k)), [], 'keys used but not in the catalog');
  });
});
