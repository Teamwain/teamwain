// T59a (#589): "Finish with ChatGPT / Copilot" - the checklist items `finish-with-codex` / `finish-with-copilot` next to `finish-with-claude` (provider parity, T59 gap G1).
import { test } from 'node:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { checklistBody, installItems, itemText, profileOfConfig, verifyItems, NEEDS_ADMIN } from '../checklist.mjs';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { project } from './fake-gh.mjs';

const profile = (over = {}) => ({ repo: 'acme/demo', sessions: 'codex', deploy: 'none', notify: 'none', run: 'manual', trialIssue: 'ano', ...over });
const find = (p, id) => installItems(p).find((i) => i.id === id);

test('each provider gets exactly its own finish item, a user step with the GitHub page of that provider as its link', () => {
  const codex = installItems(profile());
  assert.deepEqual(codex.filter((i) => i.id.startsWith('finish-with-')).map((i) => i.id), ['finish-with-codex']);
  assert.equal(find(profile(), 'finish-with-codex').url, 'https://github.com/acme/demo/actions/workflows/codex-login.yml');
  assert.equal(find(profile(), 'finish-with-codex').who, 'user');
  const copilot = installItems(profile({ sessions: 'github-copilot' }));
  assert.deepEqual(copilot.filter((i) => i.id.startsWith('finish-with-')).map((i) => i.id), ['finish-with-copilot']);
  assert.equal(find(profile({ sessions: 'github-copilot' }), 'finish-with-copilot').url, 'https://github.com/acme/demo/settings/copilot/coding_agent');
  assert.deepEqual(installItems(profile({ sessions: 'claude-routines', aiMode: 'chat-task' })).filter((i) => i.id.startsWith('finish-with-')).map((i) => i.id), ['finish-with-claude']);
  assert.deepEqual(installItems(profile({ sessions: 'none' })).filter((i) => i.id.startsWith('finish-with-')), []);
});

test('backward compatible: the Claude items are exactly as before (Routine item without the flag)', () => {
  assert.ok(installItems(profile({ sessions: 'claude-routines' })).some((i) => i.id === 'routines'));
  assert.ok(!installItems(profile({ sessions: 'claude-routines' })).some((i) => i.id.startsWith('finish-with-')));
});

test('texts: what / why in cs, en and de for both items, and the checklist body names the button', () => {
  resetMissing();
  for (const lang of LANGUAGES) for (const [sessions, id] of [['codex', 'finish-with-codex'], ['github-copilot', 'finish-with-copilot']]) {
    const t = itemText(find(profile({ sessions }), id), lang);
    assert.ok(t.what && t.why, `${lang} ${id}`);
  }
  assert.deepEqual(missingKeys(), []);
  const rows = (p) => installItems(p).map((item) => ({ item, state: 'todo' }));
  assert.match(checklistBody(rows(profile()), 'en'), /Finish with ChatGPT/);
  assert.match(checklistBody(rows(profile({ sessions: 'github-copilot' })), 'en'), /Finish with Copilot/);
});

test('profile of an installed project: the adapter in the config selects the item', () => {
  const cfg = (sessions) => ({ project: { repo: 'a/b' }, adapters: { sessions } });
  assert.ok(installItems(profileOfConfig(cfg('codex'))).some((i) => i.id === 'finish-with-codex'));
  assert.ok(installItems(profileOfConfig(cfg('github-copilot'))).some((i) => i.id === 'finish-with-copilot'));
});

test('codex verify: done when the environment holds CODEX_AUTH_JSON (a name, never a value); todo without it or without the environment; unknown without an environment name or when unreadable', async () => {
  const item = find(profile(), 'finish-with-codex');
  const ctx = (api, env = 'codex-session') => ({ api, repo: 'acme/demo', root: project(), config: env ? { adapterOptions: { 'sessions-codex': { codexEnvironment: env } } } : {}, releaseTrain: {}, profile: profile() });
  const seen = [];
  const withSecrets = (names) => async (m, path) => { seen.push(path); return { secrets: names.map((name) => ({ name })) }; };
  assert.equal((await verifyItems([item], ctx(withSecrets(['CODEX_AUTH_JSON']))))[0].state, 'done');
  assert.ok(seen[0].includes('/environments/codex-session/secrets'));
  assert.equal((await verifyItems([item], ctx(withSecrets(['CODEX_SECRETS_TOKEN']))))[0].state, 'todo');
  assert.equal((await verifyItems([item], ctx(async () => { throw Object.assign(new Error('nf'), { status: 404 }); })))[0].state, 'todo');
  assert.equal((await verifyItems([item], ctx(withSecrets(['CODEX_AUTH_JSON']), '')))[0].state, 'unknown');
  assert.equal((await verifyItems([item], ctx(async () => { throw new Error('403'); })))[0].state, 'unknown');
  assert.ok(NEEDS_ADMIN.has('finish-with-codex'));
  const [limited] = await verifyItems([item], { ...ctx(withSecrets(['CODEX_AUTH_JSON'])), limited: true });
  assert.equal(limited.state, 'unknown', 'a workflow token cannot read it: never a false answer');
});

test('copilot verify: the first run is the only proof (todo before, done after a state label appears, unknown when unreadable)', async () => {
  const dir = project();
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo' }, files: { workQueue: 'deploy/work-queue.json' } }));
  const item = find(profile({ sessions: 'github-copilot' }), 'finish-with-copilot');
  const ctx = (api) => ({ api, repo: 'acme/demo', root: dir, config: {}, releaseTrain: {}, profile: profile({ sessions: 'github-copilot' }) });
  assert.equal((await verifyItems([item], ctx(async () => [])))[0].state, 'todo');
  assert.equal((await verifyItems([item], ctx(async () => [{ number: 1 }])))[0].state, 'done');
  assert.equal((await verifyItems([item], ctx(async () => { throw new Error('403'); })))[0].state, 'unknown');
});
