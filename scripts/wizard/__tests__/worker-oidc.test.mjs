// T71e1 (#666): OIDC verification of GitHub Actions tokens for the Worker. No network: own RSA key, fake JWKS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { b64urlEncode } from '../../../worker/src/crypto.mjs';
import { OIDC_ISSUER, verifyOidc } from '../../../worker/src/oidc.mjs';

const AUD = 'https://api.example.test';
const NOW = 1_800_000_000_000;
const enc = (o) => b64urlEncode(new TextEncoder().encode(JSON.stringify(o)));
const gen = () => crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const pair = await gen();
const other = await gen();
const pub = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };

async function mint(over = {}, { key = pair.privateKey, header = { alg: 'RS256', kid: 'k1' } } = {}) {
  const claims = { iss: OIDC_ISSUER, aud: AUD, exp: NOW / 1000 + 300, nbf: NOW / 1000 - 5, repository: 'o/r', repository_id: '42', ...over };
  const head = `${enc(header)}.${enc(claims)}`;
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head)));
  return `${head}.${b64urlEncode(sig)}`;
}
const fakeFetch = (calls = []) => async (url) => { calls.push(url); return { ok: true, json: async () => ({ keys: [pub] }) }; };
const check = (t, over) => verifyOidc(fakeFetch(), {}, t, { audience: AUD, now: NOW, ...over });

test('valid token -> repository and repository_id from the claims', async () => {
  assert.deepEqual(await check(await mint()), { repository: 'o/r', repositoryId: '42', ref: '', eventName: '' });
});

test('bad signature, foreign iss, other aud, expired, missing repository_id, alg none/HS256 -> null', async () => {
  assert.equal(await check(await mint({}, { key: other.privateKey })), null);
  assert.equal(await check(await mint({ iss: 'https://evil.example' })), null);
  assert.equal(await check(await mint({ aud: 'https://other.example' })), null);
  assert.equal(await check(await mint({ exp: NOW / 1000 - 120 })), null);
  assert.equal(await check(await mint({ nbf: NOW / 1000 + 600 })), null);
  assert.equal(await check(await mint({ repository_id: undefined })), null);
  assert.equal(await check(await mint({}, { header: { alg: 'none', kid: 'k1' } })), null);
  assert.equal(await check(await mint({}, { header: { alg: 'HS256', kid: 'k1' } })), null);
  assert.equal(await check('a.b'), null);
});

test('JWKS is cached; an unknown kid refreshes once', async () => {
  const calls = [];
  const cache = {};
  const f = fakeFetch(calls);
  const t = await mint();
  await verifyOidc(f, cache, t, { audience: AUD, now: NOW });
  await verifyOidc(f, cache, t, { audience: AUD, now: NOW + 1000 });
  assert.equal(calls.length, 1);
  assert.equal(await verifyOidc(f, cache, await mint({}, { header: { alg: 'RS256', kid: 'zzz' } }), { audience: AUD, now: NOW }), null);
  assert.equal(calls.length, 2);
});

test('unknown kid forces a JWKS refresh at most once per 60 s; invalid JSON or a failing fetch -> null, not an exception', async () => {
  const calls = [];
  const cache = {};
  const f = fakeFetch(calls);
  const bad = await mint({}, { header: { alg: 'RS256', kid: 'zzz' } });
  await verifyOidc(f, cache, await mint(), { audience: AUD, now: NOW });
  for (const dt of [0, 1000, 30_000]) assert.equal(await verifyOidc(f, cache, bad, { audience: AUD, now: NOW + dt }), null);
  assert.equal(calls.length, 2, 'one fill + one forced refresh');
  await verifyOidc(f, cache, bad, { audience: AUD, now: NOW + 61_000 });
  assert.equal(calls.length, 3);
  const junk = async () => ({ ok: true, json: async () => { throw new SyntaxError('x'); } });
  assert.equal(await verifyOidc(junk, {}, await mint(), { audience: AUD, now: NOW }), null);
  assert.equal(await verifyOidc(async () => { throw new Error('net'); }, {}, await mint(), { audience: AUD, now: NOW }), null);
});
