// Tests of src/core/auth.ts: run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authMessage, cleanEmail, emailRedirect, readSupabaseConfig } from './auth.ts';

const jwt = (role: string) => `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify({ role })).replace(/=+$/, '')}.c2ln`;
const URL_OK = 'https://abcdefgh.supabase.co';

test('a public key and a project URL are accepted (publishable key and the older anon JWT)', () => {
  assert.deepEqual(readSupabaseConfig({ url: ` ${URL_OK}/ `, key: 'sb_publishable_AbC-123_x' }), { ok: true, url: URL_OK, key: 'sb_publishable_AbC-123_x' });
  assert.equal(readSupabaseConfig({ url: 'http://127.0.0.1:54321', key: jwt('anon') }).ok, true);
});

test('missing values give "missing", never an exception (the app shows a guide)', () => {
  for (const env of [{}, { url: URL_OK }, { key: 'sb_publishable_x' }, { url: '', key: '' }, { url: 5, key: null }]) assert.deepEqual(readSupabaseConfig(env), { ok: false, reason: 'missing' });
});

test('a SECRET key is refused in every form (sb_secret_, service_role JWT, sbp_ token)', () => {
  for (const key of ['sb_secret_abc123', jwt('service_role'), 'sbp_0123456789abcdef']) assert.deepEqual(readSupabaseConfig({ url: URL_OK, key }), { ok: false, reason: 'secret-key' }, key);
});

test('strange keys and URLs are refused', () => {
  for (const key of ['hello', 'sb_publishable_', 'sb_publishable_a b', jwt('authenticated'), 'a.b.c', 'x'.repeat(500)]) assert.equal(readSupabaseConfig({ url: URL_OK, key }).ok, false, key);
  for (const url of ['http://evil.example', 'https://x', 'https://user@abc.supabase.co', 'https://abc.supabase.co/rest/v1', 'javascript:alert(1)', 'ftp://abc.supabase.co']) assert.deepEqual(readSupabaseConfig({ url, key: 'sb_publishable_x' }), { ok: false, reason: 'bad-url' }, url);
});

test('cleanEmail trims, lower-cases and refuses what cannot be an address', () => {
  assert.equal(cleanEmail('  Anna@Example.COM '), 'anna@example.com');
  for (const bad of ['', 'anna', 'anna@', '@x.cz', 'a b@x.cz', 'a@@x.cz', 'a@x', 'a@x..cz', `${'a'.repeat(250)}@x.cz`, null, 7]) assert.equal(cleanEmail(bad), '', String(bad));
});

test('emailRedirect keeps the app address and drops query and fragment', () => {
  assert.equal(emailRedirect('https://me.github.io/app/?code=1#access_token=x'), 'https://me.github.io/app/');
  assert.equal(emailRedirect('http://localhost:5173/'), 'http://localhost:5173/');
  for (const bad of ['javascript:alert(1)', 'file:///etc', '', null]) assert.equal(emailRedirect(bad), '');
});

test('authMessage maps server errors to a small set of human sentences', () => {
  assert.equal(authMessage({ status: 429, message: 'x' }), 'rateLimited');
  assert.equal(authMessage({ message: 'For security purposes, you can only request this after 49 seconds' }), 'rateLimited');
  assert.equal(authMessage({ message: 'Unable to validate email address: invalid format' }), 'invalidEmail');
  assert.equal(authMessage(new TypeError('Failed to fetch')), 'network');
  assert.equal(authMessage(undefined), 'generic');
  assert.equal(authMessage({ message: 'boom' }), 'generic');
});
