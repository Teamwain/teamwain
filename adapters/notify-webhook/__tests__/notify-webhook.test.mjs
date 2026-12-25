// Tests of the notify-webhook adapter. No network: fetch and sleep are injected. The webhook URLs below are fake values built at run time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertNotifyAdapter, probeNotifyAdapter } from '#core/adapters/contract.mjs';
import { loadAdapters } from '#core/adapters/load.mjs';
import { REDACTED, REDACTION_PROBE } from '#core/adapters/redact.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { create, createNotifyWebhook } from '../index.mjs';
import { ATTEMPTS, FORMATS, TEXT_MAX } from '../lib/constants.mjs';
import { buildPayload, clipText } from '../lib/formats.mjs';
import { redactWebhook } from '../lib/redact.mjs';

const SLACK = `https://hooks.slack.com/services/T${'1'.repeat(8)}/B${'2'.repeat(8)}/${'x'.repeat(24)}`;
const DISCORD = `https://discord.com/api/webhooks/${'9'.repeat(18)}/${'y'.repeat(40)}`;
const TEAMS = `https://prod-01.westeurope.logic.azure.com:443/workflows/${'a'.repeat(32)}/triggers/manual/paths/invoke?api-version=2016-06-01&sig=${'z'.repeat(30)}`;
const OWN = 'https://hooks.example.test/in/abcdef123456';

function fakeNet(plan = []) {
  const calls = [];
  const sleeps = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const step = plan[calls.length - 1] ?? { ok: true, status: 200 };
    if (step.throw) throw Object.assign(new Error(step.throw), step.cause ? { cause: step.cause } : {});
    return { ok: step.ok ?? (step.status ?? 200) < 300, status: step.status ?? 200, headers: { get: (h) => step.headers?.[h] ?? null } };
  };
  return { calls, sleeps, fetchImpl, sleep: async (ms) => { sleeps.push(ms); } };
}
const cfg = (opts) => ({ adapterOptions: { 'notify-webhook': opts } });
const make = (opts, net, env) => createNotifyWebhook({ config: cfg(opts), env, fetchImpl: net.fetchImpl, sleep: net.sleep });

test('contract: structure, probe without network, redaction of a credential', async () => {
  const net = fakeNet();
  const a = make({ format: 'slack' }, net, { NOTIFY_WEBHOOK_URL: SLACK });
  assertNotifyAdapter(a, 'webhook');
  await probeNotifyAdapter(a);
  assert.equal(net.calls.length, 0, 'probe must not touch the network even when the variable is set');
  assert.ok(!a.redact(REDACTION_PROBE).includes(REDACTION_PROBE));
});

test('loader: create(config) binds the options; a project can switch it on', async () => {
  const config = parseProjectConfig({ ...starterConfig({ repo: 'acme/demo', deploy: 'none', notify: 'webhook', format: 'discord' }) });
  const adapters = await loadAdapters(config);
  assert.equal(adapters.notify.name, 'webhook');
  assert.equal(typeof create(config).send, 'function');
});

test('schema: format and targets are validated', () => {
  const base = starterConfig({ repo: 'acme/demo', deploy: 'none', notify: 'webhook', format: 'slack' });
  assert.throws(() => parseProjectConfig({ ...base, adapterOptions: { 'notify-webhook': { format: 'sms' } } }));
  assert.throws(() => parseProjectConfig({ ...base, adapterOptions: { 'notify-webhook': { urlEnv: 'https://x.test/h' } } }));
  parseProjectConfig({ ...base, adapterOptions: { 'notify-webhook': { targets: [{ urlEnv: 'A_URL', format: 'teams', minLevel: 'warn' }] } } });
});

test('slack: { text } with escaped &<>, level mark, POST JSON, redirect refused, timeout signal', async () => {
  const net = fakeNet();
  const r = await make({ format: 'slack' }, net, { NOTIFY_WEBHOOK_URL: SLACK }).send({ level: 'warn', text: 'a<b> & <!channel>', links: ['https://x.test/r?a=1&b=2'] });
  assert.deepEqual([r.sent, r.delivered], [true, 1]);
  const [c] = net.calls;
  assert.equal(c.url, SLACK);
  assert.equal(c.init.method, 'POST');
  assert.equal(c.init.redirect, 'error');
  assert.ok(c.init.signal instanceof AbortSignal);
  assert.equal(c.init.headers['Content-Type'], 'application/json');
  assert.deepEqual(c.body, { text: '🟡 a&lt;b&gt; &amp; &lt;!channel&gt;\nhttps://x.test/r?a=1&amp;b=2' });
});

