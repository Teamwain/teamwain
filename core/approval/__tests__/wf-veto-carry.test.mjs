// Ported from <upstream> scripts/release/__tests__/wf-veto-carry.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// VETO-WF-PODPIS-PO-DOROVNANI (#1441): podpis Recenzenta B z hlavy S platí pro hlavu H jen přes ≤ 3 čistá dorovnání s masterem.
// Bez sítě, falešná data. Mutace (REPORT #1441): bez porovnání řádků v sameChange → padá (b); bez kontroly prvního rodiče → padá (c); bez kontextových řádků v changedLines → padá (m).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carryFrom, changedLines, mergeHops, sameChange, MAX_CARRY_HOPS } from '#core/approval/wf-veto-carry.mjs';

const sha = (c) => c.repeat(40);
const S = sha('a');
const H = sha('b');
const M1 = sha('c');
const M2 = sha('d');
const X = sha('e');
const CI = ['.github', 'workflows', 'ci.yml'].join('/');
const patch = (at, add = '+        run: npm test -- --reporter=dot') =>
  [`@@ -${at},4 +${at},4 @@ jobs:`, '       - name: Test', '-        run: npm test', add, '       - name: Build'].join('\n');
const f = (p = patch(20), filename = CI, status = 'modified') => ({ filename, status, patch: p });
const masterAncestors = new Set([M1, M2, sha('f')]);
const hop = (s, p1, p2 = M1) => ({ sha: s, parents: [p1, p2] });
const carry = (o = {}) => carryFrom({ head: H, signedSha: S, chain: [hop(H, S)], masterAncestors, filesNow: [f()], filesSigned: [f()], ...o });
const no = (r, re) => { assert.equal(r.ok, false, JSON.stringify(r)); if (re) assert.match(r.reason, re); };

test('(a) čisté dorovnání, shodné přidané a odebrané řádky → ok, signedSha = S', () => {
  const r = carry();
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.signedSha, S);
});

test('(b) merge s vyřešeným konfliktem (jiný přidaný řádek) → ne', () => {
  no(carry({ filesNow: [f(patch(20, '+        run: npm test -- --bail'))] }), /řádky/);
});

test('(m) stejné +/- řádky v jiném kontextu (jiný krok, jiná pozice) → ne', () => {
  const moved = ['@@ -40,4 +40,4 @@ jobs:', '       - name: Deploy', '-        run: npm test', '+        run: npm test -- --reporter=dot', '       - name: Build'].join('\n');
  no(carry({ filesNow: [f(moved)] }), /řádky/);
});

test('(c) první rodič merge ≠ S → ne', () => {
  no(carry({ chain: [hop(H, X)] }), /první rodič/);
  no(carry({ chain: [{ sha: H, parents: [M1, S] }] }), /první rodič/);
});

test('(d) druhý rodič není předek masteru → ne', () => {
  no(carry({ chain: [hop(H, S, X)] }), /předek výchozí větve/);
  no(carry({ masterAncestors: new Set() }), /výchozí větve/);
  no(carry({ masterAncestors: [M1] }), /výchozí větve/);
});

test('(e) 4 dorovnání → ne; 3 → ok', () => {
  const h = [H, sha('1'), sha('2'), sha('3')];
  const chain4 = h.map((s, i) => hop(s, h[i + 1] ?? S));
  no(carry({ chain: chain4 }), /víc než 3/);
  const chain3 = h.slice(0, 3).map((s, i) => hop(s, i < 2 ? h[i + 1] : S, M2));
  assert.equal(carry({ chain: chain3 }).ok, true);
  assert.equal(MAX_CARRY_HOPS, 3);
});

test('(f) jiný seznam souborů (navíc, chybí, jiné jméno, stav, previous_filename) → ne', () => {
  const other = ['.github', 'workflows', 'other.yml'].join('/');
  no(carry({ filesNow: [f(), f(patch(5), other)] }), /počet/);
  no(carry({ filesNow: [f(patch(20), other)] }), /chybí/);
  no(carry({ filesNow: [f(patch(20), CI, 'renamed')] }), /stav/);
  no(carry({ filesNow: [{ ...f(), previous_filename: other }] }), /stav/);
  no(carry({ filesNow: [] }));
});

test('(g) jeden rodič (nový commit session), oktopus merge, prázdný řetěz → ne', () => {
  no(carry({ chain: [{ sha: H, parents: [S] }] }), /2 rodiči/);
  no(carry({ chain: [{ sha: H, parents: [S, M1, M2] }] }), /2 rodiči/);
  no(carry({ chain: [] }), /dorovnáním/);
  no(carry({ chain: [hop(X, S)] }), /nezačíná/);
});

test('(h) jen posun čísel řádků v @@ → ok', () => {
  assert.equal(carry({ filesNow: [f(patch(31))] }).ok, true);
  assert.deepEqual(changedLines(patch(31)), changedLines(patch(20)));
});

test('chybějící data = ne (fail closed): patch, SHA, vstup', () => {
  no(carry({ filesNow: [{ filename: CI, status: 'modified' }] }), /řádky/);
  no(carry({ signedSha: 'x' }));
  no(carry({ signedSha: H }));
  no(carryFrom());
  assert.equal(sameChange([f()], [f(), f()]).ok, false);
});

test('mergeHops: první rodiče od hlavy, jen merge se 2 rodiči, nejvýš 3, neznámý commit = konec', () => {
  const commits = [{ sha: S, parents: [{ sha: X }] }, { sha: sha('1'), parents: [{ sha: S }, { sha: M1 }] }, { sha: H, parents: [{ sha: sha('1') }, { sha: M2 }] }];
  assert.deepEqual(mergeHops(H, commits).map((h) => h.parents[0]), [sha('1'), S]);
  assert.deepEqual(mergeHops(S, commits), []);
  assert.deepEqual(mergeHops(X, commits), []);
  assert.deepEqual(mergeHops('x', commits), []);
  const long = [H, sha('1'), sha('2'), sha('3'), sha('4')];
  assert.equal(mergeHops(H, long.map((s, i) => ({ sha: s, parents: [{ sha: long[i + 1] ?? S }, { sha: M1 }] }))).length, 3);
});
