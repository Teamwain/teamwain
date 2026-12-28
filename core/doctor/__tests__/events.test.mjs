import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkEvents } from '../checks-events.mjs';
import { CHECKS } from '../run.mjs';
import { baseFacts, ids } from './helpers.mjs';

const URL_OK = 'https://dash.example.test/ingest';
const facts = (events, { env = { FACTORY_EVENT_HMAC: 'k' }, adapters = { approve: 'chat', notify: 'chat' } } = {}) => {
  const f = baseFacts({}, (c) => ({ ...c, events }));
  return { ...f, config: { ...f.config, adapters: { ...f.config.adapters, ...adapters } }, env };
};

describe('doctor: signed event output', () => {
  test('the check runs in doctor; no `events` = no finding, a healthy setting = no finding', () => {
    assert.ok(CHECKS.some(([, fn]) => fn === checkEvents));
    assert.deepEqual(checkEvents(baseFacts()), []);
    assert.deepEqual(checkEvents(facts({ url: URL_OK })), []);
  });
  test('an address without https, with credentials or invalid = an error that does not print it', () => {
    for (const url of ['http://dash.example.test/hidden', 'https://user:hidden@dash.example.test/', 'hidden']) {
      const out = checkEvents(facts({ url }));
      assert.deepEqual(ids(out), ['error:events-url'], url);
      assert.ok(!out[0].message.includes('hidden'));
    }
  });
  test('two equal headers = an error', () => assert.deepEqual(ids(checkEvents(facts({ url: URL_OK, timestampHeader: 'X-A', signatureHeader: 'x-a' }))), ['error:events-headers']));
  test('the variable is missing or empty = a warning that names it and the secret', () => {
    for (const env of [{}, { FACTORY_EVENT_HMAC: ' ' }]) {
      const out = checkEvents(facts({ url: URL_OK }, { env }));
      assert.deepEqual(ids(out), ['warn:events-env']);
      assert.match(out[0].message, /FACTORY_EVENT_HMAC.*EVENT_HMAC_SECRET/);
    }
  });
  test('a name the GitHub workflows do not pass on = a warning', () => assert.deepEqual(ids(checkEvents(facts({ url: URL_OK, secretEnv: 'MY_KEY' }, { env: { MY_KEY: 'k' } }))), ['warn:events-secret-env']));
  test('the output is on without approvals / with a notify adapter that does not copy messages = warnings', () => {
    assert.deepEqual(ids(checkEvents(facts({ url: URL_OK }, { adapters: { approve: 'none', notify: 'console' } }))), ['warn:events-approve', 'warn:events-notify']);
  });
});
