// Ported from <upstream> scripts/release/__tests__/tap-slots.test.mjs @ 8e2a265 (UPSTREAM.md) - the part for b-approval-pending.mjs.
// The window guard, tapRequested and the tapSlots config belong to the window/captain step; here only the pending-request rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { B_TTL_MS } from '#core/approval/b-approval.mjs';
import { hasLivePending, needsRequest, isManualRun, filterNeedsRequest } from '#core/approval/b-approval-pending.mjs';
import { NOW, T, SHA, OTHER, pending, pendingFor, success } from './helpers.mjs';

test('platná čekající žádost (pending od kapitána, < 24 h, bez terminálního statusu) → PR do nové zprávy nejde', () => {
  const st = [pendingFor()];
  assert.equal(hasLivePending(st, { now: NOW }), true);
  assert.equal(needsRequest(st, { now: NOW }), false);
});

test('ruční běh pošle žádost znovu i pro PR s platnou žádostí', () => {
  assert.equal(needsRequest([pendingFor()], { manual: true, now: NOW }), true);
});

test('PR bez žádosti, s prošlou, vyřízenou nebo cizí žádostí → do zprávy jde', () => {
  assert.equal(needsRequest([], { now: NOW }), true, 'žádná žádost');
  assert.equal(needsRequest([pendingFor()], { now: T * 1000 + B_TTL_MS + 1000 }), true, 'platnost 24 h vypršela');
  assert.equal(needsRequest([pendingFor({}, { creator: { login: 'someone' } })], { now: NOW }), true, 'status nezaložil kapitán');
  assert.equal(needsRequest([pending({ description: 'Čeká na klepnutí' })], { now: NOW }), true, 'popis bez r= t= n= x=');
  assert.equal(needsRequest([success(), pendingFor()], { now: NOW }), true, 'nejnovější je success (schváleno) — pending už neplatí');
  assert.equal(needsRequest([pendingFor({}, { state: 'error' })], { now: NOW }), true, 'zpráva nešla odeslat (error)');
  assert.equal(needsRequest([pendingFor(), success({ created_at: '2026-10-20T09:31:00Z' })].reverse(), { now: NOW }), true, 'terminální status pod pendingem');
  assert.equal(needsRequest([pendingFor()], { now: T * 1000 - 10 * 60 * 1000 }), true, 'žádost z budoucnosti');
});

test('isManualRun: jen workflow_dispatch se source=manual nebo bez source', () => {
  assert.equal(isManualRun('workflow_dispatch', { source: 'manual' }), true);
  assert.equal(isManualRun('workflow_dispatch', {}), true);
  assert.equal(isManualRun('workflow_dispatch', { source: 'timer' }), false);
  assert.equal(isManualRun('schedule', {}), false);
  assert.equal(isManualRun(undefined), false);
});

// ── SHIP-TAP-HOURLY-0: filtr plánu (`riskb` jen PR bez živé žádosti) ─────────────────────────────────────────────────

const prs = [{ number: 7, head: SHA }, { number: 8, head: OTHER }];
const byHead = (map, calls = []) => async (sha) => { calls.push(sha); const v = map[sha]; if (v instanceof Error) throw v; return v ?? []; };

test('filterNeedsRequest: PR s živou žádostí se vyřadí (časovač), PR bez žádosti zůstane', async () => {
  const out = await filterNeedsRequest(prs, { statusesOf: byHead({ [SHA]: [pendingFor()] }), now: NOW });
  assert.deepEqual(out.map((p) => p.number), [8]);
});

test('filterNeedsRequest: ruční běh vrací všechna PR a statusy nečte', async () => {
  const calls = [];
  const out = await filterNeedsRequest(prs, { manual: true, statusesOf: byHead({ [SHA]: [pendingFor()] }, calls), now: NOW });
  assert.deepEqual(out.map((p) => p.number), [7, 8]);
  assert.equal(calls.length, 0);
});

test('filterNeedsRequest: vypršelá (> 24 h od t) a vyřízená (terminální status po t) žádost → PR zůstává', async () => {
  const expired = await filterNeedsRequest(prs.slice(0, 1), { statusesOf: byHead({ [SHA]: [pendingFor()] }), now: T * 1000 + B_TTL_MS + 1000 });
  assert.deepEqual(expired.map((p) => p.number), [7]);
  const settled = await filterNeedsRequest(prs.slice(0, 1), { statusesOf: byHead({ [SHA]: [success(), pendingFor()] }), now: NOW });
  assert.deepEqual(settled.map((p) => p.number), [7]);
});

test('filterNeedsRequest: statusesOf vyhodí → PR zůstává (žádost navíc, nikdy PR bez žádosti)', async () => {
  const out = await filterNeedsRequest(prs, { statusesOf: byHead({ [SHA]: new Error('403'), [OTHER]: [pendingFor({ sha: OTHER })] }), now: NOW });
  assert.deepEqual(out.map((p) => p.number), [7]);
});

test('filterNeedsRequest: opakované volání nad PR s živou žádostí nikdy nevrátí položku (žádný nový nonce)', async () => {
  const statusesOf = byHead({ [SHA]: [pendingFor()], [OTHER]: [pendingFor({ n: 8, sha: OTHER })] });
  for (let i = 0; i < 8; i++) assert.deepEqual(await filterNeedsRequest(prs, { statusesOf, now: NOW + i * 3600 * 1000 }), [], `hodina ${i}`);
});
