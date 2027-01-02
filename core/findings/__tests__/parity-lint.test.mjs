// Parity port of upstream findings/__tests__/lint.test.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (synthetic ledgers: prefix DEM, repo demo; see helpers.mjs).
// findings:lint (C6, D98) — node --test na syntetickém repu.
//
// Každé blokující pravidlo má dvojici: platný záznam projde, porušení spadne.
// Bez té dvojice by test „pravidlo drží" prošel i s vypnutým pravidlem.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lintRepo, refKind, inboxOnBase } from '../lint.mjs';
import { inboxPreservesBase } from '../lib/inbox.mjs';
import { repoConfig } from '../lib/model.mjs';
import { cleanGitEnv } from '../lib/clean-git-env.mjs';
import { parseYamlSubset, HeaderError } from '../lib/yaml.mjs';
import { makeRepo, finding, VERIFY_OK, DEPLOYED_OK, MANUAL_OK } from './helpers.mjs';
import { FINDINGS_DIR } from './helpers.mjs';

const F = (id) => `${FINDINGS_DIR}/${id}.md`;
const msgs = (res) => res.errors.map((e) => e.msg).join('\n');
const baseline = (repo, open, unverified = 0) => repo.write(`${FINDINGS_DIR}/baseline.json`, JSON.stringify({ open, unverified }));

function lintOne(over, body) {
  const repo = makeRepo();
  repo.write(F('DEM-001'), finding('DEM-001', over, body));
  baseline(repo, 10, 10);
  return lintRepo(repo.root, {});
}

// ── Parser ─────────────────────────────────────────────────────────────────

test('parser: vnořené mapy, inline i blokový seznam, komentář za hodnotou', () => {
  const h = parseYamlSubset([
    'id: DEM-001',
    'status: OPEN   # INBOX OPEN …',
    'related: [FINDING-2609-A, FND-120]',
    'verify:',
    '  command: "npx jest src/a.test.ts"',
    '  tests:',
    '    - src/a.test.ts',
    '  manual:',
    '    kdo: vlastník',
    'deployed: null',
  ].join('\n'));
  assert.equal(h.status, 'OPEN');
  assert.deepEqual(h.related, ['FINDING-2609-A', 'FND-120']);
  assert.equal(h.verify.command, 'npx jest src/a.test.ts');
  assert.deepEqual(h.verify.tests, ['src/a.test.ts']);
  assert.equal(h.verify.manual.kdo, 'vlastník');
  assert.equal(h.deployed, null);
});

test('parser: neznámý tvar je chyba, ne tichý odhad', () => {
  assert.throws(() => parseYamlSubset('verify: {command: x}'), HeaderError);
  assert.throws(() => parseYamlSubset('id: a\nid: b'), HeaderError);
  assert.throws(() => parseYamlSubset('jen text bez dvojtečky'), HeaderError);
});

// ── Základ ─────────────────────────────────────────────────────────────────

test('platný OPEN nález projde bez chyb', () => {
  const res = lintOne({});
  assert.deepEqual(res.errors, []);
  assert.equal(res.counts.OPEN, 1);
});

test('chybí povinné pole → chyba', () => {
  assert.match(msgs(lintOne({ severity: undefined })), /povinné pole `severity`/);
  assert.match(msgs(lintOne({ type: undefined })), /povinné pole `type`/);
});

