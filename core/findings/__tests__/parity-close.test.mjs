// Parity port of upstream findings/__tests__/close.test.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (synthetic ledgers: prefix DEM, repo demo; see helpers.mjs).
// findings:close (DEM-123) — node --test na syntetickém repu.
// Každé odmítnutí má dvojici s platným průchodem, ať test neprojde i s vypnutým pravidlem.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeResult, closeFinding, isVerified, resolveResult, resolveFinding } from '../close.mjs';
import { lintRepo } from '../lint.mjs';
import { splitFinding } from '../lib/yaml.mjs';
import { makeRepo, finding, VERIFY_OK, MANUAL_OK } from './helpers.mjs';
import { FINDINGS_DIR } from './helpers.mjs';

const NOT_YET = ['INBOX', 'OPEN', 'UNVERIFIED'];

const HERE = dirname(fileURLToPath(import.meta.url));
const CLOSE = resolve(HERE, '..', 'bin', 'close.mjs');
const F = (id) => `${FINDINGS_DIR}/${id}.md`;
const DEPLOY = { cil: 'hosting', datum: '2026-10-06', kdo: 'vlastník' };
const fixed = (over = {}) => finding('DEM-001', { status: 'FIXED', verify: VERIFY_OK, deployed: 'null', ...over }, 'Text s $1 a $& zůstane.\n');

test('close: FIXED s ověřením → CLOSED + deployed, text beze změny', () => {
  const out = closeResult(fixed(), DEPLOY);
  assert.match(out, /^status: CLOSED$/m);
  assert.match(out, /^deployed:\n {2}cil: "hosting"\n {2}datum: 2026-10-06\n {2}kdo: "vlastník"$/m);
  assert.ok(out.endsWith('Text s $1 a $& zůstane.\n'));
});

test('close: výsledek projde lintem (CLOSED vyžaduje deployed a ověření)', () => {
  const repo = makeRepo();
  repo.write(F('DEM-001'), fixed());
  repo.write(`${FINDINGS_DIR}/baseline.json`, JSON.stringify({ open: 10, unverified: 10 }));
  closeFinding(repo.root, 'DEM-001', DEPLOY);
  const res = lintRepo(repo.root, {});
  assert.deepEqual(res.errors, []);
  assert.match(readFileSync(join(repo.root, F('DEM-001')), 'utf8'), /^status: CLOSED$/m);
});

test('close: ruční ověření stačí jako ověření', () => {
  const src = fixed({ verify: MANUAL_OK });
  assert.equal(isVerified(splitFinding(src).header), true);
  assert.match(closeResult(src, DEPLOY), /^status: CLOSED$/m);
});

test('close: odmítne nález mimo FIXED', () => {
  for (const status of ['OPEN', 'INBOX', 'CLOSED']) {
    assert.throws(() => closeResult(fixed({ status }), DEPLOY), /zavřít jde jen FIXED/, status);
  }
});

test('close: odmítne FIXED bez ověření', () => {
  const nov = '\n  command: null\n  failed_at: null\n  passed_at: null\n  manual: null';
  assert.throws(() => closeResult(fixed({ verify: nov }), DEPLOY), /bez ověření/);
  const poloviční = '\n  command: null\n  failed_at: abc1234\n  passed_at: null\n  manual: null';
  assert.throws(() => closeResult(fixed({ verify: poloviční }), DEPLOY), /bez ověření/);
});

test('close: odmítne chybějící nebo špatný údaj o nasazení', () => {
  assert.throws(() => closeResult(fixed(), { ...DEPLOY, cil: '' }), /--target/);
  assert.throws(() => closeResult(fixed(), { ...DEPLOY, kdo: ' ' }), /--by/);
  assert.throws(() => closeResult(fixed(), { ...DEPLOY, datum: '6. 10. 2026' }), /RRRR-MM-DD/);
});

test('close: nepřepíše už vyplněné deployed', () => {
  const dep = '\n  cil: hosting\n  datum: 2026-09-23\n  kdo: vlastník';
  assert.throws(() => closeResult(fixed({ deployed: dep }), DEPLOY), /už vyplněné/);
});

