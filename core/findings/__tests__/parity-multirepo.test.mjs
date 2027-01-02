// Parity port of upstream findings/__tests__/multirepo.test.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (synthetic ledgers: prefix DEM, repo demo; see helpers.mjs).
// Jedny nástroje pro dvě repa (DEM `DEM-###`, APP `APP-###`) — APP varianta.
//
// Syntetická repa v tmp (helpers.mjs). Stávající testy (DEM) se tímhle souborem nemění:
// bez `findings.config.json` je repo DEM. Tady se ověřuje, že s configem APP:
//   • prefix, ID a název repa jdou z configu, nic z toho není natvrdo DEM
//   • `--root` míří nástroje na cizí repo (add, lint, status, verify, mirror, import)
//   • souběh (8 procesů) dá 8 různých APP čísel
//   • mezi repy se nikdy neblokuje (odkazy APP ↔ DEM jen hlásí)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addFinding, addBatch, nextCandidate } from '../add.mjs';
import { lintRepo, refKind } from '../lint.mjs';
import { repoConfig, loadFindings, loadLegacyIds } from '../lib/model.mjs';
import { splitFinding } from '../lib/yaml.mjs';
import { repoStatus, siblingStatuses } from '../status.mjs';
import { importInbox } from '../import-inbox.mjs';
import { makeRepo, makeAppRepo, makePair, appFinding, finding, APP_CONFIG } from './helpers.mjs';
import { FINDINGS_DIR, LEGACY_LEDGER } from './helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ADD = resolve(HERE, '..', 'bin', 'add.mjs');
const LINT = resolve(HERE, '..', 'bin', 'lint.mjs');
const F = (id) => `${FINDINGS_DIR}/${id}.md`;
const fields = { title: 'Párovací kód se přepíše', area: 'app', severity: 'P1', source: 'audit 28. 9.' };
const msgs = (res) => res.errors.map((e) => e.msg).join('\n');
const inboxLines = (root) => readFileSync(join(root, FINDINGS_DIR, 'INBOX.md'), 'utf8').split('\n').filter((l) => l.startsWith('- '));
const baseline = (repo, open = 50, unverified = 50) => repo.write(`${FINDINGS_DIR}/baseline.json`, JSON.stringify({ open, unverified }));

// ── config ─────────────────────────────────────────────────────────────────

test('config: bez souboru je repo DEM (zpětná kompatibilita), s configem APP', () => {
  const web = makeRepo();
  const c = repoConfig(web.root);
  assert.equal(c.prefix, 'DEM');
  assert.equal(c.repo, 'demo');
  assert.equal(c.baseRef, 'origin/main');

  const app = makeAppRepo();
  const a = repoConfig(app.root);
  assert.equal(a.prefix, 'APP');
  assert.equal(a.repo, 'demo-app');
  assert.equal(a.baseRef, 'origin/main');
  assert.ok(a.idRe.test('APP-001'));
  assert.ok(!a.idRe.test('DEM-001'));
  assert.ok(!a.idRe.test('APP-2608'), 'přesně 3 číslice (D98 d)');
  assert.ok(a.fileRe.test('APP-012.md'));
  assert.ok(a.legacyRe.test('FND-101') && a.legacyRe.test('BUG-2609-NAV-PRIVACY') && a.legacyRe.test('DOC-2608-N4b'));
  assert.ok(!a.legacyRe.test('DEM-2609-X'), 'starý DEM tvar není APP legacy');
  assert.ok(a.crossRe.test('DEM-044') && a.crossRe.test('DEM-2609-PAIRING-CODE-SILENT-OVERWRITE'));
});

