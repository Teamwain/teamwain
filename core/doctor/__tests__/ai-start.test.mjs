// T83b (#1147): what the doctor says about `ai.mode` person-start and github-automation. Synthetic facts and a fake GitHub client, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAiStart, checkAiStartOnline } from '../checks-ai-start.mjs';
import { checkDispatchMode } from '../checks-dispatch.mjs';
import { runDoctor } from '../run.mjs';
import { onlineChecks } from '../online.mjs';
import { runInit } from '#core/init/init.mjs';
import { LANGUAGES, missingKeys, resetMissing, translator } from '#core/i18n/index.mjs';
import { baseFacts, errorIds, ids, tmp } from './helpers.mjs';

const facts = (mode, { over = {}, ...cfg } = {}) => baseFacts({ workflows: { 'ack.yml': 'name: x\n' }, ...over }, (c) => ({ ...c, ai: { mode }, ...cfg, project: { ...c.project, ...cfg.project } }));
const gh = (routes) => ({ call: async (m, path) => { assert.equal(m, 'GET'); const hit = Object.entries(routes).find(([k]) => path.includes(k)); const v = hit ? hit[1] : []; if (v instanceof Error) throw v; return v; } });

test('always says that the way was not tried live; nothing for the other modes', () => {
  assert.deepEqual(ids(checkAiStart(facts('person-start'))), ['warn:ai-start-untested']);
  assert.deepEqual(ids(checkAiStart(facts('github-automation', { project: { private: true } }))), ['warn:ai-start-untested']);
  for (const f of [baseFacts(), facts('chat-task'), facts('routines-api')]) assert.deepEqual(checkAiStart(f), []);
});

test('says what is missing: the comment workflow, a private project, settings that would start a second AI', () => {
  assert.deepEqual(errorIds(checkAiStart(facts('person-start', { over: { workflows: {} } }))), ['ai-start-comment']);
  assert.deepEqual(errorIds(checkAiStart(facts('github-automation', { project: { private: false } }))), ['ai-start-public']);
  assert.ok(ids(checkAiStart(facts('github-automation'))).includes('warn:ai-start-visibility'));
  const [mixed] = checkAiStart(facts('person-start', { adapters: { deploy: 'none', approve: 'none', notify: 'console', sessions: 'codex' }, dispatch: { mode: 'actions' } }));
  assert.equal(mixed.id, 'ai-start-server');
  assert.match(mixed.message, /adapters\.sessions, dispatch\.mode/);
});

test('the tick workflow a template repository carries is no error in these modes; with a schedule, or in any other mode, it still is', () => {
  const tick = (text) => ({ over: { workflows: { 'ack.yml': 'x', 'dispatch-tick.yml': text } } });
  const idle = 'on:\n  workflow_dispatch:\n';
  assert.deepEqual(checkDispatchMode(facts('person-start', tick(idle))), []);
  assert.deepEqual(errorIds(checkDispatchMode(facts('person-start', tick("on:\n  schedule:\n    - cron: '*/15 * * * *'\n")))), ['dispatch-mode']);
  assert.deepEqual(errorIds(checkDispatchMode(facts('chat-task', tick(idle)))), ['dispatch-mode']);
});

test('online: connected only after the first real work, a public project of Copilot is an error, an unreadable answer is said', async () => {
  const on = (mode, routes, cfg) => checkAiStartOnline(gh(routes), facts(mode, cfg));
  assert.deepEqual(ids(await on('person-start', {})), ['warn:ai-start-run']);
  assert.deepEqual(ids(await on('person-start', { '/issues?': [{ number: 1 }] })), ['info:ai-start-run']);
  assert.match((await on('person-start', {}))[0].message, /does not start by itself/);
  assert.match((await on('github-automation', { 'labels=': [] }))[0].message, /every new issue and once a day \(not every hour/);
  assert.deepEqual(ids(await on('github-automation', { 'labels=': [], '/repos/acme/demo': { private: false } })), ['error:ai-start-public', 'warn:ai-start-run']);
  assert.match((await on('person-start', { '/issues?': Object.assign(new Error('no'), { status: 403 }) }))[0].message, /403/);
  assert.deepEqual(await checkAiStartOnline(gh({}), facts('chat-task')), []);
});

test('both checks are wired into the doctor and every text exists in every language', async () => {
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo', deploy: 'none', sessions: 'codex', aiMode: 'person-start', teamwainDir: '/srv/pin' }).code, 0);
  assert.ok((await runDoctor({ dir, env: {} })).findings.some((f) => f.id === 'ai-start-untested'));
  assert.ok((await onlineChecks(facts('person-start'), gh({}))).some((f) => f.id === 'ai-start-run'));
  resetMissing();
  for (const lang of LANGUAGES) for (const mode of ['person-start', 'github-automation']) {
    const f = facts(mode, { over: { workflows: {}, tr: translator(lang) }, project: { private: false }, server: {} });
    const all = [...checkAiStart(f), ...await checkAiStartOnline(gh({}), f), ...await checkAiStartOnline(gh({ '/issues?': [{}] }), f), ...await checkAiStartOnline(gh({ '/issues?': new Error('x') }), f), ...checkAiStart({ ...f, config: { ...f.config, project: { repo: 'a/b' } } })];
    for (const x of all) assert.doesNotMatch(x.message, /\{[a-z]+\}/i, `${lang} ${x.id}`);
  }
  assert.deepEqual(missingKeys(), []);
});
