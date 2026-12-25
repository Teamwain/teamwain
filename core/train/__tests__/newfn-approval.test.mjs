// New-function approval (T2g4b3): HMAC marks, request, dedup (coveredBy), tap, run-list verification, failure settle. Ported from the upstream newfn-approval and
// newfn-limit-parity tests; the in-memory fake GitHub replaces the scripted PM fetch. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NF_CONTEXT, NF_CREATOR, NF_TTL_MS, NF_MAX_FUNCTIONS, listHash, nfMark, checkPending, livePendingFor, coveredBy, requestApproval, parseTapInputs, applyTap,
  verifyRunList, settleFailed, tapMessage, pendingDescription, latestOf, settledSince, newNonce,
} from '../newfn-approval.mjs';

const KEY = 'k'.repeat(40);
const SHA = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const NOW = Date.parse('2026-12-01T12:00:00Z');
const NAMES = ['fnA', 'fnB'];
const H = listHash(NAMES);
const T = Math.floor(NOW / 1000);
const NONCES = { approve: 'n'.repeat(22), reject: 'r'.repeat(22) };
const st = (state, description, over = {}) => ({ context: NF_CONTEXT, state, description, creator: { login: NF_CREATOR }, created_at: new Date(NOW).toISOString(), ...over });

/** The pending status as the captain writes it (the HMACs are of the real nonces). */
function pending(over = {}) {
  const mk = (action) => nfMark(KEY, { action, run: '77', t: T, sha: SHA, h: H, nonce: NONCES[action] });
  return st('pending', pendingDescription({ run: '77', t: T, h: H, mark: mk('approve'), rejectMark: mk('reject') }), over);
}

