import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkNotifyWebhook } from '../checks-notify.mjs';
import { runInit, starterConfig, WEBHOOK_FORMATS } from '#core/init/init.mjs';
import { FORMATS } from '#adapters/notify-webhook/lib/constants.mjs';
import { runDoctor } from '../run.mjs';
import { baseFacts, ids, patchJson, readJson, tmp, REPO_ROOT } from './helpers.mjs';

const facts = (opts, env = {}) => { const f = baseFacts({}, (c) => ({ ...c, adapters: { ...c.adapters, notify: 'webhook' } })); f.config = { ...f.config, adapterOptions: { ...f.config.adapterOptions, 'notify-webhook': opts } }; f.env = env; return f; };

describe('doctor: notify webhook', () => {
  test('other notify adapters: no finding', () => assert.deepEqual(checkNotifyWebhook(baseFacts()), []));
  test('healthy: https URL in the variable → nothing', () => assert.deepEqual(checkNotifyWebhook(facts({ format: 'slack', urlEnv: 'HOOK_URL' }, { HOOK_URL: 'https://hooks.example.test/x' })), []));
  test('variable not set here → a warning naming the variable', () => {
    const out = checkNotifyWebhook(facts({ format: 'slack', urlEnv: 'HOOK_URL' }));
    assert.deepEqual(ids(out), ['warn:notify-webhook-env']);
    assert.match(out[0].message, /HOOK_URL/);
  });
  test('non-https or invalid value → error, the value is never printed', () => {
    for (const [v, id] of [['http://hooks.example.test/secretpath', 'notify-webhook-https'], ['nonsense secretpath', 'notify-webhook-url']]) {
      const out = checkNotifyWebhook(facts({ format: 'json' }, { NOTIFY_WEBHOOK_URL: v }));
      assert.deepEqual(ids(out), [`error:${id}`]);
      assert.ok(!out[0].message.includes('secretpath'));
    }
  });
  test('unknown format / level / mention, a pasted URL instead of a name, too many targets', () => {
    const out = checkNotifyWebhook(facts({ targets: [{ format: 'sms', minLevel: 'fatal', mention: 'all', urlEnv: 'https://hooks.example.test/secretpath' }] }));
    assert.deepEqual(ids(out), ['error:notify-webhook-format', 'error:notify-webhook-level', 'error:notify-webhook-mention', 'error:notify-webhook-url-env']);
    assert.ok(out.every((f) => !f.message.includes('secretpath')));
    assert.deepEqual(ids(checkNotifyWebhook(facts({ targets: Array.from({ length: 6 }, () => ({})) }))), ['error:notify-webhook-targets']);
  });
  test('every target is checked', () => {
    const out = checkNotifyWebhook(facts({ targets: [{ urlEnv: 'A_URL', format: 'slack' }, { urlEnv: 'B_URL', format: 'teams' }] }, { A_URL: 'https://a.example.test/h' }));
    assert.deepEqual(ids(out), ['warn:notify-webhook-env']);
    assert.match(out[0].message, /targets\[1\]/);
  });
});

describe('init --notify webhook', () => {
  test('the format lists of init and of the adapter are the same', () => assert.deepEqual(WEBHOOK_FORMATS, FORMATS));
  test('writes adapters.notify webhook + the options (names only), prints the attention line; the project then passes doctor offline', async () => {
    const dir = tmp();
    const r = runInit({ dir, repo: 'acme/demo', notify: 'webhook', format: 'slack', teamwainDir: REPO_ROOT });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(r.lines.some((l) => /NOTIFY_WEBHOOK_URL/.test(l)));
    const cfg = readJson(dir, 'teamwain.config.json');
    assert.equal(cfg.adapters.notify, 'webhook');
    assert.deepEqual(cfg.adapterOptions['notify-webhook'], { urlEnv: 'NOTIFY_WEBHOOK_URL', format: 'slack' });
    const d = await runDoctor({ dir, env: { NOTIFY_WEBHOOK_URL: 'https://hooks.example.test/x' }, json: true });
    const findings = JSON.parse(d.lines[0]).findings.filter((f) => /^notify-webhook/.test(f.id));
    assert.deepEqual(findings, []);
    patchJson(dir, 'teamwain.config.json', (c) => ({ ...c, adapterOptions: { ...c.adapterOptions, 'notify-webhook': { format: 'slack', urlEnv: 'https://x.test/h' } } }));
    const bad = await runDoctor({ dir, env: {}, json: true });
    // the schema already refuses a URL in `urlEnv`: doctor reports an unreadable config (the offline check stays as a second line for configs that bypass the schema)
    assert.equal(bad.code, 1);
    assert.ok(!bad.lines.join('\n').includes('x.test/h'));
  });
  test('bad input: unknown notify, webhook without / with a bad format, format without webhook → 2, nothing written', () => {
    for (const o of [{ notify: 'sms' }, { notify: 'webhook' }, { notify: 'webhook', format: 'sms' }, { format: 'slack' }, { notify: 'console', format: 'slack' }]) {
      assert.equal(runInit({ dir: tmp(), repo: 'acme/demo', ...o }).code, 2, JSON.stringify(o));
    }
    assert.equal(starterConfig({ repo: 'acme/demo', deploy: 'none', notify: 'console' }).adapters.notify, 'console');
  });
});
