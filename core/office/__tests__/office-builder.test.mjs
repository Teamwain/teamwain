// T150 (#1336): `office app` writes down which AI builds the app, only when the settings of the project say it. OFFLINE.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '#bin/commands/office.mjs';
import { builderAt, builderOf } from '../builder.mjs';
import { ADMIN, DEPLOY, fakeCloudflare, TOKEN } from './fake-cloudflare.mjs';
import { REPO, project } from './fake-project.mjs';

const dir = mkdtempSync(join(tmpdir(), 'office-builder-')); after(() => rmSync(dir, { recursive: true, force: true }));
const cli = (options) => ({ adapters: { sessions: 'agent-cli' }, adapterOptions: { 'sessions-agent-cli': options } });
const CASES = [
  [{ adapters: { sessions: 'claude-routines' } }, 'claude'], [{ ai: { mode: 'chat-task' } }, 'claude'], [{ ai: { mode: 'person-start' } }, 'chatgpt'], [{ ai: { mode: 'github-automation' } }, 'copilot'], [{ adapters: { sessions: 'codex' } }, 'chatgpt'], [{ adapters: { sessions: 'github-copilot' } }, 'copilot'], [cli({ agent: 'gemini' }), 'gemini'],
  [cli({ agent: 'codex', auth: 'endpoint', endpoint: 'http://10.0.0.5:8000/v1' }), 'own'], [cli({ agent: 'codex', auth: 'endpoint', endpoint: 'https://openrouter.ai/api/v1' }), ''], [cli({ agent: 'aider' }), ''],
  [{}, ''], [{ agent: 'claude' }, ''], [{ adapters: { sessions: 'none' } }, ''],
];

test('every AI the project may have, and never a guess', async () => {
  for (const [config, expected] of CASES) assert.equal(builderOf(config), expected, JSON.stringify(config));
  assert.equal(builderOf({ adapters: { sessions: 'claude-routines' } }, { accounts: [{ adapter: 'codex' }] }), '', 'two of them');
  assert.equal(builderOf(CASES[7][0], { accounts: [{ adapter: 'codex' }] }), '', 'a model of the company and another one');
  for (const mode of ['chat-task', 'person-start', 'github-automation']) assert.equal(builderOf({ ...CASES[7][0], ai: { mode } }), '', `a model of the company and ${mode}`);
  const { BUILDERS } = await import(new URL('../../../templates/starter-app/web-internal-people/src/office/overview.mjs', import.meta.url)); for (const [, word] of CASES) assert.ok(word === '' || Object.hasOwn(BUILDERS, word), word);
});

test('only from the settings of this very project', () => {
  const { root } = project({ config: { ai: { mode: 'chat-task' } } });
  assert.deepEqual([builderAt(root, REPO), builderAt(root, REPO.toUpperCase()), builderAt(root, 'acme/other'), builderAt(root, undefined), builderAt(dir, REPO)], ['claude', 'claude', '', '', '']);
  writeFileSync(join(dir, 'teamwain.config.json'), '{'); assert.equal(builderAt(dir, REPO), '');
});

test('`office app` writes it once, a choice of an administrator stays, an older office works too', async () => {
  const cf = fakeCloudflare(), { root } = project({ config: { ai: { mode: 'chat-task' } } }), run = async (line) => assert.equal(await main([...line.split(' '), '--admin', ADMIN, '--yes'], { env: { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: DEPLOY, TEAMWAIN_PROJECT_ROOT: root }, write: () => {}, deps: { fetchImpl: cf.fetchImpl, run: cf.run, wait: async () => {}, dir } }), 0);
  await run('setup'); const db = cf.sql(cf.d1[0].uuid), rows = () => db.prepare('SELECT builder FROM builders').all().map((r) => r.builder), APP = 'app --name stock --title Stock';
  await run(APP); assert.deepEqual(rows(), [], 'without a project nobody knows'); await run(`${APP} --project ${REPO}`); assert.deepEqual(rows(), ['claude']);
  db.exec("UPDATE builders SET builder = 'person'"); await run(`${APP} --project ${REPO}`); assert.deepEqual(rows(), ['person']);
  db.exec("UPDATE builders SET builder = ''"); await run(`${APP} --project ${REPO}`); assert.deepEqual(rows(), [''], '"not known" is a choice too'); db.exec('DROP TABLE builders'); await run(`${APP} --project ${REPO}`);
});