test('discord: content, no ping by user text, embeds suppressed; quiet adds SUPPRESS_NOTIFICATIONS; loud + mention: here pings', async () => {
  const net = fakeNet();
  const env = { NOTIFY_WEBHOOK_URL: DISCORD };
  await make({ format: 'discord' }, net, env).send({ level: 'info', text: '✅ ok @everyone' });
  assert.deepEqual(net.calls[0].body, { content: '✅ ok @everyone', allowed_mentions: { parse: [] }, flags: 4 | 4096 });
  await make({ format: 'discord', mention: 'here' }, net, env).send({ level: 'error', text: '🔴 broke' });
  assert.deepEqual(net.calls[1].body, { content: '@here 🔴 broke', allowed_mentions: { parse: ['everyone'] }, flags: 4 });
  await make({ format: 'discord', mention: 'here' }, net, env).send({ level: 'error', text: '🔴 broke', silent: true });
  assert.deepEqual(net.calls[2].body.allowed_mentions, { parse: [] }, 'a quiet message never mentions');
});

test('slack: mention here only for a loud message', async () => {
  const net = fakeNet();
  const a = make({ format: 'slack', mention: 'here' }, net, { NOTIFY_WEBHOOK_URL: SLACK });
  await a.send({ level: 'error', text: 'x' });
  await a.send({ level: 'info', text: 'y' });
  assert.equal(net.calls[0].body.text, '<!here> 🔴 x');
  assert.equal(net.calls[1].body.text, 'ℹ️ y');
});

test('teams: message with an Adaptive Card attachment', async () => {
  const net = fakeNet();
  await make({ format: 'teams' }, net, { NOTIFY_WEBHOOK_URL: TEAMS }).send({ level: 'error', text: 'boom' });
  const b = net.calls[0].body;
  assert.equal(b.type, 'message');
  assert.equal(b.attachments[0].contentType, 'application/vnd.microsoft.card.adaptive');
  assert.deepEqual(b.attachments[0].content.body, [{ type: 'TextBlock', text: '🔴 boom', wrap: true }]);
  assert.equal(b.attachments[0].content.type, 'AdaptiveCard');
});

test('json: structured body without the level mark in the text', async () => {
  const net = fakeNet();
  await make({ format: 'json' }, net, { NOTIFY_WEBHOOK_URL: OWN }).send({ level: 'warn', text: 'hello', links: ['https://x.test/1'] });
  assert.deepEqual(net.calls[0].body, { level: 'warn', attention: 'waiting', text: 'hello', links: ['https://x.test/1'], silent: false });
});

test('size: every format is cut to its limit (and never mid-entity in slack)', () => {
  for (const f of FORMATS) {
    const body = buildPayload(f, { text: 'x'.repeat(50000), level: 'info', quiet: true, mention: 'none' });
    const text = f === 'slack' ? body.text : f === 'discord' ? body.content : f === 'teams' ? body.attachments[0].content.body[0].text : body.text;
    assert.ok(text.length <= TEXT_MAX[f], f);
    assert.ok(text.endsWith('…'), f);
  }
  const s = buildPayload('slack', { text: '&'.repeat(5000), level: 'info', quiet: true, mention: 'none' }).text;
  assert.ok(s.length <= TEXT_MAX.slack && !/&[a-z]{0,3}…$/.test(s));
  assert.equal(clipText('abc', 10), 'abc');
});