test('config: rozbitý soubor nebo špatný prefix = chyba (žádný tichý návrat k DEM)', () => {
  const r1 = makeAppRepo();
  r1.write(`${FINDINGS_DIR}/findings.config.json`, '{ nejde přečíst');
  assert.throws(() => repoConfig(r1.root), /findings\.config\.json/);
  const r2 = makeAppRepo({ config: { ...APP_CONFIG, prefix: 'a' } });
  assert.throws(() => repoConfig(r2.root), /prefix/);
  const r3 = makeAppRepo({ config: { ...APP_CONFIG, repo: '' } });
  assert.throws(() => repoConfig(r3.root), /repo/);
});

test('refKind: tvary podle configu repa; bez configu jako dřív', () => {
  const app = repoConfig(makeAppRepo().root);
  const main = repoConfig(makeRepo().root);
  assert.equal(refKind('APP-001', app), 'new');
  assert.equal(refKind('FND-101', app), 'legacy');
  assert.equal(refKind('DEM-044', app), 'cross');
  assert.equal(refKind('DEM-2609-X-Y', app), 'cross');
  assert.equal(refKind('APP-2608', app), 'unknown');
  assert.equal(refKind('DEM-001', main), 'new');
  assert.equal(refKind('FND-136', main), 'cross');
  assert.equal(refKind('APP-001', main), 'cross');
});

// ── add ────────────────────────────────────────────────────────────────────

test('add APP: první nález je APP-001 (INBOX), repo demo-app, INBOX.md beze změny, lint čistý', () => {
  const { root } = makeAppRepo();
  const r = addFinding(root, fields, { date: '2026-09-29' });
  assert.equal(r.id, 'APP-001');
  const { header } = splitFinding(readFileSync(join(root, r.file), 'utf8'));
  assert.equal(header.repo, 'demo-app');
  assert.equal(header.status, 'INBOX');
  assert.deepEqual(inboxLines(root), [], 'nový nález se do INBOX.md nepřidává (fronta je ze souborů)');
  const lint = lintRepo(root, { siblings: new Map() });
  assert.deepEqual(lint.errors, []);
  assert.deepEqual(lint.warnings.filter((w) => !/baseline/.test(w.msg)), []);
});

test('add APP: další číslo za maximem APP; soubory DEM-###.md ve složce nálezy nejsou', () => {
  const { root, write } = makeAppRepo();
  write(F('APP-004'), appFinding('APP-004'));
  write(F('DEM-050'), 'cizí soubor s DEM jménem');
  assert.equal(nextCandidate(join(root, FINDINGS_DIR), repoConfig(root).fileRe), 5);
  assert.equal(addFinding(root, fields).id, 'APP-005');
  assert.equal(readFileSync(join(root, F('DEM-050')), 'utf8'), 'cizí soubor s DEM jménem');
  assert.equal(loadFindings(root).length, 2);
  assert.ok(loadFindings(root).every((f) => f.prefix === 'APP' && f.repo === 'demo-app'));
});

test('add: DEM repo se přidáním configu APP nezměnilo — dál DEM-###', () => {
  const { root } = makeRepo();
  assert.equal(addFinding(root, { ...fields, area: 'web' }).id, 'DEM-001');
  assert.deepEqual(lintRepo(root, { siblings: new Map() }).errors, []);
});

test('add --root: nástroj z DEM míří na APP repo (CLI z cizího cwd), 8 procesů naráz → APP-001…008', async () => {
  const { root } = makeAppRepo();
  const N = 8;
  const run = (i) => new Promise((res) => {
    const p = spawn(process.execPath, [ADD, '--root', root, '--title', `souběh ${i}`, '--area', 'app', '--severity', 'P3', '--source', 'test'], { stdio: 'pipe', cwd: HERE });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => res({ code, out }));
  });
  const results = await Promise.all(Array.from({ length: N }, (_, i) => run(i)));
  assert.ok(results.every((r) => r.code === 0), results.map((r) => r.out).join('\n'));
  const ids = results.map((r) => r.out.match(/APP-\d{3}/)[0]);
  assert.equal(new Set(ids).size, N, `čísla: ${ids.join(' ')}`);
  assert.deepEqual([...ids].sort(), Array.from({ length: N }, (_, i) => `APP-00${i + 1}`));
  assert.equal(readdirSync(join(root, FINDINGS_DIR)).filter((n) => /^APP-\d{3}\.md$/.test(n)).length, N);
  assert.equal(inboxLines(root).length, 0, 'INBOX.md se nezapisuje, ani ze 8 procesů naráz');
  assert.deepEqual(lintRepo(root, { siblings: new Map() }).errors, []);
});

