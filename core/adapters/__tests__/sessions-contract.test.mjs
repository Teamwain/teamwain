// T2l1a: the `sessions` adapter type (contract + loader). No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ADAPTER_TYPES, SESSIONS_FUNCTIONS, SESSIONS_PAYLOAD_RE, assertSessionsAdapter, probeSessionsAdapter } from '#core/adapters/contract.mjs';
import { loadAdapters } from '#core/adapters/load.mjs';
import sessionsNone, { NO_SESSIONS } from '#adapters/sessions-none/index.mjs';
import { REDACTION_PROBE } from '#core/adapters/redact.mjs';

const good = () => ({ kind: 'sessions', name: 'x', fire: async () => ({ fired: false, error: 'e' }), redact: (t) => String(t).replaceAll(REDACTION_PROBE, '[R]') });

test('sessions is a contract type with fire + redact', () => {
  assert.ok(ADAPTER_TYPES.includes('sessions'));
  assert.deepEqual(SESSIONS_FUNCTIONS, ['fire', 'redact']);
});

test('sessions-none: fail closed, satisfies the contract', async () => {
  assertSessionsAdapter(sessionsNone, 'none');
  await probeSessionsAdapter(sessionsNone);
  assert.deepEqual(await sessionsNone.fire({ routine: 'r', payload: '#1' }), { fired: false, error: NO_SESSIONS });
  assert.equal(NO_SESSIONS, 'no sessions adapter');
});

test('payload shape: #N or #N kod:<32 hex>, nothing else', () => {
  for (const ok of ['#1', '#4821', `#7 kod:${'a'.repeat(32)}`]) assert.ok(SESSIONS_PAYLOAD_RE.test(ok), ok);
  for (const bad of ['1', '#0', '#07', '#7\n', '#7 x', `#7 kod:${'A'.repeat(32)}`, `#7 kod:${'a'.repeat(31)}`, `#7 kod:${'a'.repeat(32)} run`, '#1\n#2', '']) assert.equal(SESSIONS_PAYLOAD_RE.test(bad), false, JSON.stringify(bad));
});

test('broken sessions adapters are rejected', async () => {
  assert.throws(() => assertSessionsAdapter({ ...good(), kind: 'notify' }), /kind must be "sessions"/);
  assert.throws(() => assertSessionsAdapter({ ...good(), fire: undefined }), /fire must be a function/);
  assert.throws(() => assertSessionsAdapter({ ...good(), redact: (t) => t }), /redact must return a string without credentials/);
  assert.throws(() => assertSessionsAdapter({ ...good(), name: 'y' }, 'x'), /does not match/);
  // probe: an adapter that starts a session for the probe, accepts garbage payloads or throws is refused
  await assert.rejects(probeSessionsAdapter({ ...good(), fire: async () => ({ fired: true }) }), /must not start a session/);
  await assert.rejects(probeSessionsAdapter({ ...good(), fire: async () => ({ fired: false }) }), /must refuse a payload/);
  await assert.rejects(probeSessionsAdapter({ ...good(), fire: async () => ({ ok: 1 }) }), /fire must return \{fired\}/);
});

test('loader: sessions defaults to none, existing configs without the key keep working', async () => {
  const a = await loadAdapters({ adapters: { deploy: 'none', approve: 'none', notify: 'console' } });
  assert.equal(a.sessions.name, 'none');
  const b = await loadAdapters({ adapters: { deploy: 'none', approve: 'none', notify: 'console', sessions: 'claude-routines' } });
  assert.equal(b.sessions.name, 'claude-routines');
  assert.deepEqual(await b.sessions.fire({ routine: 'r', payload: '#1' }), { fired: false, error: 'role "r" is not in adapterOptions.sessions-claude-routines.routines' });
});

test('loader: an unknown / invalid sessions adapter fails closed (a missing key is the only default)', async () => {
  const base = { deploy: 'none', approve: 'none', notify: 'console' };
  await assert.rejects(loadAdapters({ adapters: { ...base, sessions: 'nope' } }), /cannot load adapter "nope"/);
  await assert.rejects(loadAdapters({ adapters: { ...base, sessions: '../x' } }), /invalid adapter name/);
  await assert.rejects(loadAdapters({ adapters: { ...base, sessions: 5 } }), /invalid adapter name/);
});

test('loader: a sessions adapter with create(config) gets the config (adapterOptions), the probe uses no network', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-sessions-'));
  mkdirSync(join(dir, 'sessions-cfg'));
  const url = new URL('../../../core/adapters/contract.mjs', import.meta.url).href;
  writeFileSync(join(dir, 'sessions-cfg', 'index.mjs'), `import { REDACTION_PROBE } from ${JSON.stringify(new URL('../redact.mjs', import.meta.url).href)};
export const create = (config) => ({ kind: 'sessions', name: 'cfg', marker: config.marker, redact: (t) => String(t).replaceAll(REDACTION_PROBE, 'x'), fire: async () => ({ fired: false, error: 'e' }) });\n// ${url}\n`);
  for (const t of ['deploy', 'approve', 'notify']) { /* the stand-ins for the other types are the real default adapters */ }
  const real = (a) => new URL(`../../../adapters/${a}/index.mjs`, import.meta.url).href;
  for (const [t, n] of [['deploy', 'none'], ['approve', 'none'], ['notify', 'console']]) { mkdirSync(join(dir, `${t}-${n}`)); writeFileSync(join(dir, `${t}-${n}`, 'index.mjs'), `export { default } from ${JSON.stringify(real(`${t}-${n}`))};\n`); }
  const out = await loadAdapters({ marker: 'from-config', adapters: { deploy: 'none', approve: 'none', notify: 'console', sessions: 'cfg' } }, { dir: dir.replace(/\/$/, '') });
  assert.equal(out.sessions.marker, 'from-config');
});
