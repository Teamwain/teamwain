// T258 (#1581): doctor looks at the AI of every account of the Dispatcher and names the account; without accounts it says nothing new.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAccounts } from '../checks-accounts.mjs';
import { checkEndpointOnline } from '../checks-endpoint.mjs';
import { checkPublicRepo } from '../checks-sessions.mjs';
import { baseFacts, ids } from './helpers.mjs';

const MODELS = { small: 's', medium: 'm', large: 'l' };
const AIDER = { agent: 'aider', agentVersion: '0.86.2', apiKeyEnv: 'ANTHROPIC_API_KEY', agentEnvironment: 'agent-session', models: MODELS };
const ENV = { CLAUDE_KEY: 'x', AGENT_TOKEN: 'x' };
const ACCOUNTS = [{ id: 'claude-main', adapter: 'claude-routines', secretEnv: 'CLAUDE_KEY' }, { id: 'builder', adapter: 'agent-cli', secretEnv: 'AGENT_TOKEN' }];
function factsOf({ options = {}, accounts = ACCOUNTS, roles, bots = ['github-actions[bot]'], env = ENV } = {}) {
  const facts = baseFacts({ env, dispatch: { accounts, ...(roles ? { roles } : {}) } });
  facts.config = { ...facts.config, adapters: { ...facts.config.adapters, sessions: 'claude-routines' }, adapterOptions: { ...facts.config.adapterOptions, ...options }, trust: { ...facts.config.trust, sessionBots: bots } };
  return facts;
}
const cli = (o) => ({ 'sessions-agent-cli': { ...AIDER, ...o } });

const NOTE = 'sessions-accounts-setup-key';
/** Without the note about storing the key by hand, which every second AI with an environment has (its own test is below). */
const without = (o) => checkAccounts(factsOf(o)).filter((f) => f.id !== NOTE);

describe('doctor: accounts of the Dispatcher', () => {
  test('no accounts or only the main AI = no finding', () => {
    assert.deepEqual(checkAccounts(baseFacts()), []);
    assert.deepEqual(checkAccounts(factsOf({ accounts: ACCOUNTS.slice(0, 1) })), []);
  });
  test('a healthy second AI has only the note that its key is stored by hand', () => {
    const found = checkAccounts(factsOf({ options: cli() }));
    assert.deepEqual(ids(found), [`info:${NOTE}`]);
    assert.match(found[0].message, /"builder".*`adapterOptions\.sessions-agent-cli\.agentEnvironment`/);
  });
  test('key, model and version of the second AI: an error that names the account, never the main one', () => {
    const found = without({ options: cli({ agentVersion: 'latest', apiKeyEnv: undefined, models: { small: 's' } }) });
    assert.deepEqual(ids(found).sort(), ['error:sessions-agent-cli-key-env', 'error:sessions-agent-cli-models', 'error:sessions-agent-cli-version']);
    for (const f of found) assert.match(f.message, /^account "builder": /);
  });
  test('no settings at all = errors, not silence', () => assert.ok(without().some((f) => f.level === 'error' && f.id === 'sessions-agent-cli-agent')));
  test('the bot that writes the report of the second AI has to be trusted as one', () => {
    assert.deepEqual(ids(without({ options: cli(), bots: [] })), ['error:sessions-bot-missing']);
  });
  test('a credential missing here is a note with the account and the name of the variable', () => {
    const found = without({ options: cli(), env: { CLAUDE_KEY: 'x' } });
    assert.deepEqual(ids(found), ['info:sessions-accounts-key']);
    assert.match(found[0].message, /"builder".*AGENT_TOKEN/);
  });
  test('a key pasted instead of a name is never printed, with a known prefix or without one', () => {
    const keys = [['sk', '-ant-api03-', 'a1B2c3D4'.repeat(4)].join(''), ['AK', 'IA', 'QWERTYUIOPASDFGH'].join(''), 'f3a9c1'.repeat(6), 'Zx81-Qw'.repeat(5)];
    for (const key of keys) {
      const accounts = [ACCOUNTS[0], { ...ACCOUNTS[1], secretEnv: key }];
      const found = without({ accounts, options: cli() });
      assert.deepEqual(ids(found), ['error:sessions-accounts-key-name']);
      assert.match(found[0].message, /"builder"/);
      // the same key in every other field a message of an account could show
      const everywhere = [[{ ...ACCOUNTS[1], id: `${key}!`, secretEnv: key }], [{ ...ACCOUNTS[1], id: key, adapter: 'github-copilot' }], [ACCOUNTS[0], { ...ACCOUNTS[1], adapter: 'codex' }]]
        .flatMap((list) => checkAccounts(factsOf({ accounts: list, roles: { implementer: { account: list.at(-1).id } }, options: { ...cli({ agentEnvironment: key, agentVersion: key, apiKeyEnv: key }), 'sessions-codex': { codexEnvironment: key }, 'sessions-github-copilot': { assignTokenEnv: key } } })));
      assert.ok(everywhere.length > 3);
      if (!/^[a-z][a-z0-9-]{0,39}$/.test(key)) assert.ok(!everywhere.some((f) => f.message.includes(key)), 'the key was printed');
    }
  });
  test('the main AI is adapters.sessions when it has an account, whatever the order; without an account a warning names the first one', () => {
    const swapped = [ACCOUNTS[1], ACCOUNTS[0]];
    const roles = { implementer: { account: 'builder' } };
    assert.deepEqual(ids(without({ options: cli(), accounts: swapped, roles })), ['info:sessions-accounts-soon']);
    const lone = without({ options: cli(), accounts: [ACCOUNTS[1]], roles });
    assert.deepEqual(ids(lone), ['warn:sessions-accounts-main']);
    assert.match(lone[0].message, /"builder"/);
    assert.doesNotThrow(() => checkAccounts(factsOf({ options: cli(), accounts: [null, ...ACCOUNTS] })));
  });
  test('"coming soon" only when another AI than the main one builds', () => {
    const soon = (account) => ids(without({ options: cli(), roles: { implementer: { account } } }));
    assert.deepEqual(soon('builder'), ['info:sessions-accounts-soon']);
    assert.deepEqual(soon('claude-main'), []);
  });
  test('Codex as the second AI on an own server: a warning; on a machine of GitHub none', () => {
    const accounts = [ACCOUNTS[0], { ...ACCOUNTS[1], adapter: 'codex' }];
    const codex = (o) => ids(without({ accounts, options: { 'sessions-codex': { codexEnvironment: 'codex', models: MODELS, ...o } } }));
    assert.ok(codex({ codexHome: '/var/lib/codex' }).includes('warn:sessions-accounts-codex-server'));
    assert.deepEqual(codex({ auth: 'api-key', runsOn: 'ubuntu-24.04' }), []);
  });
  test('online: the public repository and the own server of the second AI are asked too, with the name of the account', async () => {
    const accounts = [ACCOUNTS[0], { ...ACCOUNTS[1], adapter: 'codex' }];
    const [open] = await checkPublicRepo({ call: async () => ({ private: false }) }, factsOf({ accounts, options: { 'sessions-codex': {} } }));
    assert.match(open.message, /^account "builder": /);
    const options = cli({ auth: 'endpoint', endpoint: 'https://ai.example.com/v1' });
    const [refused] = await checkEndpointOnline(factsOf({ options }), { fetchImpl: async () => ({ status: 401, ok: false }) });
    assert.match(refused.message, /^account "builder": /);
  });
});