test('redaction: tokens, the URL itself and signed parameters never reach the body, the error or the result', async () => {
  const net = fakeNet([{ status: 500 }, { status: 500 }, { throw: `connect failed ${TEAMS}`, cause: { code: 'ECONNRESET' } }]);
  const a = make({ format: 'json' }, net, { NOTIFY_WEBHOOK_URL: TEAMS });
  const r = await a.send({ level: 'error', text: `token ${REDACTION_PROBE} url ${TEAMS} and ${SLACK}`, links: [DISCORD] });
  const sent = JSON.stringify(net.calls[0].body);
  for (const secret of [REDACTION_PROBE, TEAMS, SLACK, DISCORD, 'z'.repeat(30)]) assert.ok(!sent.includes(secret));
  assert.ok(sent.includes(REDACTED));
  assert.equal(r.sent, false);
  assert.ok(!JSON.stringify(r).includes('z'.repeat(30)) && !r.error.includes('logic.azure.com'));
  assert.match(r.error, /ECONNRESET/);
  assert.ok(!redactWebhook(`${SLACK} ${DISCORD}`).match(/hooks\.slack|webhooks\//));
});

test('missing / non-https / invalid / credentialed URL = { sent: false, error } naming the variable only; no network call', async () => {
  for (const [value, re] of [[undefined, /missing environment variable: NOTIFY_WEBHOOK_URL/], ['http://hooks.example.test/in/secretpath', /must be an https/], ['not a url', /not a valid URL/], ['https://user:pw@hooks.example.test/x', /credentials/]]) {
    const net = fakeNet();
    const r = await make({ format: 'json' }, net, value === undefined ? {} : { NOTIFY_WEBHOOK_URL: value }).send({ level: 'info', text: 't' });
    assert.equal(r.sent, false);
    assert.match(r.error, re);
    assert.ok(!r.error.includes('secretpath') && !r.error.includes('pw@'));
    assert.equal(net.calls.length, 0);
  }
});

test('bad options are returned, not thrown, and a pasted URL is not echoed', async () => {
  const r = await make({ urlEnv: OWN }, fakeNet(), {}).send({ level: 'info', text: 't' });
  assert.equal(r.sent, false);
  assert.ok(r.error && !r.error.includes(OWN));
  assert.match((await make({ format: 'sms' }, fakeNet(), {}).send({ text: 't' })).error, /format/);
  assert.match((await make({ targets: [] }, fakeNet(), {}).send({ text: 't' })).error, /targets/);
});

test('retries: 5xx and 429 (Retry-After honoured, capped), network error; 4xx and redirects end at once', async () => {
  let net = fakeNet([{ status: 503 }, { status: 429, headers: { 'retry-after': '99' } }, { status: 200 }]);
  let r = await make({ format: 'json' }, net, { NOTIFY_WEBHOOK_URL: OWN }).send({ level: 'info', text: 't' });
  assert.deepEqual([r.sent, r.attempts, net.sleeps], [true, 3, [2000, 15000]]);
  net = fakeNet([{ throw: 'fetch failed' }, { throw: 'fetch failed' }, { throw: 'fetch failed' }]);
  r = await make({ format: 'json' }, net, { NOTIFY_WEBHOOK_URL: OWN }).send({ level: 'info', text: 't' });
  assert.deepEqual([r.sent, net.calls.length], [false, ATTEMPTS]);
  net = fakeNet([{ status: 404 }]);
  r = await make({ format: 'json' }, net, { NOTIFY_WEBHOOK_URL: OWN }).send({ level: 'info', text: 't' });
  assert.deepEqual([r.sent, net.calls.length, /HTTP 404/.test(r.error)], [false, 1, true]);
  net = fakeNet([{ status: 302 }]);
  r = await make({ format: 'json' }, net, { NOTIFY_WEBHOOK_URL: OWN }).send({ level: 'info', text: 't' });
  assert.match(r.error, /redirect refused/);
  assert.equal(net.calls.length, 1);
});

test('targets: minLevel filters, formats differ, one failure is reported while the other still goes out', async () => {
  const opts = { targets: [{ urlEnv: 'A_URL', format: 'slack' }, { urlEnv: 'B_URL', format: 'discord', minLevel: 'error' }, { urlEnv: 'C_URL', format: 'json', minLevel: 'warn' }] };
  const env = { A_URL: SLACK, B_URL: DISCORD, C_URL: OWN };
  let net = fakeNet();
  let r = await make(opts, net, env).send({ level: 'info', text: 'i' });
  assert.deepEqual([r.sent, r.delivered, net.calls.map((c) => c.url)], [true, 1, [SLACK]]);
  net = fakeNet();
  r = await make(opts, net, env).send({ level: 'error', text: 'e' });
  assert.deepEqual([r.sent, r.delivered, net.calls.map((c) => c.url)], [true, 3, [SLACK, DISCORD, OWN]]);
  net = fakeNet([{ status: 200 }, { status: 400 }, { status: 200 }]);
  r = await make(opts, net, env).send({ level: 'error', text: 'e' });
  assert.deepEqual([r.sent, r.delivered], [false, 2]);
  assert.match(r.error, /^target 2 \(discord\): HTTP 400$/);
  const only = await make({ targets: [{ urlEnv: 'A_URL', format: 'slack', minLevel: 'error' }] }, fakeNet(), env).send({ level: 'info', text: 'i' });
  assert.deepEqual(only, { sent: false, reason: 'below minLevel' });
});

test('empty message and an unknown level', async () => {
  const net = fakeNet();
  const a = make({ format: 'json' }, net, { NOTIFY_WEBHOOK_URL: OWN });
  assert.deepEqual(await a.send({ level: 'info', text: '  ' }), { sent: false, reason: 'empty message' });
  await a.send({ level: 'loud', text: 'x' });
  assert.equal(net.calls[0].body.level, 'info');
});