test('close: CLI bere právě jedno ID (exit 2) a chybu hlásí exitem 1', () => {
  const { root, write } = makeRepo();
  write(F('DEM-001'), fixed({ status: 'OPEN' }));
  const run = (args) => {
    try { execFileSync(process.execPath, [CLOSE, ...args, `--root=${root}`], { stdio: 'pipe' }); return 0; } catch (e) { return e.status; }
  };
  for (const args of [['DEM-001', 'DEM-002'], ['DEM-*'], []]) assert.equal(run(args), 2, args.join(' '));
  assert.equal(run(['DEM-001', '--target', 'hosting', '--date', '2026-10-06', '--by', 'vlastník']), 1);
  write(F('DEM-001'), fixed());
  assert.equal(run(['DEM-001', '--target', 'hosting', '--date', '2026-10-06', '--by', 'vlastník']), 0);
  assert.match(readFileSync(join(root, F('DEM-001')), 'utf8'), /^status: CLOSED$/m);
});

// ── NOT-A-BUG / WONTFIX / DUPLICATE (FINDINGS-TOOL-1) ───────────────────────

const ID_RE = /^DEM-\d{3}$/;
const P = { reason: 'Tělo nálezu to říká přímo', evidence: 'DEM-069 tělo, CI běh 35311186612', datum: '2026-10-09', kdo: 'vlastník' };
// Nález může být UNVERIFIED jen s legacy_id (jinak by mu lint stav nepustil).
const open = (id, status = 'OPEN', over = {}) => finding(id, { status, ...(status === 'UNVERIFIED' ? { legacy_id: 'FINDING-2609-OLD-ONE' } : {}), reason: 'null', duplicate_of: 'null', ...over }, 'Text s $1 a $& zůstane.\n');
const ctx = (headers = {}) => ({ idRe: ID_RE, lookup: (id) => headers[id] ?? null });
const hdr = (src) => splitFinding(src).header;

for (const status of ['NOT-A-BUG', 'WONTFIX']) {
  test(`resolve ${status}: platný případ z INBOX / OPEN / UNVERIFIED, text beze změny`, () => {
    for (const from of NOT_YET) {
      const out = resolveResult(open('DEM-001', from), { ...P, status }, ctx());
      const h = hdr(out);
      assert.equal(h.status, status, from);
      assert.equal(h.reason, 'Tělo nálezu to říká přímo (důkaz: DEM-069 tělo, CI běh 35311186612) — vlastník, 2026-10-09');
      assert.equal(h.duplicate_of, null);
      assert.ok(out.endsWith('Text s $1 a $& zůstane.\n'));
    }
  });

  test(`resolve ${status}: odmítne chybějící důvod i důkaz`, () => {
    assert.throws(() => resolveResult(open('DEM-001'), { ...P, status, reason: '  ' }, ctx()), /--reason/);
    assert.throws(() => resolveResult(open('DEM-001'), { ...P, status, evidence: '' }, ctx()), /--evidence/);
    assert.throws(() => resolveResult(open('DEM-001'), { ...P, status, kdo: '' }, ctx()), /--by/);
    assert.throws(() => resolveResult(open('DEM-001'), { ...P, status, datum: '9. 10.' }, ctx()), /RRRR-MM-DD/);
  });

  test(`resolve ${status}: odmítne nepovolený výchozí stav`, () => {
    for (const from of ['FIXED', 'CLOSED', 'WONTFIX', 'NOT-A-BUG', 'DUPLICATE']) {
      const src = finding('DEM-001', { status: from, verify: VERIFY_OK, deployed: 'null', reason: 'null', duplicate_of: 'null' });
      assert.throws(() => resolveResult(src, { ...P, status }, ctx()), /jde jen z INBOX \/ OPEN \/ UNVERIFIED/, from);
    }
  });

  test(`resolve ${status}: nepřepíše už vyplněné reason a odmítne --duplicate-of`, () => {
    assert.throws(() => resolveResult(open('DEM-001', 'OPEN', { reason: '"něco"' }), { ...P, status }, ctx()), /reason/);
    assert.throws(() => resolveResult(open('DEM-001'), { ...P, status, duplicateOf: 'DEM-002' }, ctx()), /jen k --as DUPLICATE/);
  });
}

