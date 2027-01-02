// Ported from <upstream> scripts/release/__tests__/recenzent-sign.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md); generic fixture data (core/fixtures/project), default branch `main`.
// VETO-B2-2 (#1007): podpis Recenzenta B (Ed25519) — node --test, bez sítě. Klíče vyrábí test za běhu, nic se necommituje.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import {
  RECENZENT_CONTEXT, REJECT_CONTEXT, PUBLIC_KEY_RE, checkSigned, parseSigned, publicKeyOf, rejectSeen, signVerdict, signedDescription, verifyVerdict,
} from '#core/approval/recenzent-sign.mjs';

const pemOf = () => generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
const PEM = pemOf();
const PUB = publicKeyOf(PEM);
const OTHER = publicKeyOf(pemOf());
const SHA = 'a'.repeat(40);
const NOW = 1_800_000_000;
const F = { tag: 'veto', repo: 'acme/demo', n: 42, sha: SHA, t: NOW - 3600, nb: NOW - 3600 + 50 * 60 + 120 };
const OPTS = { repo: F.repo, n: F.n, sha: SHA, publicKey: PUB, now: NOW, maxAgeDays: 7, vetoMin: 50 };

const status = (f = F, { state = 'success', pem = PEM, context = RECENZENT_CONTEXT } = {}) => ({ context, state, description: signedDescription({ ...f, sig: signVerdict(pem, f) }), creator: { login: 'acme-owner' } });
const ok = (list, o = {}) => assert.equal(checkSigned(list, { ...OPTS, ...o }).ok, true, checkSigned(list, { ...OPTS, ...o }).reason);
const no = (list, o = {}) => assert.equal(checkSigned(list, { ...OPTS, ...o }).ok, false);

test('klíč: SPKI base64 60 znaků podle PUBLIC_KEY_RE', () => {
  assert.equal(PUB.length, 60);
  assert.match(PUB, PUBLIC_KEY_RE);
});

test('podpis / ověření; jiný klíč, repo, PR, SHA, t, nb, tag → ne', () => {
  const sig = signVerdict(PEM, F);
  assert.equal(sig.length, 86);
  assert.equal(verifyVerdict(PUB, F, sig), true);
  assert.equal(verifyVerdict(OTHER, F, sig), false);
  for (const over of [{ repo: 'x/y' }, { n: 43 }, { sha: 'b'.repeat(40) }, { t: F.t + 1 }, { nb: F.nb + 1 }, { tag: 'stin' }]) {
    assert.equal(verifyVerdict(PUB, { ...F, ...over }, sig), false, JSON.stringify(over));
  }
  const flip = (c) => (c === 'A' ? 'B' : 'A'); // POZOR: poslední znak nese jen 2 bity — měň znak uprostřed (jinak test občas padá)
  assert.equal(verifyVerdict(PUB, F, `${sig.slice(0, 40)}${flip(sig[40])}${sig.slice(41)}`), false);
  assert.equal(verifyVerdict(PUB, F, 'x'), false);
  assert.equal(verifyVerdict('', F, sig), false);
  assert.equal(verifyVerdict(`${PUB.slice(0, 43)}=`, F, sig), false); // 44 znaků
  assert.equal(verifyVerdict(PUB, { ...F, n: 'x' }, sig), false);
});

test('checkSigned: platný podpis veta → ano; tvůrce statusu se nekontroluje', () => {
  ok([status()]);
  ok([{ ...status(), creator: { login: 'někdo-jiný' } }]);
  const r = checkSigned([status()], OPTS);
  assert.equal(r.t, F.t);
  assert.equal(r.nb, F.nb);
  assert.equal(r.due, true);
  assert.equal(checkSigned([status()], { ...OPTS, now: F.t + 60 }).due, false);
  ok([status()], { now: new Date(NOW * 1000) });
});

test('checkSigned: cizí klíč / repo / PR / SHA / tag stin → ne', () => {
  no([status(F, { pem: pemOf() })]);
  no([status()], { repo: 'x/y' });
  no([status()], { n: 43 });
  no([status()], { sha: 'b'.repeat(40) });
  no([status({ ...F, tag: 'stin' })]);
  no([{ ...status(), description: status().description.replace(' OK ', ' stín ') }]);
});

test('checkSigned: failure / error v kontextu před i po success → ne', () => {
  const bad = { context: RECENZENT_CONTEXT, state: 'failure', description: 'Recenzent B ✗ hlava' };
  no([bad, status()]);
  no([status(), bad]);
  no([status(), { ...bad, state: 'error' }]);
  ok([status(), { context: 'jiný', state: 'failure' }]);
  ok([{ context: RECENZENT_CONTEXT, state: 'pending', description: 'x' }, status()]);
});

test('checkSigned: lhůta nb − t a stáří', () => {
  no([status({ ...F, nb: F.t + 50 * 60 - 1 })]);
  ok([status({ ...F, nb: F.t + 50 * 60 })]);
  no([status({ ...F, nb: F.t + 86_401 })]);
  no([status({ ...F, t: NOW - 8 * 86_400, nb: NOW - 8 * 86_400 + 3600 })]);
  no([status({ ...F, t: NOW + 301, nb: NOW + 301 + 3600 })]);
  ok([status({ ...F, t: NOW + 300, nb: NOW + 300 + 3600 })]);
});

test('checkSigned: prázdný / 44znakový / chybějící klíč, neplatné vstupy → ne', () => {
  no([status()], { publicKey: '' });
  no([status()], { publicKey: `${PUB.slice(0, 43)}=` });
  no([status()], { publicKey: undefined });
  no(null);
  no([status()], { now: 'teď' });
  no([status()], { vetoMin: 0 });
  no([status()], { maxAgeDays: undefined });
  no([{ ...status(), state: 'success', description: 'Recenzent B OK' }]);
});

test('signedDescription ≤ 140 znaků; parseSigned striktně', () => {
  const sig = signVerdict(PEM, F);
  for (const tag of ['veto', 'stin']) {
    const d = signedDescription({ tag, t: 9_999_999_999, nb: 9_999_999_999, sig });
    assert.ok(d.length <= 140, `${d.length}`);
    assert.deepEqual(parseSigned(d), { tag, t: 9_999_999_999, nb: 9_999_999_999, sig });
  }
  const d = signedDescription({ ...F, sig });
  for (const bad of [` ${d}`, `${d} `, d.replace('t=', 't=0'), d.replace(' s=', ' s= '), `${d}x`, d.replace('Recenzent B OK', 'Recenzent B ok')]) assert.equal(parseSigned(bad), null, bad);
  assert.equal(parseSigned(undefined), null);
  assert.throws(() => signedDescription({ tag: 'jiný', t: 1, nb: 1, sig }));
});

test('rejectSeen: jakýkoli status v b-reject (i success, i na „2. stránce“) → ano', () => {
  assert.equal(rejectSeen([]), false);
  assert.equal(rejectSeen([status()]), false);
  assert.equal(rejectSeen([{ context: REJECT_CONTEXT, state: 'success' }]), true);
  const page2 = [...Array.from({ length: 150 }, () => ({ context: 'ci', state: 'success' })), { context: REJECT_CONTEXT, state: 'pending' }];
  assert.equal(rejectSeen(page2), true);
  assert.equal(rejectSeen(undefined), true);
});