test('add --root=cesta: obě podoby argumentu; lint --root míří na APP', async () => {
  const { root } = makeAppRepo();
  const run = (script, args) => new Promise((res) => {
    const p = spawn(process.execPath, [script, ...args], { stdio: 'pipe', cwd: HERE });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => res({ code, out }));
  });
  const a = await run(ADD, [`--root=${root}`, '--title', 'x kód', '--area', 'app', '--severity', 'P2', '--source', 't']);
  assert.equal(a.code, 0, a.out);
  assert.match(a.out, /APP-001/);
  const l = await run(LINT, ['--root', root]);
  assert.match(l.out, /findings:lint \(APP\) — 1 nálezů/);
  assert.equal(l.code, 0, l.out);
  const l2 = await run(LINT, [`--root=${root}`, '--json']);
  assert.equal(JSON.parse(l2.out).total, 1);
});

test('add: migrovaný nález (--legacy-id); UNVERIFIED jen s ním; FIXED/CLOSED nejde založit', () => {
  const { root } = makeAppRepo();
  const m = addFinding(root, {
    ...fields, status: 'UNVERIFIED', legacy_id: 'FND-101', labels: ['security'], reported: '2026-09-10',
    body: 'Co: kód. Kde: `lib/x.dart:10`. Dopad: přepis.',
  });
  assert.equal(m.id, 'APP-001');
  assert.deepEqual(inboxLines(root), [], 'migrovaný nález INBOXem neprošel (D106 b)');
  const { header } = splitFinding(readFileSync(join(root, m.file), 'utf8'));
  assert.equal(header.status, 'UNVERIFIED');
  assert.equal(header.legacy_id, 'FND-101');
  assert.deepEqual(header.labels, ['security']);
  assert.equal(header.reported, '2026-09-10');
  assert.equal(header.verify.failed_at, null);
  const lint = lintRepo(root, { siblings: new Map() });
  assert.deepEqual(lint.errors, [], msgs(lint));

  assert.throws(() => addFinding(root, { ...fields, status: 'UNVERIFIED', body: 'x' }), /legacy-id/);
  assert.throws(() => addFinding(root, { ...fields, status: 'FIXED', body: 'x' }), /--status/);
  assert.throws(() => addFinding(root, { ...fields, status: 'CLOSED', body: 'x' }), /--status/);
  assert.throws(() => addFinding(root, { ...fields, status: 'OPEN' }), /vyžaduje popis/);
  assert.throws(() => addFinding(root, { ...fields, status: 'OPEN', body: 'x', legacy_id: 'DEM-2609-X-Y' }), /starý tvar ID/);
  assert.throws(() => addFinding(root, { ...fields, labels: ['nesmysl'] }), /štítek/);
  assert.equal(readdirSync(join(root, FINDINGS_DIR)).filter((n) => /^APP-\d{3}\.md$/.test(n)).length, 1, 'chyba nezaložila nic');
});

test('add: OPEN bez legacy_id (nový ověřený nález) se zapíše bez řádku v INBOX.md; osobní údaj se odmítne dřív než vznikne soubor', () => {
  const { root } = makeAppRepo();
  const r = addFinding(root, { ...fields, status: 'OPEN', body: 'Kde: `src/a.ts:12`. Dopad: x.' });
  assert.equal(inboxLines(root).length, 0);
  assert.equal(splitFinding(readFileSync(join(root, r.file), 'utf8')).header.status, 'OPEN');
  assert.throws(() => addFinding(root, { ...fields, title: 'Napiš na jan@example.com' }), /osobní údaj/);
  assert.throws(() => addFinding(root, { ...fields, status: 'OPEN', body: 'volej 777 123 456' }), /osobní údaj/);
  assert.equal(readdirSync(join(root, FINDINGS_DIR)).filter((n) => /^APP-\d{3}\.md$/.test(n)).length, 1);
});