test('resolve: odmítne neznámý cílový stav a osobní údaj v důvodu', () => {
  for (const status of ['CLOSED', 'FIXED', 'OPEN', '']) assert.throws(() => resolveResult(open('DEM-001'), { ...P, status }, ctx()), /--as musí být/, status);
  assert.throws(() => resolveResult(open('DEM-001'), { ...P, status: 'WONTFIX', reason: 'psal jan@example.com' }, ctx()), /osobní údaj/);
  assert.throws(() => resolveResult(open('DEM-001'), { ...P, status: 'WONTFIX', reason: 'a\nb' }, ctx()), /jednom řádku/);
});

test('resolve DUPLICATE: platný případ zapíše duplicate_of; důkaz je volitelný', () => {
  const out = resolveResult(open('DEM-050'), { ...P, status: 'DUPLICATE', evidence: '', duplicateOf: 'DEM-102' }, ctx({ 'DEM-102': hdr(open('DEM-102', 'INBOX')) }));
  const h = hdr(out);
  assert.equal(h.status, 'DUPLICATE');
  assert.equal(h.duplicate_of, 'DEM-102');
  assert.equal(h.reason, 'Tělo nálezu to říká přímo — vlastník, 2026-10-09');
});

test('resolve DUPLICATE: chybějící důvod, chybějící nebo neexistující originál', () => {
  const c = ctx({ 'DEM-102': hdr(open('DEM-102')) });
  const ok = { ...P, status: 'DUPLICATE', duplicateOf: 'DEM-102' };
  assert.doesNotThrow(() => resolveResult(open('DEM-050'), ok, c));
  assert.throws(() => resolveResult(open('DEM-050'), { ...ok, reason: '' }, c), /--reason/);
  assert.throws(() => resolveResult(open('DEM-050'), { ...ok, duplicateOf: '' }, c), /--duplicate-of/);
  assert.throws(() => resolveResult(open('DEM-050'), { ...ok, duplicateOf: 'DEM-999' }, c), /neexistuje/);
  assert.throws(() => resolveResult(open('DEM-050'), { ...ok, duplicateOf: 'FND-12' }, c), /není ID nálezu/);
  assert.throws(() => resolveResult(open('DEM-050'), { ...ok, duplicateOf: 'DEM-050' }, c), /sám sebe/);
});

test('resolve DUPLICATE: smyčka duplicit se odmítne, řetězec na DUPLICATE také', () => {
  const dupOf = (id, of) => hdr(open(id, 'OPEN', { status: 'DUPLICATE', duplicate_of: of, reason: '"x"' }));
  const ok = { ...P, status: 'DUPLICATE' };
  // DEM-102 je už duplicitou DEM-050 → uzavřít DEM-050 jako duplicitu DEM-102 by byl kruh
  assert.throws(() => resolveResult(open('DEM-050'), { ...ok, duplicateOf: 'DEM-102' }, ctx({ 'DEM-102': dupOf('DEM-102', 'DEM-050') })), /smyčka/);
  // delší kruh DEM-102 → DEM-103 → DEM-050
  assert.throws(() => resolveResult(open('DEM-050'), { ...ok, duplicateOf: 'DEM-102' },
    ctx({ 'DEM-102': dupOf('DEM-102', 'DEM-103'), 'DEM-103': dupOf('DEM-103', 'DEM-050') })), /smyčka/);
  // bez kruhu, ale originál je sám DUPLICATE → ukaž na konečný originál
  assert.throws(() => resolveResult(open('DEM-050'), { ...ok, duplicateOf: 'DEM-102' },
    ctx({ 'DEM-102': dupOf('DEM-102', 'DEM-103'), 'DEM-103': hdr(open('DEM-103')) })), /konečný originál/);
});

