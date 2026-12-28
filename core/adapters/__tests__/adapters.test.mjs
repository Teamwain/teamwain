import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertDeployAdapter, assertApproveAdapter, assertNotifyAdapter, APPROVE_FUNCTIONS,
  probeDeployAdapter, probeApproveAdapter, probeNotifyAdapter,
} from '../contract.mjs';
import { loadAdapters } from '../load.mjs';
import { redactSecrets, REDACTION_PROBE, REDACTED } from '../redact.mjs';
import deployNone from '#adapters/deploy-none/index.mjs';
import approveNone from '#adapters/approve-none/index.mjs';
import { createConsoleNotify } from '#adapters/notify-console/index.mjs';

test('default adapters satisfy the contract', async () => {
  await probeDeployAdapter(assertDeployAdapter(deployNone, 'none'));
  await probeApproveAdapter(assertApproveAdapter(approveNone, 'none'));
  await probeNotifyAdapter(assertNotifyAdapter(createConsoleNotify(() => {}), 'console'));
});

test('broken adapters are rejected', async () => {
  assert.throws(() => assertDeployAdapter({ ...deployNone, planWindow: undefined }), /planWindow must be a function/);
  assert.throws(() => assertDeployAdapter({ ...deployNone, kind: 'approve' }), /kind must be "deploy"/);
  assert.throws(() => assertApproveAdapter({ kind: 'approve', name: 'x' }), /request must be a function/);
  assert.throws(() => assertNotifyAdapter({ ...createConsoleNotify(() => {}), redact: (t) => t }), /redact must return/);
  await assert.rejects(probeDeployAdapter({ ...deployNone, inventory: async () => 'nope' }), /inventory must be/);
  await assert.rejects(probeApproveAdapter({ ...approveNone, verify: async () => ({ ok: 'yes' }) }), /verify must return/);
});

test('approve-none never approves', async () => {
  for (const level of ['A', 'B', 'C']) {
    const req = await approveNone.request({ level, subject: 'x', sha: 'a'.repeat(40) });
    assert.equal(req.state, 'denied');
    const v = await approveNone.verify({ level, subject: 'x', sha: 'a'.repeat(40) });
    assert.equal(v.ok, false);
    assert.notEqual(v.code, 0);
    assert.match(v.message, /nothing was approved/);
  }
  assert.match(approveNone.denialMessage(2, 'B', 'x'), /denied/);
});

test('approve contract: deliver / parseResponse are required and probed', async () => {
  assert.ok(APPROVE_FUNCTIONS.includes('deliver') && APPROVE_FUNCTIONS.includes('parseResponse'));
  const { deliver, parseResponse, ...rest } = approveNone;
  assert.throws(() => assertApproveAdapter(rest), /deliver must be a function; parseResponse must be a function/);
  await assert.rejects(probeApproveAdapter({ ...approveNone, deliver: async () => ({ sent: 'yes' }) }), /deliver must return/);
  await assert.rejects(probeApproveAdapter({ ...approveNone, deliver: async () => ({ sent: false }) }), /explain a failure/);
  await assert.rejects(probeApproveAdapter({ ...approveNone, parseResponse: () => ({ kind: 'b' }) }), /parseResponse must return null for garbage/);
  await probeApproveAdapter({ ...approveNone, deliver: async () => ({ sent: true, ref: 'msg-1' }) });
});

test('approve-none: deliver reports no channel, parseResponse never parses anything', async () => {
  const req = { kind: 'b', repo: 'acme/demo', runUrl: '', items: [{ n: 7, sha: 'a'.repeat(40) }], tokens: { approve: 'A'.repeat(22) }, more: 0 };
  assert.deepEqual(await approveNone.deliver(req), { sent: false, error: 'no approval channel' });
  for (const raw of ['bap:' + 'A'.repeat(22) + ':7', '', null, undefined, {}]) assert.equal(approveNone.parseResponse(raw), null);
});

test('notify-console prints redacted output', async () => {
  const lines = [];
  const n = createConsoleNotify((l) => lines.push(l));
  const r = await n.send({ level: 'warn', text: `leak ${REDACTION_PROBE} API_KEY=abc123`, links: ['https://example.com/pr/1'] });
  assert.equal(r.sent, true);
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes(REDACTION_PROBE) && !lines[0].includes('abc123'));
  assert.ok(lines[0].includes(REDACTED) && lines[0].startsWith('[warn]') && lines[0].includes('https://example.com/pr/1'));
});

test('redactSecrets handles keys and bearer tokens', () => {
  const out = redactSecrets('Authorization: Bearer abcdefghijklmnop1234 and 123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  assert.ok(!out.includes('abcdefghijklmnop1234') && !out.includes('AAAAAAAAAA'));
  assert.equal(redactSecrets(undefined), '');
});

test('loadAdapters loads the defaults', async () => {
  const a = await loadAdapters({ adapters: { deploy: 'none', approve: 'none', notify: 'console' } });
  assert.equal(a.deploy.name, 'none');
  assert.equal(a.approve.kind, 'approve');
  assert.equal(a.notify.name, 'console');
});

test('loadAdapters fails closed', async () => {
  await assert.rejects(loadAdapters({ adapters: { deploy: 'nope', approve: 'none', notify: 'console' } }), /cannot load adapter "nope"/);
  await assert.rejects(loadAdapters({ adapters: { deploy: '../x', approve: 'none', notify: 'console' } }), /invalid adapter name/);
  await assert.rejects(loadAdapters({ adapters: { deploy: 'none', approve: 'none' } }), /invalid adapter name/);
  await assert.rejects(loadAdapters({}), /adapters is missing/);
});

test('loadAdapters rejects an adapter that breaks the contract', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'adapters-'));
  mkdirSync(join(dir, 'deploy-broken'));
  writeFileSync(join(dir, 'deploy-broken', 'index.mjs'), "export default { kind: 'deploy', name: 'broken' };\n");
  await assert.rejects(
    loadAdapters({ adapters: { deploy: 'broken', approve: 'none', notify: 'console' } }, { dir }),
    /inventory must be a function/,
  );
});

test('probeNotifyAdapter marks its call `probe: true` so a real channel does not contact its service', async () => {
  let seen;
  await probeNotifyAdapter({ ...createConsoleNotify(() => {}), send: async (m) => { seen = m; return { sent: false }; } });
  assert.equal(seen.probe, true);
});

test('loadAdapters: an adapter exporting create(config) is built from the project config; a plain default is used as is', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-adapters-'));
  // The temp dir is outside the package scope, so the stand-ins import the real adapters by file URL.
  const url = (a) => new URL(`../../../adapters/${a}/index.mjs`, import.meta.url).href;
  for (const [type, name, src] of [
    ['deploy', 'none', `export { default } from '${url('deploy-none')}';`],
    ['notify', 'console', `export { default } from '${url('notify-console')}';`],
    ['approve', 'cfg', `import base from '${url('approve-none')}';\nexport const create = (config) => ({ ...base, name: 'cfg', seen: config.marker });\nexport default { ...base, name: 'cfg', seen: 'default' };`],
  ]) {
    mkdirSync(join(dir, `${type}-${name}`), { recursive: true });
    writeFileSync(join(dir, `${type}-${name}`, 'index.mjs'), src);
  }
  const out = await loadAdapters({ marker: 'from-config', adapters: { deploy: 'none', approve: 'cfg', notify: 'console' } }, { dir });
  assert.equal(out.approve.seen, 'from-config');
});