// ── dávka ──────────────────────────────────────────────────────────────────

const item = (over = {}) => ({ title: 'Nález', area: 'app', severity: 'P2', source: 'audit', status: 'OPEN', body: 'Kde: `a.dart:1`.', ...over });

test('batch: pořadí = čísla, @klíč v related se přeloží na ID, dopředný odkaz se odmítne', () => {
  const { root } = makeAppRepo();
  const done = addBatch(root, [
    item({ key: 'a', title: 'První' }),
    item({ key: 'b', title: 'Druhý', related: ['@a', 'DEM-044'] }),
  ]);
  assert.deepEqual(done.map((d) => d.id), ['APP-001', 'APP-002']);
  const h = splitFinding(readFileSync(join(root, F('APP-002')), 'utf8')).header;
  assert.deepEqual(h.related, ['APP-001', 'DEM-044']);

  const r2 = makeAppRepo();
  assert.throws(() => addBatch(r2.root, [item({ key: 'a', related: ['@b'] }), item({ key: 'b' })]), /míří dopředu/);
  assert.throws(() => addBatch(r2.root, [item({ related: ['@nikde'] })]), /klíč v dávce není/);
  assert.equal(readdirSync(join(r2.root, FINDINGS_DIR)).filter((n) => n.startsWith('APP-')).length, 0);
});

test('batch: jedna špatná položka = nevznikne nic; dry-run nezapíše nic', () => {
  const { root } = makeAppRepo();
  assert.throws(() => addBatch(root, [item({ title: 'Dobrý' }), item({ title: 'Špatný', severity: 'P9' })]), /položka 2.*--severity/);
  assert.equal(readdirSync(join(root, FINDINGS_DIR)).filter((n) => n.startsWith('APP-')).length, 0);
  const dry = addBatch(root, [item(), item({ title: 'Druhý' })], { dryRun: true });
  assert.equal(dry.length, 2);
  assert.equal(readdirSync(join(root, FINDINGS_DIR)).filter((n) => n.startsWith('APP-')).length, 0);
  assert.deepEqual(inboxLines(root), []);
});

// ── lint ───────────────────────────────────────────────────────────────────