test('resolve: výsledek na disku projde lintem; DUPLICATE na neexistující originál nevznikne', () => {
  const repo = makeRepo();
  repo.write(F('DEM-001'), open('DEM-001', 'UNVERIFIED'));
  repo.write(F('DEM-002'), open('DEM-002', 'OPEN'));
  repo.write(F('DEM-003'), open('DEM-003', 'OPEN'));
  repo.write(`${FINDINGS_DIR}/baseline.json`, JSON.stringify({ open: 10, unverified: 10 }));
  resolveFinding(repo.root, 'DEM-001', { ...P, status: 'NOT-A-BUG' });
  resolveFinding(repo.root, 'DEM-002', { ...P, status: 'DUPLICATE', duplicateOf: 'DEM-003' });
  assert.throws(() => resolveFinding(repo.root, 'DEM-003', { ...P, status: 'DUPLICATE', duplicateOf: 'DEM-002' }), /smyčka/);
  assert.throws(() => resolveFinding(repo.root, 'DEM-003', { ...P, status: 'DUPLICATE', duplicateOf: 'DEM-404' }), /neexistuje/);
  assert.match(readFileSync(join(repo.root, F('DEM-003')), 'utf8'), /^status: OPEN$/m); // odmítnutí nic nezapsalo
  assert.deepEqual(lintRepo(repo.root, {}).errors, []);
});

test('resolve: --dry-run nic nezapíše', () => {
  const repo = makeRepo();
  repo.write(F('DEM-001'), open('DEM-001'));
  const r = resolveFinding(repo.root, 'DEM-001', { ...P, status: 'WONTFIX' }, { dryRun: true });
  assert.match(r.after, /^status: WONTFIX$/m);
  assert.match(readFileSync(join(repo.root, F('DEM-001')), 'utf8'), /^status: OPEN$/m);
});

test('lint: smyčka duplicit v evidenci je chyba; řetěz bez smyčky ne', () => {
  const dup = (id, of) => finding(id, { status: 'DUPLICATE', reason: '"x"', duplicate_of: of });
  const repo = makeRepo();
  repo.write(F('DEM-001'), dup('DEM-001', 'DEM-002'));
  repo.write(F('DEM-002'), dup('DEM-002', 'DEM-003'));
  repo.write(F('DEM-003'), finding('DEM-003'));
  repo.write(`${FINDINGS_DIR}/baseline.json`, JSON.stringify({ open: 10, unverified: 10 }));
  assert.deepEqual(lintRepo(repo.root, {}).errors, []);
  repo.write(F('DEM-003'), dup('DEM-003', 'DEM-001'));
  const errs = lintRepo(repo.root, {}).errors.filter((e) => /smyčka duplicit/.test(e.msg));
  assert.ok(errs.length >= 1);
});

test('close CLI: --as projde end-to-end, --dry-run nezapíše, kombinace bez --as je exit 2', () => {
  const { root, write } = makeRepo();
  write(F('DEM-001'), open('DEM-001'));
  write(F('DEM-002'), open('DEM-002'));
  const run = (args) => {
    try { return { code: 0, out: execFileSync(process.execPath, [CLOSE, ...args, `--root=${root}`], { stdio: 'pipe', encoding: 'utf8' }) }; } catch (e) { return { code: e.status, out: '' }; }
  };
  const base = ['--reason', 'Tělo nálezu to říká', '--date', '2026-10-09', '--by', 'vlastník'];
  assert.equal(run(['DEM-001', '--as', 'NOT-A-BUG', ...base]).code, 1); // chybí --evidence
  const dry = run(['DEM-001', '--as', 'NOT-A-BUG', '--evidence', 'DEM-001 tělo', ...base, '--dry-run']);
  assert.equal(dry.code, 0);
  assert.match(dry.out, /dry run/);
  assert.match(readFileSync(join(root, F('DEM-001')), 'utf8'), /^status: OPEN$/m);
  assert.equal(run(['DEM-001', '--as', 'NOT-A-BUG', '--evidence', 'DEM-001 tělo', ...base]).code, 0);
  assert.match(readFileSync(join(root, F('DEM-001')), 'utf8'), /^status: NOT-A-BUG$/m);
  assert.equal(run(['DEM-002', '--as', 'DUPLICATE', '--duplicate-of', 'DEM-001', ...base]).code, 0);
  assert.match(readFileSync(join(root, F('DEM-002')), 'utf8'), /^duplicate_of: DEM-001$/m);
  assert.equal(run(['DEM-002', '--reason', 'x']).code, 2); // --reason bez --as
});
