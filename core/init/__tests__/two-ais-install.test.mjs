// T258 (#1581): the workflow of every AI `dispatch.accounts` names is installed and leaves with it; a project with one AI does not change by a line.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runsByWorkflow } from '../ai-workflows.mjs';
import { runInit } from '../init.mjs';
import { runSync } from '../sync.mjs';
import { read, tmp, tree } from './helpers.mjs';

const CLI = '.github/workflows/agent-session.yml';
const CODEX = ['.github/workflows/codex-login.yml', '.github/workflows/codex-session.yml'];
const DATA = 'deploy/dispatch.json';
const OPTIONS = {
  'sessions-agent-cli': { agent: 'muse', agentEnvironment: 'agent-session', models: { small: 's', medium: 'm', large: 'l' } },
  'sessions-codex': { auth: 'api-key', codexEnvironment: 'codex-session', models: { small: 's', medium: 'm', large: 'l' } },
};
const account = (adapter) => ({ id: adapter, adapter, secretEnv: 'ANY_NAME' });
const patch = (dir, path, fn) => writeFileSync(join(dir, path), `${JSON.stringify(fn(JSON.parse(read(dir, path))), null, 2)}\n`);
const withAccounts = (dir, ...adapters) => patch(dir, DATA, ({ accounts: _, ...d }) => (adapters.length ? { ...d, accounts: adapters.map(account) } : d));
const withOptions = (dir, options = OPTIONS) => patch(dir, 'teamwain.config.json', (c) => ({ ...c, adapterOptions: { ...c.adapterOptions, ...options } }));
function project(o = {}) {
  const dir = tmp();
  const r = runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3', sessions: 'claude-routines', dispatch: 'actions', ...o });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(existsSync(join(dir, DATA)), 'the project has Dispatcher data');
  return dir;
}
const sync = (dir, o = {}) => runSync({ dir, ref: 'v1.2.3', lang: 'en', ...o });
const snapshot = (dir) => Object.fromEntries(tree(dir).map((f) => [f, read(dir, f)]));

