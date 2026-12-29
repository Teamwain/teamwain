// Ported from <upstream> scripts/deploy/__tests__/smoke-args.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { optValue, fetchWithTimeout, smokeFetchTimeoutMs } from '../lib/smoke-args.mjs';

test('optValue: přepínač bez hodnoty nebo s dalším přepínačem = výjimka', () => {
  assert.throws(() => optValue(['--only', '--no-http'], '--only'), /--only needs a value/);
  assert.throws(() => optValue(['--since'], '--since'), /--since needs a value/);
  assert.equal(optValue(['--only', 'a,b'], '--only'), 'a,b');
  assert.equal(optValue(['--only', ''], '--only'), '');
  assert.equal(optValue(['--no-http'], '--only'), null);
});

test('limit je 45 s', () => assert.equal(smokeFetchTimeoutMs, 45_000));

test('fetchWithTimeout: fetch, který neodpoví, skončí timeoutem do 1 s', async () => {
  const fetchImpl = (_u, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(signal.reason)));
  const t0 = Date.now();
  await assert.rejects(fetchWithTimeout('https://example.invalid/', {}, { ms: 50, fetchImpl }), (e) => ['TimeoutError', 'AbortError'].includes(e.name));
  assert.ok(Date.now() - t0 < 1000);
});

test('fetchWithTimeout: tělo, které se nedočte, skončí timeoutem', async () => {
  const fetchImpl = async () => ({ status: 200, text: () => new Promise(() => {}) });
  const t0 = Date.now();
  await assert.rejects(fetchWithTimeout('https://example.invalid/', {}, { ms: 50, fetchImpl }), (e) => ['TimeoutError', 'AbortError'].includes(e.name));
  assert.ok(Date.now() - t0 < 1000);
});

test('fetchWithTimeout: normální odpověď vrátí status a tělo; signál se předává', async () => {
  let seen;
  const fetchImpl = async (_u, init) => { seen = init.signal; return { status: 204, text: async () => 'ok' }; };
  assert.deepEqual(await fetchWithTimeout('https://example.invalid/', {}, { fetchImpl }), { status: 204, body: 'ok' });
  assert.ok(seen instanceof AbortSignal);
});

test('fetchWithTimeout: bez vstříknutého klienta je chyba (žádný výchozí fetch, fail closed)', async () => {
  await assert.rejects(fetchWithTimeout('https://example.invalid/', {}, { ms: 50 }), /fetchImpl was not injected/);
});