test('neplatný stav / oblast / závažnost → chyba', () => {
  assert.match(msgs(lintOne({ status: 'DONE' })), /neplatný stav „DONE"/);
  assert.match(msgs(lintOne({ area: 'frontend' })), /neplatná oblast/);
  assert.match(msgs(lintOne({ severity: 'high' })), /neplatná závažnost/);
});

test('rozbitá hlavička → chyba s důvodem', () => {
  const res = lintOne({ verify: '{command: x}' });
  assert.match(msgs(res), /hlavička: inline mapa/);
});

// ── ID ─────────────────────────────────────────────────────────────────────

test('ID: tvar, shoda se jménem souboru, jedinečnost', () => {
  const repo = makeRepo();
  repo.write(F('DEM-001'), finding('DEM-001'));
  repo.write(F('DEM-002'), finding('DEM-001')); // id nesedí se souborem a je dvakrát
  repo.write(F('DEM-003'), finding('DEM-3'));
  const m = msgs(lintRepo(repo.root, {}));
  assert.match(m, /id DEM-001 neodpovídá jménu souboru DEM-002\.md/);
  assert.match(m, /id DEM-001 už má/);
  assert.match(m, /id „DEM-3" není ve tvaru/);
});

test('ID: legacy tvar DEM-2608 jako nové ID neprojde (D98 d)', () => {
  const cfg = repoConfig(makeRepo().root);
  assert.equal(refKind('DEM-2608', cfg), 'unknown');
  assert.equal(refKind('DEM-2608-CPU-QUOTA', cfg), 'legacy');
  assert.equal(refKind('DEM-001', cfg), 'new');
  assert.equal(refKind('FND-136', cfg), 'cross');
});

// ── Odkazy ─────────────────────────────────────────────────────────────────

test('related: existující nové i staré ID projde, neexistující spadne', () => {
  const repo = makeRepo();
  repo.write(F('DEM-001'), finding('DEM-001', { related: '[DEM-002, FINDING-2609-OLD-ONE]' }));
  repo.write(F('DEM-002'), finding('DEM-002'));
  assert.deepEqual(lintRepo(repo.root, {}).errors, []);
  repo.write(F('DEM-003'), finding('DEM-003', { related: '[DEM-009, FINDING-2609-NEEXISTUJE]' }));
  const m = msgs(lintRepo(repo.root, {}));
  assert.match(m, /neexistující ID DEM-009/);
  assert.match(m, /neexistující ID FINDING-2609-NEEXISTUJE/);
});

test('related: odkaz do APP repa (FND-*) jen hlásí, NIKDY neblokuje', () => {
  const res = lintOne({ related: '[FND-136, APP-001]' });
  assert.deepEqual(res.errors, []);
  assert.equal(res.infos.filter((i) => /APP repa/.test(i.msg)).length, 2);
});

test('legacy_id: musí existovat ve starém ledgeru a být jedinečný', () => {
  const repo = makeRepo();
  repo.write(F('DEM-001'), finding('DEM-001', { legacy_id: 'FINDING-2609-OLD-ONE' }));
  assert.deepEqual(lintRepo(repo.root, {}).errors, []);
  repo.write(F('DEM-002'), finding('DEM-002', { legacy_id: 'FINDING-2609-OLD-ONE' }));
  repo.write(F('DEM-003'), finding('DEM-003', { legacy_id: 'FINDING-2609-NENI' }));
  const m = msgs(lintRepo(repo.root, {}));
  assert.match(m, /legacy_id FINDING-2609-OLD-ONE už migroval/);
  assert.match(m, /legacy_id FINDING-2609-NENI není v/);
});

// ── FIXED / CLOSED ─────────────────────────────────────────────────────────

test('FIXED s failed_at + passed_at a povoleným příkazem projde', () => {
  assert.deepEqual(lintOne({ status: 'FIXED', verify: VERIFY_OK }).errors, []);
});

test('FIXED s úplným ručním ověřením projde', () => {
  assert.deepEqual(lintOne({ status: 'FIXED', verify: MANUAL_OK }).errors, []);
});

test('FIXED bez passed_at ani manual → chyba', () => {
  assert.match(msgs(lintOne({ status: 'FIXED' })), /FIXED bez ověření/);
  const noPass = VERIFY_OK.replace('passed_at: def5678', 'passed_at: null');
  const m = msgs(lintOne({ status: 'FIXED', verify: noPass }));
  assert.match(m, /FIXED bez ověření/);
  assert.match(m, /failed_at a passed_at se zapisují jen spolu/);
});

test('FIXED s příkazem mimo allowlist → chyba (u OPEN jen varování)', () => {
  const bad = VERIFY_OK.replace('npx jest src/__tests__/x.test.ts', 'rm -rf /');
  assert.match(msgs(lintOne({ status: 'FIXED', verify: bad })), /není na seznamu povolených/);
  const open = lintOne({ status: 'OPEN', verify: bad });
  assert.deepEqual(open.errors, []);
  assert.ok(open.warnings.some((w) => /není na seznamu povolených/.test(w.msg)));
});

test('ruční ověření bez kdo/kdy → chyba (ruční musí mít kdo a kdy)', () => {
  const m = msgs(lintOne({ status: 'FIXED', verify: MANUAL_OK.replace('    kdo: vlastník\n    kdy: 2026-09-23\n', '') }));
  assert.match(m, /ruční ověření neúplné, chybí: kdo, kdy/);
});

test('failed_at není hash commitu → chyba', () => {
  assert.match(msgs(lintOne({ status: 'FIXED', verify: VERIFY_OK.replace('abc1234', 'včera') })), /není hash commitu/);
});

test('CLOSED s ověřením a deployed projde; bez deployed → chyba', () => {
  assert.deepEqual(lintOne({ status: 'CLOSED', verify: VERIFY_OK, deployed: DEPLOYED_OK }).errors, []);
  assert.match(msgs(lintOne({ status: 'CLOSED', verify: VERIFY_OK })), /CLOSED bez `deployed`/);
  assert.match(msgs(lintOne({ status: 'CLOSED', verify: VERIFY_OK, deployed: '\n  cil: hosting' })), /deployed neúplné, chybí: datum, kdo/);
});

test('CLOSED s vazbou do APP repa: jen informace o druhé polovině, ne chyba', () => {
  const res = lintOne({ status: 'CLOSED', verify: VERIFY_OK, deployed: DEPLOYED_OK, related: '[FND-140]' });
  assert.deepEqual(res.errors, []);
  assert.ok(res.infos.some((i) => /druhá polovina/.test(i.msg)));
});

// ── Terminální a migrační stavy ────────────────────────────────────────────

test('WONTFIX / NOT-A-BUG bez reason → chyba; s reason projde', () => {
  assert.match(msgs(lintOne({ status: 'WONTFIX' })), /WONTFIX bez `reason`/);
  assert.match(msgs(lintOne({ status: 'NOT-A-BUG' })), /NOT-A-BUG bez `reason`/);
  assert.deepEqual(lintOne({ status: 'WONTFIX', reason: '"záměr, D60"' }).errors, []);
});

test('DUPLICATE vyžaduje reason a existující duplicate_of', () => {
  const repo = makeRepo();
  repo.write(F('DEM-001'), finding('DEM-001'));
  repo.write(F('DEM-002'), finding('DEM-002', { status: 'DUPLICATE', reason: '"totéž"', duplicate_of: 'DEM-001' }));
  assert.deepEqual(lintRepo(repo.root, {}).errors, []);
  repo.write(F('DEM-003'), finding('DEM-003', { status: 'DUPLICATE', reason: '"x"' }));
  repo.write(F('DEM-004'), finding('DEM-004', { status: 'DUPLICATE', reason: '"x"', duplicate_of: 'DEM-099' }));
  const m = msgs(lintRepo(repo.root, {}));
  assert.match(m, /DUPLICATE bez `duplicate_of`/);
  assert.match(m, /duplicate_of na neexistující ID DEM-099/);
});

test('UNVERIFIED jen s legacy_id — nový nález do něj nesmí', () => {
  assert.match(msgs(lintOne({ status: 'UNVERIFIED' })), /UNVERIFIED jen pro migrované/);
  assert.deepEqual(lintOne({ status: 'UNVERIFIED', legacy_id: 'FINDING-2609-OLD-TWO' }).errors, []);
});

// ── INBOX.md ───────────────────────────────────────────────────────────────

test('INBOX.md: řádek na neexistující soubor a špatný tvar → chyba', () => {
  const repo = makeRepo();
  repo.write(F('DEM-001'), finding('DEM-001', { status: 'INBOX' }));
  const inbox = join(repo.root, FINDINGS_DIR, 'INBOX.md');
  appendFileSync(inbox, '- 2026-09-23 DEM-001 — syntetický\n');
  assert.deepEqual(lintRepo(repo.root, {}).errors, []);
  appendFileSync(inbox, '- 2026-09-23 DEM-007 — nikde\nvolný text\n');
  const m = msgs(lintRepo(repo.root, {}));
  assert.match(m, /INBOX odkazuje na DEM-007/);
  assert.match(m, /řádek není ve tvaru/);
});

test('INBOX.md: jen přidávání — změna existujícího obsahu proti základu → chyba', () => {
  const repo = makeRepo();
  repo.write(F('DEM-001'), finding('DEM-001', { status: 'INBOX' }));
  const inbox = join(repo.root, FINDINGS_DIR, 'INBOX.md');
  appendFileSync(inbox, '- 2026-09-23 DEM-001 — původní\n');
  const base = readFileSync(inbox, 'utf8');
  appendFileSync(inbox, '- 2026-09-24 DEM-001 — přidáno\n');
  assert.deepEqual(lintRepo(repo.root, { inboxBase: base }).errors, [], 'přidání projde');
  writeFileSync(inbox, base.replace('původní', 'přepsáno'));
  assert.match(msgs(lintRepo(repo.root, { inboxBase: base })), /jen pro přidávání/);
});

test('INBOX.md: dva souběžné PR přidaly řádek — sloučený soubor (oba řádky) proti základu projde, ztráta řádku ne', () => {
  const repo = makeRepo();
  repo.write(F('DEM-001'), finding('DEM-001', { status: 'INBOX' }));
  repo.write(F('DEM-002'), finding('DEM-002', { status: 'INBOX' }));
  const inbox = join(repo.root, FINDINGS_DIR, 'INBOX.md');
  appendFileSync(inbox, '- 2026-09-23 DEM-001 — základ\n');
  const base = readFileSync(inbox, 'utf8');
  // master mezitím dostal řádek od jiného PR; větev má základ + svůj řádek: s `startsWith(masterNow)` by selhala
  const masterNow = `${base}- 2026-09-24 DEM-002 — z druhého PR\n`;
  appendFileSync(inbox, '- 2026-09-24 DEM-002 — z druhého PR\n- 2026-09-25 DEM-001 — z mého PR\n');
  assert.deepEqual(lintRepo(repo.root, { inboxBase: masterNow }).errors, [], 'řádek navíc na konci projde');
  assert.deepEqual(lintRepo(repo.root, { inboxBase: base }).errors, []);
  // smazaný řádek základu = chyba
  writeFileSync(inbox, readFileSync(inbox, 'utf8').replace('- 2026-09-23 DEM-001 — základ\n', ''));
  assert.match(msgs(lintRepo(repo.root, { inboxBase: base })), /jen pro přidávání/);
});

test('INBOX.md: stav INBOX nepotřebuje řádek v INBOX.md (fronta je ze souborů) — žádné varování, žádná chyba', () => {
  const res = lintOne({ status: 'INBOX' });
  assert.deepEqual(res.errors, []);
  assert.ok(!res.warnings.some((w) => /INBOX\.md/.test(w.msg)), JSON.stringify(res.warnings));
});

test('inboxPreservesBase: pořadí a úplnost základních řádků; řádky navíc kdekoli', () => {
  assert.equal(inboxPreservesBase('a\nb\n', 'a\nb\n'), true);
  assert.equal(inboxPreservesBase('a\nb\n', 'a\nx\nb\ny\n'), true, 'navíc uprostřed i na konci');
  assert.equal(inboxPreservesBase('a\nb\n', 'b\na\n'), false, 'přeuspořádání');
  assert.equal(inboxPreservesBase('a\nb\n', 'a\n'), false, 'smazaný řádek');
  assert.equal(inboxPreservesBase('a\nb\n', 'a\nB\n'), false, 'změněný řádek');
  assert.equal(inboxPreservesBase('', 'cokoli'), true);
});

test('inboxOnBase: základ je společný předek, ne špička základní větve (větev pozadu za mastrem neztratila řádky)', () => {
  const dir = makeRepo().root;
  try {
    const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8', env: cleanGitEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    const rel = join(dir, FINDINGS_DIR);
    mkdirSync(rel, { recursive: true });
    git('init', '-q', '-b', 'master');
    writeFileSync(join(rel, 'INBOX.md'), 'hlavička\n- 1\n');
    git('add', '-A'); git('commit', '-q', '-m', 'základ');
    git('switch', '-q', '-c', 'feat');
    git('switch', '-q', 'master');
    writeFileSync(join(rel, 'INBOX.md'), 'hlavička\n- 1\n- 2\n');
    git('commit', '-q', '-am', 'master přidal řádek');
    git('switch', '-q', 'feat');
    assert.equal(inboxOnBase(dir, 'master'), 'hlavička\n- 1\n', 'předek, ne špička masteru');
    assert.equal(inboxOnBase(dir, 'neexistuje'), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ── Dluh ───────────────────────────────────────────────────────────────────

test('růst OPEN proti baseline = varování, exit by zůstal 0', () => {
  const repo = makeRepo();
  repo.write(F('DEM-001'), finding('DEM-001'));
  repo.write(F('DEM-002'), finding('DEM-002'));
  baseline(repo, 1);
  const res = lintRepo(repo.root, {});
  assert.deepEqual(res.errors, []);
  assert.ok(res.warnings.some((w) => /OPEN vzrostlo: 1 → 2/.test(w.msg)));
});

test('OPEN nad 20 je signál (varování), ne zákaz', () => {
  const repo = makeRepo();
  for (let i = 1; i <= 21; i++) {
    const id = `DEM-${String(i).padStart(3, '0')}`;
    repo.write(F(id), finding(id));
  }
  baseline(repo, 21);
  const res = lintRepo(repo.root, {});
  assert.deepEqual(res.errors, []);
  assert.ok(res.warnings.some((w) => /OPEN 21 > 20/.test(w.msg)));
});

// ── C6 server (D101 d, e): osobní údaje a štítky ───────────────────────────

test('osobní údaje: e-mail v titulku a telefon v textu blokují; čistý nález projde', () => {
  assert.deepEqual(lintOne({}).errors, []);
  assert.match(msgs(lintOne({ title: '"Chyba u jan@example.com"' })), /titulek obsahuje osobní údaj \(e-mail\)/);
  assert.match(msgs(lintOne({}, 'Volal +420 777 123 456.\n')), /text obsahuje osobní údaj \(telefon\)/);
  // commit, uid, číslo stránky a scope balíčku nejsou osobní údaj (sebetest detektoru, záludnost 22)
  const clean = 'commit 91dc9d468, uid 9WFn2u0IJvbkAEKDoNz15goYSa03, stránka 984288118097760, @acme/platform-core\n';
  assert.deepEqual(lintOne({}, clean).errors, []);
});

test('labels: známý štítek projde, neznámý a ne-seznam blokují', () => {
  assert.deepEqual(lintOne({ labels: '[security]' }).errors, []);
  assert.deepEqual(lintOne({ labels: '[]' }).errors, []);
  assert.match(msgs(lintOne({ labels: '[bezpecnost]' })), /neznámý štítek „bezpecnost"/);
  assert.match(msgs(lintOne({ labels: 'security' })), /`labels` musí být seznam/);
});
