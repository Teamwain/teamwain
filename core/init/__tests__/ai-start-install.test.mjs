// T83b (#1147): the installation in the two modes without a key (a person starts ChatGPT, Copilot runs as an automation), and that every older choice installs what it did before. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInit } from '../init.mjs';
import { runSync } from '../sync.mjs';
import { aiOfProject } from '../ai-text.mjs';
import { loadProject } from '../project.mjs';
import { wantedSecrets } from '#core/setup/steps/secret-names.mjs';
import { runDoctor } from '#core/doctor/run.mjs';

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-start-')));
const base = { repo: 'acme/demo', owner: 'acme', deploy: 'pages', dispatch: 'actions', ref: 'v1.2.3', teamwainDir: '/srv/pin' };
const install = (o) => { const dir = tmp(); return { dir, r: runInit({ ...base, dir, ...o }) }; };
const configOf = (dir) => JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));
const workflows = (dir) => readdirSync(join(dir, '.github', 'workflows'));
const SESSION_WORKFLOWS = ['ack.yml', 'agent-session.yml', 'ai-stall.yml', 'codex-login.yml', 'codex-session.yml', 'dispatch-tick.yml'];
const secretsOf = (dir, o) => { const p = loadProject(dir); return wantedSecrets(p.config, p.releaseTrain, 'en', o).map((s) => s.name); };

for (const [aiMode, sessions, ai, extra] of [['person-start', 'codex', 'codex', ['ack.yml']], ['github-automation', 'copilot', 'copilot', []]]) {
  test(`${aiMode}: no key, no server settings, no adapter; the roles are written for ${ai}`, async () => {
    const { dir, r } = install({ aiMode, sessions, isPrivate: true });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const cfg = configOf(dir);
    assert.deepEqual(cfg.ai, { mode: aiMode });
    assert.equal(cfg.adapters.sessions ?? 'none', 'none');
    for (const key of ['dispatch', 'server', 'servers']) assert.equal(cfg[key], undefined, key);
    assert.ok(!Object.keys(cfg.adapterOptions ?? {}).some((k) => k.startsWith('sessions-')));
    for (const o of [{}, { beginner: true }]) assert.deepEqual(secretsOf(dir, o), []);
    assert.deepEqual(workflows(dir).filter((f) => SESSION_WORKFLOWS.includes(f)), extra);
    assert.equal(aiOfProject(loadProject(dir).config), ai);
    assert.deepEqual(cfg.trust.sessionBots, aiMode === 'github-automation' ? ['copilot-swe-agent[bot]', 'Copilot'] : undefined);
    assert.equal(runSync({ dir, check: true, ref: base.ref }).code, 0, 'a fresh installation has no drift');
  });
}

test('refused before anything is written: Copilot in a public project (a sentence for a person), another AI, a server', () => {
  for (const [o, text] of [
    [{ aiMode: 'github-automation', sessions: 'copilot', isPrivate: false }, /Copilot can only run by itself in a private project, and acme\/demo is public/],
    [{ aiMode: 'github-automation', sessions: 'copilot', isPrivate: false, language: 'cs' }, /jen v soukromém projektu/],
    [{ aiMode: 'person-start', sessions: 'claude-routines' }, /is for --sessions codex/],
    [{ aiMode: 'github-automation', sessions: 'codex' }, /is for --sessions github-copilot/],
    [{ aiMode: 'person-start', sessions: 'codex', dispatch: undefined, server: true }, /needs no server/],
    [{ aiMode: 'person-start', sessions: 'codex', dispatch: 'server' }, /needs no server/],
  ]) {
    const { dir, r } = install(o);
    assert.equal(r.code, 2, JSON.stringify(o));
    assert.match(r.lines.join('\n'), text);
    assert.equal(existsSync(join(dir, 'teamwain.config.json')), false);
  }
  assert.equal(install({ aiMode: 'person-start', sessions: 'codex', isPrivate: false }).r.code, 0, 'ChatGPT may work in a public project');
});

test('Copilot with an unknown visibility: installed, and the output says it was not checked; a known one says nothing', () => {
  for (const [isPrivate, language, text] of [[undefined, 'en', /we do not know whether acme\/demo is private/], [null, 'cs', /nevíme, jestli je acme\/demo soukromý/]]) {
    const { r } = install({ aiMode: 'github-automation', sessions: 'copilot', isPrivate, language });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), text);
  }
  for (const o of [{ aiMode: 'github-automation', sessions: 'copilot', isPrivate: true }, { aiMode: 'person-start', sessions: 'codex' }, { sessions: 'copilot' }]) assert.doesNotMatch(install(o).r.lines.join('\n'), /we do not know whether/);
});

const DISPATCH = ['TEAMWAIN_DISPATCH_ENV', 'TEAMWAIN_DISPATCH_GITHUB_TOKEN'];
for (const [name, o, want] of [
  ['Claude, Routines', { sessions: 'claude-routines' }, { sessions: 'claude-routines', files: ['dispatch-tick.yml'] }],
  ['Claude, routines-api', { sessions: 'claude-routines', aiMode: 'routines-api' }, { sessions: 'claude-routines', files: ['dispatch-tick.yml'] }],
  ['Claude, chat-task', { sessions: 'claude-routines', aiMode: 'chat-task' }, { sessions: 'claude-routines', ai: { mode: 'chat-task' }, files: ['ack.yml', 'ai-stall.yml', 'dispatch-tick.yml'] }],
  ['Codex', { sessions: 'codex' }, { sessions: 'codex', bots: ['github-actions[bot]'], files: ['codex-login.yml', 'codex-session.yml', 'dispatch-tick.yml'] }],
  ['Copilot', { sessions: 'copilot' }, { sessions: 'github-copilot', bots: ['copilot-swe-agent[bot]', 'Copilot'], files: ['dispatch-tick.yml'] }],
  ['Copilot, public project', { sessions: 'copilot', isPrivate: false }, { sessions: 'github-copilot', bots: ['copilot-swe-agent[bot]', 'Copilot'], files: ['dispatch-tick.yml'] }],
  ['Gemini CLI', { sessions: 'agent-cli', agent: 'gemini' }, { sessions: 'agent-cli', bots: ['github-actions[bot]'], files: ['agent-session.yml', 'dispatch-tick.yml'], key: ['AGENT_API_KEY'] }],
]) {
  test(`as before: ${name} (init, sync, secrets, doctor)`, async () => {
    const { dir, r } = install(o);
    assert.equal(r.code, 0, r.lines.join('\n'));
    const cfg = configOf(dir);
    assert.deepEqual(cfg.ai, want.ai);
    assert.equal(cfg.adapters.sessions, want.sessions);
    assert.deepEqual(cfg.dispatch, { mode: 'actions' });
    assert.deepEqual(cfg.trust.sessionBots, want.bots);
    assert.deepEqual(workflows(dir).filter((f) => SESSION_WORKFLOWS.includes(f)), want.files);
    assert.deepEqual(secretsOf(dir), [...DISPATCH, ...(want.key ?? [])]);
    assert.equal(runSync({ dir, check: true, ref: base.ref }).code, 0);
    const { findings } = await runDoctor({ dir, env: {} });
    assert.ok(!findings.some((f) => f.id.startsWith('ai-start')), 'the doctor says nothing new');
  });
}
