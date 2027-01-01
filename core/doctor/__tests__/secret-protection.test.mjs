// T12a (#265): `teamwain doctor --online`: a PUBLIC repository without secret scanning / push protection is a warning. READ-ONLY, never a silent pass.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSecretProtectionOnline } from '../checks-secret-protection.mjs';
import { onlineChecks } from '../online.mjs';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { baseFacts, ids } from './helpers.mjs';

const client = (data) => { const calls = []; return { calls, call: async (m, p) => { calls.push(`${m} ${p}`); if (data instanceof Error) throw data; return data; } }; };
const sa = (a, b) => ({ private: false, security_and_analysis: { secret_scanning: { status: a }, secret_scanning_push_protection: { status: b } } });
const facts = () => baseFacts({ releaseTrain: {} });

describe('doctor: secret protection of a public repository (online)', () => {
  test('both on = nothing; one or both off = a warning (not an error) that names the page and what is off', async () => {
    assert.deepEqual(await checkSecretProtectionOnline(client(sa('enabled', 'enabled')), facts()), []);
    const out = await checkSecretProtectionOnline(client(sa('enabled', 'disabled')), facts());
    assert.deepEqual(ids(out), ['warn:secret-protection']);
    assert.match(out[0].message, /secret_scanning_push_protection/);
    assert.ok(out[0].message.includes('https://github.com/acme/demo/settings/security_analysis'));
    assert.deepEqual(ids(await checkSecretProtectionOnline(client(sa('disabled', 'disabled')), facts())), ['warn:secret-protection']);
  });
  test('a private repository is not judged (the protection is a paid feature there)', async () => {
    assert.deepEqual(await checkSecretProtectionOnline(client({ ...sa('disabled', 'disabled'), private: true }), facts()), []);
  });
  test('GitHub shows the block only to admins: absent block and an unreadable repository are warnings, never a pass', async () => {
    assert.deepEqual(ids(await checkSecretProtectionOnline(client({ private: false }), facts())), ['warn:secret-protection']);
    assert.deepEqual(ids(await checkSecretProtectionOnline(client(Object.assign(new Error('x'), { status: 403 })), facts())), ['warn:secret-protection']);
  });
  test('wired into onlineChecks, which stays read-only (GET only)', async () => {
    const gh = client(sa('disabled', 'disabled'));
    const out = await onlineChecks(facts(), gh);
    assert.ok(ids(out).includes('warn:secret-protection'));
    assert.ok(gh.calls.every((c) => c.startsWith('GET ')));
  });
  test('texts exist in every language', () => {
    for (const lang of LANGUAGES) for (const k of ['doctor.secretProtection.off', 'doctor.secretProtection.unreadable']) {
      const text = t(k, { repo: 'a/b', what: 'w', url: 'u', status: '403' }, lang);
      assert.ok(text.length > 20 && !text.includes(k), `${lang} ${k}`);
    }
  });
});