/** In-memory GitHub: statuses per sha, commits, workflow runs; records writes. */
function fakeGh({ statuses = {}, commits = [{ sha: SHA }], tap = [] } = {}) {
  const writes = [];
  return {
    repo: 'acme/demo', writes,
    call: async (method, path, body) => {
      if (method === 'POST') { writes.push({ path, body }); return {}; }
      if (path.includes('/workflows/')) return { workflow_runs: tap };
      if (path.startsWith('/commits?')) return commits;
      const m = /\/commits\/([0-9a-f]{40})\/statuses/.exec(path);
      return statuses[m?.[1]] ?? [];
    },
    paginate: async (path) => statuses[/\/commits\/([0-9a-f]{40})\//.exec(path)[1]] ?? [],
  };
}

test('listHash: order and duplicates do not matter, another list = another hash', () => {
  assert.equal(listHash(['b', 'a', 'a']), listHash(['a', 'b']));
  assert.notEqual(listHash(['a']), listHash(['a', 'b']));
  assert.match(listHash(['a']), /^[0-9a-f]{16}$/);
});

test('nfMark: bound to every field; an unknown action throws', () => {
  const base = { action: 'approve', run: '1', t: 1, sha: SHA, h: H, nonce: 'x' };
  const m = nfMark(KEY, base);
  for (const k of ['run', 't', 'sha', 'h', 'nonce']) assert.notEqual(nfMark(KEY, { ...base, [k]: k === 't' ? 2 : k === 'sha' ? OLD : 'z' }), m, k);
  assert.notEqual(nfMark(KEY, { ...base, action: 'reject' }), m);
  assert.throws(() => nfMark(KEY, { ...base, action: 'merge' }), /unknown|neznámá/);
});

test('checkPending: valid approve and reject; the wrong nonce, sha, key, creator, TTL and settled states are refused', () => {
  const s = [pending()];
  const ok = (over = {}) => checkPending(s, { key: KEY, sha: SHA, nonce: NONCES.approve, action: 'approve', ...over }, { now: NOW });
  assert.equal(ok().ok, true);
  assert.equal(ok().h, H);
  assert.equal(ok({ nonce: NONCES.reject, action: 'reject' }).ok, true);
  assert.equal(ok({ nonce: NONCES.reject }).ok, false, 'a reject token cannot approve');
  assert.equal(ok({ sha: OLD }).ok, false);
  assert.equal(ok({ key: 'x'.repeat(40) }).ok, false);
  assert.equal(ok({ action: 'merge' }).ok, false);
  assert.equal(checkPending([pending({ creator: { login: 'someone' } })], { key: KEY, sha: SHA, nonce: NONCES.approve, action: 'approve' }, { now: NOW }).ok, false);
  assert.equal(checkPending(s, { key: KEY, sha: SHA, nonce: NONCES.approve, action: 'approve' }, { now: NOW + NF_TTL_MS + 1000 }).ok, false);
  assert.equal(checkPending(s, { key: KEY, sha: SHA, nonce: NONCES.approve, action: 'approve' }, { now: NOW - 10 * 60 * 1000 }).ok, false, 'from the future');
  assert.equal(checkPending([st('success', 'x'), pending()], { key: KEY, sha: SHA, nonce: NONCES.approve, action: 'approve' }, { now: NOW }).ok, false, 'newest status is terminal');
  assert.equal(checkPending([], { key: KEY, sha: SHA, nonce: NONCES.approve, action: 'approve' }, { now: NOW }).ok, false);
});

test('settledSince: a terminal status from the issue time on settles; one without a readable time settles too (fail closed)', () => {
  assert.equal(settledSince([st('success', 'x')], NOW - 1000), true);
  assert.equal(settledSince([st('success', 'x', { created_at: new Date(NOW - 5000).toISOString() })], NOW), false);
  assert.equal(settledSince([st('failure', 'x', { created_at: 'garbage' })], NOW), true);
  assert.equal(latestOf([{ context: 'other' }, pending()]).state, 'pending');
});

test('livePendingFor: only the same list, fresh, unsettled', () => {
  assert.equal(livePendingFor([pending()], H, NOW), true);
  assert.equal(livePendingFor([pending()], listHash(['zz']), NOW), false);
  assert.equal(livePendingFor([pending()], H, NOW + NF_TTL_MS + 1000), false);
});

test('coveredBy: a settled request covers a list that is a subset; a new name, an error and an unreadable list are handled', async () => {
  const approved = [st('success', `Schváleno klepnutím (2 funkcí) h=${H}`)];
  assert.equal((await coveredBy(approved, SHA, ['fnA'], { h: 'x', now: NOW, namesAt: async () => NAMES })).status, 'approved');
  assert.equal(await coveredBy(approved, SHA, ['fnA', 'fnNew'], { h: 'x', now: NOW, namesAt: async () => NAMES }), null);
  assert.equal((await coveredBy([st('failure', 'x')], SHA, NAMES, { h: 'x', now: NOW, namesAt: async () => NAMES })).status, 'rejected');
  assert.equal((await coveredBy([st('error', 'x')], SHA, NAMES, { h: 'x', now: NOW, namesAt: async () => NAMES })).status, 'retry');
  assert.equal((await coveredBy(approved, SHA, NAMES, { h: 'x', now: NOW, namesAt: async () => { throw new Error('git'); } })).status, 'pending');
  assert.equal((await coveredBy([pending()], SHA, NAMES, { h: H, now: NOW, namesAt: async () => NAMES })).status, 'pending');
  assert.equal(await coveredBy([st('success', 'x', { creator: { login: 'human' } })], SHA, NAMES, { h: 'x', now: NOW, namesAt: async () => NAMES }), null);
});

const base = (gh, over = {}) => ({ names: NAMES, sha: SHA, key: KEY, runId: '77', now: NOW, branch: 'main', tapWorkflow: 'tap.yml', namesAt: async () => NAMES, deliver: async () => ({ sent: true }), rand: () => Buffer.alloc(16, 1), ...over });

test('requestApproval: guards - no names, no key, bad sha / run, missing parameters', async () => {
  const gh = fakeGh();
  assert.equal((await requestApproval(gh, base(gh, { names: [] }))).status, 'empty');
  assert.equal((await requestApproval(gh, base(gh, { key: '' }))).status, 'nokey');
  assert.equal((await requestApproval(gh, base(gh, { sha: 'x' }))).status, 'empty');
  assert.equal((await requestApproval(gh, base(gh, { runId: 'abc' }))).status, 'empty');
  assert.equal((await requestApproval(gh, base(gh, { branch: '' }))).status, 'empty');
  assert.equal((await requestApproval(gh, base(gh, { deliver: null }))).status, 'empty');
  assert.equal(gh.writes.length, 0);
});

test('requestApproval: an active tap workflow blocks, a live request for the same list blocks', async () => {
  const busy = fakeGh({ tap: [{ id: 1 }] });
  assert.equal((await requestApproval(busy, base(busy))).status, 'pending');
  const live = fakeGh({ statuses: { [SHA]: [pending()] } });
  assert.equal((await requestApproval(live, base(live))).status, 'pending');
  assert.equal(live.writes.length, 0);
});

test('requestApproval: the same random nonce twice is refused; a sent request writes pending then delivers names, sha and two distinct tokens (never the key)', async () => {
  const gh = fakeGh();
  assert.equal((await requestApproval(gh, base(gh))).status, 'empty', 'constant rand = equal nonces');
  const sent = [];
  let n = 0;
  const rand = () => Buffer.alloc(16, ++n);
  const r = await requestApproval(gh, base(gh, { rand, deliver: async (m) => { sent.push(m); return { sent: true }; }, runUrl: 'https://x/run/77' }));
  assert.deepEqual(r, { status: 'sent', h: H });
  assert.equal(gh.writes[0].body.state, 'pending');
  assert.ok(gh.writes[0].body.description.length <= 140);
  assert.equal(sent[0].kind, 'newfn');
  assert.deepEqual(sent[0].names, NAMES);
  assert.notEqual(sent[0].tokens.approve, sent[0].tokens.reject);
  assert.ok(!JSON.stringify(sent[0]).includes(KEY));
  // the tokens the channel got validate against the written status
  const written = st('pending', gh.writes[0].body.description);
  assert.equal(checkPending([written], { key: KEY, sha: SHA, nonce: sent[0].tokens.approve, action: 'approve' }, { now: NOW }).ok, true);
});

test('requestApproval: a delivery failure writes an error status, nothing is claimed as sent', async () => {
  const gh = fakeGh();
  let n = 0;
  const r = await requestApproval(gh, base(gh, { rand: () => Buffer.alloc(16, ++n), deliver: async () => { throw new Error('channel down'); } }));
  assert.equal(r.status, 'unsent');
  assert.equal(gh.writes.at(-1).body.state, 'error');
});

test('parseTapInputs: strict shapes', () => {
  assert.ok(parseTapInputs({ action: 'approve', sha: SHA, run: '77', nonce: NONCES.approve }));
  for (const bad of [{ action: 'x' }, { action: 'approve', sha: 'z', run: '77', nonce: NONCES.approve }, { action: 'approve', sha: SHA, run: '0', nonce: NONCES.approve }, { action: 'approve', sha: SHA, run: '77', nonce: '!' }]) assert.equal(parseTapInputs({ sha: SHA, run: '77', nonce: NONCES.approve, ...bad }), null);
});

const tap = (gh, over = {}) => applyTap(gh, { action: 'approve', sha: SHA, run: '77', nonce: NONCES.approve, key: KEY, namesAt: async () => NAMES, onMaster: async () => true, now: NOW, ...over });

test('applyTap: approve writes success with the list hash, reject writes failure; the same tap cannot run twice', async () => {
  const gh = fakeGh({ statuses: { [SHA]: [pending()] } });
  const r = await tap(gh);
  assert.equal(r.ok, true);
  assert.deepEqual(r.names, NAMES);
  assert.equal(gh.writes[0].body.state, 'success');
  assert.match(gh.writes[0].body.description, new RegExp(`h=${H}$`));
  const rej = fakeGh({ statuses: { [SHA]: [pending()] } });
  assert.equal((await tap(rej, { action: 'reject', nonce: NONCES.reject })).ok, true);
  assert.equal(rej.writes[0].body.state, 'failure');
  assert.equal((await tap(fakeGh({ statuses: { [SHA]: [pending()] } }), { usedBefore: async () => true })).ok, false);
  const settled = fakeGh({ statuses: { [SHA]: [st('success', 'x'), pending()] } });
  assert.equal((await tap(settled)).ok, false);
});

test('applyTap: refusals - not on the default branch, another run, a changed list, too long a list, unreadable statuses', async () => {
  const mk = () => fakeGh({ statuses: { [SHA]: [pending()] } });
  assert.match((await tap(mk(), { onMaster: async () => false })).reason, /default branch|výchozí/);
  assert.match((await tap(mk(), { run: '78' })).reason, /run|běh/i);
  assert.equal((await tap(mk(), { namesAt: async () => ['fnA', 'other'] })).ok, false);
  assert.equal((await tap(mk(), { namesAt: async () => Array.from({ length: NF_MAX_FUNCTIONS + 1 }, (_, i) => `f${i}`) })).ok, false);
  const broken = { ...mk(), paginate: async () => { throw new Error('boom'); } };
  assert.equal((await tap(broken)).ok, false);
  assert.equal((await tap(mk(), { nonce: 'q'.repeat(22) })).ok, false);
});

test('tapMessage: approve, reject and refused', () => {
  assert.match(tapMessage({ ok: true, action: 'approve', names: NAMES }), /2 /);
  assert.match(tapMessage({ ok: true, action: 'reject', names: NAMES }), /fnA, fnB/);
  assert.match(tapMessage({ ok: false, reason: 'x' }), /x/);
});

const approvedStatus = [st('success', `Schváleno klepnutím (2 funkcí) h=${H}`)];
const vrl = (over = {}) => verifyRunList({ names: NAMES, h: H, sha: SHA, namesAt: async () => NAMES, onMaster: async () => true, statusesAt: async () => approvedStatus, ...over });

test('verifyRunList: only the exactly approved list passes', async () => {
  assert.equal((await vrl()).ok, true);
  assert.equal((await vrl({ names: ['fnA', 'fnC'] })).ok, false, 'another list');
  assert.equal((await vrl({ names: [] })).ok, false);
  assert.equal((await vrl({ names: ['fnA', 'fnA'] })).ok, false);
  assert.equal((await vrl({ names: Array.from({ length: NF_MAX_FUNCTIONS + 1 }, (_, i) => `f${i}`) })).ok, false);
  assert.equal((await vrl({ h: 'zz' })).ok, false);
  assert.equal((await vrl({ sha: 'zz' })).ok, false);
  assert.equal((await vrl({ onMaster: async () => false })).ok, false);
  assert.equal((await vrl({ namesAt: async () => ['fnA'] })).ok, false);
  assert.equal((await vrl({ namesAt: async () => { throw new Error('git'); } })).ok, false);
  assert.equal((await vrl({ statusesAt: async () => [pending()] })).ok, false, 'not approved');
  assert.equal((await vrl({ statusesAt: async () => [st('error', `x h=${H}`)] })).ok, false, 'settled as failed');
  assert.equal((await vrl({ statusesAt: async () => [st('success', `x h=${'0'.repeat(16)}`)] })).ok, false, 'another hash');
  assert.equal((await vrl({ statusesAt: async () => { throw new Error('net'); } })).ok, false);
  assert.equal((await vrl({ statusesAt: async () => [st('success', `x h=${H}`, { creator: { login: 'human' } })] })).ok, false, 'not by the captain');
});

test('verifyRunList: the limit message is derived from the constant (no hard-coded number)', async () => {
  const r = await vrl({ names: [] });
  assert.ok(r.reason.includes(`1–${NF_MAX_FUNCTIONS}`));
});

test('settleFailed: writes error only over our success', async () => {
  const gh = fakeGh({ statuses: { [SHA]: approvedStatus } });
  assert.equal((await settleFailed(gh, { sha: SHA })).written, true);
  assert.equal(gh.writes[0].body.state, 'error');
  const other = fakeGh({ statuses: { [SHA]: [st('failure', 'x')] } });
  assert.equal((await settleFailed(other, { sha: SHA })).written, false);
  assert.equal((await settleFailed(fakeGh(), { sha: 'zz' })).written, false);
});

test('newNonce: 22 url-safe characters', () => {
  assert.match(newNonce(() => Buffer.alloc(16, 1)), /^[A-Za-z0-9_-]{22}$/);
});

// Upstream tests (release/__tests__/newfn-approval.test.mjs, newfn-limit-parity.test.mjs) covered by the tests above; the rest is in docs/testy-parita-vynechano.json.
// parity: žádost: stejný seznam s živou žádostí → nic neposílá; jiný seznam / vypršelá → nová žádost; bez klíče → nokey
// parity: parseTapInputs: striktní tvary vstupů dispatche
// parity: podvržený pending bez klíče (workflow v PR umí zapsat status) → odmítnuto; znovu zapsaný starý pending nad terminálním statusem → odmítnuto
// parity: simulace (c): podvržený nonce, nonce zamítnutí s akcí Nasadit, jiný seznam, jiné SHA, cizí běh, mimo master → odmítnuto, nic se nezapíše
// parity: recenze #986 bod 1: po Zamítnout stejný seznam už žádost nedostane (do změny seznamu); jméno navíc = nová žádost
// parity: dedup: neodeslaná žádost (error) nebrání; seznam vyřízené žádosti nejde spočítat → fail closed (žádná zpráva)
// parity: #1084 bod 7: běh se seznamem projde jen s přesně schváleným seznamem (otisk + git na SHA žádosti)
// parity: #1084 bod 6: neúspěch nasazení → error na žádosti (jen přes náš success) → kapitán pošle NOVOU žádost i přes starší schválení
// parity: #1087 bod 2: druhá pojistka — na SHA žádosti musí být status klepnutí success s TÍMTO otiskem od github-actions[bot]
// parity: simulace (a): 3 nové funkce → 1 zpráva → klepnutí Nasadit → success s otiskem a seznam pro JEDEN běh (#1084)
// parity: NF_MAX_FUNCTIONS, NF_FUNCTIONS_LINE a NAME_RE shodné v .ts i .mjs
// parity: hláška o limitu v .mjs odvozená z konstanty (žádné natvrdo zapsané číslo)
// parity: vektory (shodné s newFnApproval.test.ts): otisk seznamu, HMAC obou akcí, tlačítko ≤ 64 bajtů
// parity: recenze #986 bod 1: po Nasadit (běží tap) ani po sloučení první funkce (jiné h, podmnožina) nová žádost nepřijde