describe('the second AI gets its workflow', () => {
  for (const [adapter, files] of [['agent-cli', [CLI]], ['codex', CODEX]]) {
    test(`${adapter}: installed when an account names it, removed when none does`, () => {
      const dir = project();
      withOptions(dir);
      withAccounts(dir, 'claude-routines', adapter);
      assert.equal(sync(dir, { check: true }).code, 1);
      const r = sync(dir);
      assert.equal(r.code, 0, r.lines.join('\n'));
      for (const f of files) assert.doesNotMatch(read(dir, f), /__[A-Z_]+__/, f);
      assert.equal(sync(dir, { check: true }).code, 0);
      withAccounts(dir);
      const would = sync(dir, { check: true }).lines;
      const gone = sync(dir);
      assert.equal(gone.code, 0);
      for (const f of files) {
        assert.ok(would.includes(`would remove: ${f} (the settings no longer name this AI)`), would.join('\n'));
        assert.ok(gone.lines.includes(`remove: ${f} (the settings no longer name this AI)`), gone.lines.join('\n'));
      }
      for (const f of files) assert.ok(!existsSync(join(dir, f)), f);
      assert.equal(sync(dir, { check: true }).code, 0);
    });
  }
  test('the values are those of the second AI', () => {
    const dir = project();
    withOptions(dir); withAccounts(dir, 'claude-routines', 'agent-cli'); sync(dir);
    assert.match(read(dir, CLI), /agent: muse\n/);
  });
  test('an edited workflow stays on the disk and is reported', () => {
    const dir = project();
    withOptions(dir); withAccounts(dir, 'claude-routines', 'agent-cli'); sync(dir);
    writeFileSync(join(dir, CLI), `${read(dir, CLI)}# mine\n`);
    withAccounts(dir);
    assert.match(sync(dir).lines.join('\n'), /orphan: \.github\/workflows\/agent-session\.yml/);
    assert.ok(existsSync(join(dir, CLI)));
  });
  for (const [name, wrote] of [['was here before Teamwain', false], ['has an old record without the mark', undefined]]) {
    test(`an unchanged workflow that ${name} stays and is reported`, () => {
      const dir = project();
      withOptions(dir); withAccounts(dir, 'claude-routines', 'agent-cli'); sync(dir);
      patch(dir, '.teamwain/manifest.json', (m) => { const { wrote: _, ...entry } = m.files[CLI]; m.files[CLI] = { ...entry, ...(wrote === undefined ? {} : { wrote }) }; return m; });
      withAccounts(dir);
      const { lines } = sync(dir);
      assert.ok(existsSync(join(dir, CLI)));
      assert.ok(lines.some((l) => l.startsWith(`orphan: ${CLI}`)), lines.join('\n'));
      assert.ok(!lines.some((l) => l.startsWith('remove: ')));
    });
  }
  test('a workflow the person deleted: only the record goes, nothing is reported for ever', () => {
    const dir = project();
    withOptions(dir); withAccounts(dir, 'claude-routines', 'agent-cli'); sync(dir);
    patch(dir, '.teamwain/manifest.json', (m) => { delete m.files[CLI].wrote; return m; }); // an old record
    rmSync(join(dir, CLI)); withAccounts(dir); sync(dir);
    assert.ok(!sync(dir).lines.some((l) => l.includes(CLI)));
  });
  test('Dispatcher data that cannot be read remove nothing', () => {
    const dir = project();
    withOptions(dir); withAccounts(dir, 'claude-routines', 'agent-cli'); sync(dir);
    writeFileSync(join(dir, DATA), '{ broken');
    sync(dir);
    assert.ok(existsSync(join(dir, CLI)));
  });
  test('accounts of a wrong shape remove nothing', () => {
    for (const accounts of [{ id: 'agent-cli', adapter: 'agent-cli' }, 'agent-cli', null, [{ adapter: 'claude-routines' }]]) {
      const dir = project();
      withOptions(dir); withAccounts(dir, 'claude-routines', 'agent-cli'); sync(dir);
      patch(dir, DATA, (d) => ({ ...d, accounts }));
      const { lines } = sync(dir);
      assert.ok(existsSync(join(dir, CLI)), JSON.stringify(accounts));
      assert.ok(!lines.some((l) => l.startsWith('remove: ')));
    }
  });
  test('Google Cloud: the workflow waits until its fields are right', () => {
    const named = (googleCloud) => runsByWorkflow({ adapters: { sessions: 'claude-routines' }, adapterOptions: { 'sessions-agent-cli': { agent: 'gemini', agentEnvironment: 'agent-session', auth: 'google-cloud', googleCloud } } }, { accounts: [account('agent-cli')] }, 'agent-cli');
    const good = { provider: 'projects/123456789/locations/global/workloadIdentityPools/github/providers/github', project: 'my-project', location: 'europe-west4' };
    assert.equal(named(good), true);
    for (const bad of [undefined, {}, { ...good, project: '' }]) assert.equal(named(bad), false);
  });
  test('a second AI without its settings does not stop `sync` of the project', () => {
    const dir = project();
    withAccounts(dir, 'claude-routines', 'agent-cli', 'codex');
    const r = sync(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(!existsSync(join(dir, CLI)));
  });
});

describe('one AI: `sync` changes nothing', () => {
  for (const o of [{ sessions: 'none', dispatch: undefined }, {}, { sessions: 'codex' }, { sessions: 'agent-cli', agent: 'aider' }, { sessions: 'copilot' }, { sessions: 'claude-routines', deploy: 'firebase' }]) {
    test(JSON.stringify(o), () => {
      const dir = tmp();
      assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3', sessions: 'claude-routines', dispatch: 'actions', ...o }).code, 0);
      const before = snapshot(dir);
      const main = JSON.parse(before['teamwain.config.json']).adapters.sessions;
      const r = sync(dir);
      assert.equal(r.code, 0, r.lines.join('\n'));
      assert.deepEqual(snapshot(dir), before);
      if (before[DATA] && main !== 'none') { // the same AI named by an account as well
        withAccounts(dir, main);
        const named = snapshot(dir);
        assert.equal(sync(dir).code, 0);
        assert.deepEqual(snapshot(dir), named);
      }
    });
  }
});