test('lint APP: repo musí být demo-app; ID musí mít prefix APP; INBOX řádek s DEM-### je chyba', () => {
  const r = makeAppRepo();
  r.write(F('APP-001'), finding('APP-001')); // repo: demo v APP repu
  baseline(r);
  assert.match(msgs(lintRepo(r.root, { siblings: new Map() })), /repo musí být `demo-app`/);

  const r2 = makeAppRepo();
  r2.write(F('APP-001'), appFinding('APP-001', { id: 'DEM-001' }));
  assert.match(msgs(lintRepo(r2.root, { siblings: new Map() })), /není ve tvaru APP-###/);

  const r3 = makeAppRepo();
  r3.write(F('APP-001'), appFinding('APP-001', { status: 'INBOX' }));
  writeFileSync(join(r3.root, FINDINGS_DIR, 'INBOX.md'), `${readFileSync(join(r3.root, FINDINGS_DIR, 'INBOX.md'), 'utf8')}- 2026-09-29 DEM-001 — cizí — (zdroj: x)\n`);
  assert.match(msgs(lintRepo(r3.root, { siblings: new Map() })), /APP-###/);
});

test('lint APP: legacy_id musí být v APP ledgeru (FND-###, BUG-…); DEM tvar legacy_id neprojde', () => {
  const r = makeAppRepo();
  baseline(r);
  r.write(F('APP-001'), appFinding('APP-001', { status: 'UNVERIFIED', legacy_id: 'FND-101' }));
  assert.deepEqual(lintRepo(r.root, { siblings: new Map() }).errors, []);
  r.write(F('APP-002'), appFinding('APP-002', { status: 'UNVERIFIED', legacy_id: 'FND-999' }));
  assert.match(msgs(lintRepo(r.root, { siblings: new Map() })), /legacy_id FND-999 není v /);
  r.write(F('APP-003'), appFinding('APP-003', { status: 'UNVERIFIED', legacy_id: 'FINDING-2609-OLD-ONE' }));
  assert.ok(lintRepo(r.root, { siblings: new Map() }).errors.some((e) => e.file === F('APP-003')));
  assert.deepEqual([...loadLegacyIds(r.root)].sort(), ['BUG-2609-OLD-ONE', 'FND-101']);
});

test('lint APP: UNVERIFIED bez legacy_id, e-mail v textu a FIXED bez ověření blokují stejně jako ve DEM', () => {
  const r = makeAppRepo();
  baseline(r);
  r.write(F('APP-001'), appFinding('APP-001', { status: 'UNVERIFIED' }));
  r.write(F('APP-002'), appFinding('APP-002'), 'Napiš na jan@example.com\n');
  r.write(F('APP-002'), appFinding('APP-002', {}, 'Napiš na jan@example.com\n'));
  r.write(F('APP-003'), appFinding('APP-003', { status: 'FIXED' }));
  const m = msgs(lintRepo(r.root, { siblings: new Map() }));
  assert.match(m, /UNVERIFIED jen pro migrované/);
  assert.match(m, /osobní údaj \(e-mail\)/);
  assert.match(m, /FIXED bez ověření/);
});

test('lint: odkazy mezi repy — sousední repo vedle: existující cíl info, chybějící jen VAROVÁNÍ; bez souseda jen info', () => {
  const { web, app } = makePair();
  web.write(F('DEM-005'), finding('DEM-005'));
  app.write(F('APP-001'), appFinding('APP-001', { related: '[DEM-005]' }));
  app.write(F('APP-002'), appFinding('APP-002', { related: '[DEM-777]' }));
  baseline(app);
  const res = lintRepo(app.root, {});
  assert.deepEqual(res.errors, [], msgs(res));
  assert.ok(res.infos.some((i) => i.file === F('APP-001') && /DEM-005 — cíl v sousedním repu existuje/.test(i.msg)), JSON.stringify(res.infos));
  assert.ok(res.warnings.some((w) => w.file === F('APP-002') && /DEM-777 — v sousedním repu takový nález není/.test(w.msg)), JSON.stringify(res.warnings));

  // sousední repo nedostupné → jen informace, žádné varování, žádná chyba
  const alone = lintRepo(app.root, { siblings: new Map() });
  assert.deepEqual(alone.errors, []);
  assert.equal(alone.warnings.filter((w) => /DEM-/.test(w.msg)).length, 0);
  assert.ok(alone.infos.some((i) => /DEM repa DEM-777 — neověřuje se odsud/.test(i.msg)));

  // a obráceně: DEM → APP-###
  web.write(F('DEM-006'), finding('DEM-006', { related: '[APP-001, APP-099]' }));
  baseline(web);
  const w = lintRepo(web.root, {});
  assert.deepEqual(w.errors, [], msgs(w));
  assert.ok(w.warnings.some((x) => /APP-099 — v sousedním repu takový nález není/.test(x.msg)));
  assert.ok(w.infos.some((x) => /APP-001 — cíl v sousedním repu existuje/.test(x.msg)));
});

test('lint: odkaz na APP-### z DEM nebo DEM-### z APP NIKDY neblokuje, ani když cíl neexistuje', () => {
  const { web, app } = makePair();
  web.write(F('DEM-001'), finding('DEM-001', { related: '[APP-500]', status: 'CLOSED', verify: '\n  command: "npx jest src/__tests__/x.test.ts"\n  failed_at: abc1234\n  passed_at: def5678\n  manual: null', deployed: '\n  cil: hosting\n  datum: 2026-09-23\n  kdo: vlastník' }));
  app.write(F('APP-001'), appFinding('APP-001', { related: '[DEM-500]' }));
  baseline(web); baseline(app);
  assert.deepEqual(lintRepo(web.root, {}).errors, []);
  assert.deepEqual(lintRepo(app.root, {}).errors, []);
});

test('legacy_id z ledgeru druhého repa (převod DEM → APP): s configem projde, existence u souseda jen hlásí', () => {
  const cfg = { ...APP_CONFIG, foreign_legacy_id_pattern: String.raw`DEM-26\d\d-[A-Z0-9]+(?:-[A-Z0-9]+)*` };
  const { web, app } = makePair();
  app.write(`${FINDINGS_DIR}/findings.config.json`, JSON.stringify(cfg));
  web.write(LEGACY_LEDGER, '# ledger\n\n### DEM-2609-PAIRING-X-Y — přenesený záznam\n\ntext\n');
  baseline(app);
  app.write(F('APP-001'), appFinding('APP-001', { status: 'UNVERIFIED', legacy_id: 'DEM-2609-PAIRING-X-Y' }));
  app.write(F('APP-002'), appFinding('APP-002', { status: 'UNVERIFIED', legacy_id: 'DEM-2609-NENI-TAM-X' }));
  const res = lintRepo(app.root, {});
  assert.deepEqual(res.errors, [], msgs(res));
  assert.ok(res.infos.some((i) => i.file === F('APP-001') && /záznam v ledgeru druhého repa existuje/.test(i.msg)));
  assert.ok(res.warnings.some((w) => w.file === F('APP-002') && /takový záznam není/.test(w.msg)));
  // bez souseda: jen informace
  const alone = lintRepo(app.root, { siblings: new Map() });
  assert.deepEqual(alone.errors, []);
  assert.ok(alone.infos.some((i) => /neověřuje se odsud/.test(i.msg)));
  // bez configu vzoru je DEM legacy_id v APP chyba, add ho nepřijme
  const plain = makeAppRepo();
  baseline(plain);
  plain.write(F('APP-001'), appFinding('APP-001', { status: 'UNVERIFIED', legacy_id: 'DEM-2609-PAIRING-X-Y' }));
  assert.match(msgs(lintRepo(plain.root, { siblings: new Map() })), /není starý tvar ID/);
  assert.throws(() => addFinding(plain.root, { ...fields, status: 'UNVERIFIED', legacy_id: 'DEM-2609-PAIRING-X-Y', body: 'x' }), /starý tvar ID/);
  const ok = addFinding(app.root, { ...fields, status: 'UNVERIFIED', legacy_id: 'DEM-2609-PAIRING-X-Y', body: 'Co: x.' });
  assert.equal(ok.id, 'APP-003');
});

test('lint CLI: exit 1 = rozbitý záznam, exit 2 = lint sám selhal (rozbitý config) — pre-push v APP blokuje jen na 1', async () => {
  const run = (root) => new Promise((res) => {
    const p = spawn(process.execPath, [LINT, '--root', root], { stdio: 'pipe', cwd: HERE });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => res({ code, out }));
  });
  const bad = makeAppRepo();
  baseline(bad);
  bad.write(F('APP-001'), appFinding('APP-001', { status: 'UNVERIFIED' }));
  assert.equal((await run(bad.root)).code, 1);
  const broken = makeAppRepo();
  broken.write(`${FINDINGS_DIR}/findings.config.json`, '{ nejde přečíst');
  const r = await run(broken.root);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /lint selhal/);
  const ok = makeAppRepo();
  baseline(ok);
  assert.equal((await run(ok.root)).code, 0);
});
