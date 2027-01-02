// Ported from <upstream> scripts/release/__tests__/gh-idempotence.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// KAPITAN-IDEMPOTENCE-1 (#1968): neidempotentní požadavky se po 5xx / síti neopakují, GET ano; sloučení se po ztracené odpovědi ověří GETem. Bez sítě.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ghClient } from '#core/github/gh.mjs';
import { putMerge } from '#core/train/put-merge.mjs';

const res = (status, data = {}, headers = {}) => ({ status, ok: status < 400, text: async () => JSON.stringify(data), headers: new Map(Object.entries(headers)) });
const mk = (statuses, opts = {}) => {
  const calls = [];
  const fetchImpl = async (url, o) => { calls.push(o.method); const s = statuses[Math.min(calls.length - 1, statuses.length - 1)]; if (s === 'net') throw new Error('ECONNRESET'); return Array.isArray(s) ? res(...s) : res(s); };
  return { gh: ghClient({ token: 't', repo: 'o/r', fetchImpl, retries: 2, backoffMs: 0, ...opts }), calls };
};

test('PUT + 502 → jediný pokus', async () => {
  const { gh, calls } = mk([502]);
  assert.equal((await gh.raw('PUT', '/pulls/1/merge', {})).status, 502);
  assert.equal(calls.length, 1);
});
test('POST + chyba sítě → jediný pokus, výjimka', async () => {
  const { gh, calls } = mk(['net']);
  await assert.rejects(() => gh.raw('POST', '/issues/1/comments', {}), /ECONNRESET/);
  assert.equal(calls.length, 1);
});
test('PUT + 429 → opakuje; 403 s vyčerpaným limitem také', async () => {
  const a = mk([429, 200]);
  assert.equal((await a.gh.raw('PUT', '/x', {})).status, 200);
  assert.equal(a.calls.length, 2);
  const b = mk([[403, {}, { 'x-ratelimit-remaining': '0' }], 200]);
  assert.equal((await b.gh.raw('POST', '/x', {})).status, 200);
  assert.equal(b.calls.length, 2);
});
test('GET + 502 → opakuje; retryUnsafe opakuje i POST', async () => {
  const a = mk([502, 200]);
  assert.equal((await a.gh.raw('GET', '/x')).status, 200);
  assert.equal(a.calls.length, 2);
  const b = mk([502, 200]);
  assert.equal((await b.gh.raw('PATCH', '/x', {}, { retryUnsafe: true })).status, 200);
  assert.equal(b.calls.length, 2);
});

const SHA = 'a'.repeat(40);
const fakeGh = (putResult, pull) => ({ calls: [], async raw(m, p) { this.calls.push(`${m} ${p}`); if (putResult === 'net') throw new Error('socket'); return putResult; }, async call(m, p) { this.calls.push(`${m} ${p}`); if (pull instanceof Error) throw pull; return pull; } });
test('putMerge: PUT 502 a GET merged:true se správnou hlavou → ok', async () => {
  const gh = fakeGh({ status: 502, data: {} }, { merged: true, head: { sha: SHA }, merge_commit_sha: 'm1' });
  const r = await putMerge(gh, 7, SHA, {});
  assert.equal(r.status, 200); assert.equal(r.data.sha, 'm1');
});
test('putMerge: chyba sítě + merged:true → ok; 405 + merged:true → ok', async () => {
  assert.equal((await putMerge(fakeGh('net', { merged: true, head: { sha: SHA }, merge_commit_sha: 'm' }), 7, SHA, {})).status, 200);
  assert.equal((await putMerge(fakeGh({ status: 405, data: {} }, { merged: true, head: { sha: SHA }, merge_commit_sha: 'm' }), 7, SHA, {})).status, 200);
});
test('putMerge: merged:true s jinou hlavou → chyba', async () => {
  const r = await putMerge(fakeGh({ status: 502, data: {} }, { merged: true, head: { sha: 'b'.repeat(40) }, merge_commit_sha: 'm' }), 7, SHA, {});
  assert.equal(r.status, 502);
});
test('putMerge: merged:false nebo GET selže → původní chyba; 409 bez GET', async () => {
  assert.equal((await putMerge(fakeGh({ status: 502, data: {} }, { merged: false, head: { sha: SHA } }), 7, SHA, {})).status, 502);
  assert.equal((await putMerge(fakeGh({ status: 502, data: {} }, new Error('x')), 7, SHA, {})).status, 502);
  const gh = fakeGh({ status: 409, data: {} }, null);
  assert.equal((await putMerge(gh, 7, SHA, {})).status, 409);
  assert.equal(gh.calls.length, 1);
});
