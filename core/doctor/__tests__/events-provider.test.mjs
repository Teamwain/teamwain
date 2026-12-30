// T45h1 (#1143): Google Jules has ended — a project that still starts it by GitHub events gets exactly one warning, in its own language.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { translator } from '#core/i18n/index.mjs';
import { checkEventsProvider } from '../checks-events-provider.mjs';
import { CHECKS } from '../run.mjs';
import { runChecks } from '../finding.mjs';
import { baseFacts, ids } from './helpers.mjs';

const WARNING = 'warn:sessions-events-jules-ended';
/** The config goes through the schema: the old settings must load. */
const facts = (options, { sessions = 'github-events', ...over } = {}) => baseFacts(over, (c) => ({ ...c, adapters: { ...c.adapters, sessions }, adapterOptions: { ...c.adapterOptions, 'sessions-github-events': options } }));
const account = { id: 'google', adapter: 'github-events', secretEnv: 'X_TOKEN' };

describe('doctor: Google Jules has ended', () => {
  test('old settings load; the whole offline doctor adds exactly one warning', () => {
    for (const o of [{ provider: 'gemini' }, { provider: 'gemini', jules: { label: 'ai-jules' } }]) {
      const all = ids(runChecks(CHECKS, facts(o)));
      const others = ids(runChecks(CHECKS, facts({ ...o, provider: 'claude' })));
      assert.deepEqual(all.filter((x) => x === WARNING), [WARNING]);
      assert.deepEqual(all.filter((x) => x !== WARNING), others);
    }
  });
  test('claude, codex, copilot and an adapter that is not used: nothing', () => {
    for (const provider of ['claude', 'codex', 'copilot', undefined]) assert.deepEqual(checkEventsProvider(facts(provider ? { provider } : {})), []);
    assert.deepEqual(checkEventsProvider(facts({ provider: 'gemini' }, { sessions: 'none' })), []);
  });
  test('used only by an account of the Dispatcher: one warning', () => assert.deepEqual(ids(checkEventsProvider(facts({ provider: 'gemini' }, { sessions: 'none', dispatch: { accounts: [account] } }))), [WARNING]));
  test('cs, en, de: the text says the service ended and names the setting', () => {
    const texts = ['cs', 'en', 'de'].map((l) => checkEventsProvider({ ...facts({ provider: 'gemini' }), tr: translator(l) })[0].message);
    [/skončila.*jiné AI/, /has ended.*another AI/, /beendet.*anderen KI/].forEach((re, i) => assert.match(texts[i], re));
    for (const m of texts) assert.ok(m.includes('adapterOptions.sessions-github-events.provider'));
  });
});
