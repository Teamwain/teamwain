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

// ── status ─────────────────────────────────────────────────────────────────

test('status: z APP repa je vlastní repo APP a soused DEM; bez souseda „nedostupné"', () => {
  const { web, app } = makePair();
  app.write(F('APP-001'), appFinding('APP-001', { severity: 'P0' }));
  web.write(F('DEM-001'), finding('DEM-001', { severity: 'P3' }));
  const own = repoStatus(app.root, 'demo-app (APP)');
  assert.deepEqual(own.items.map((i) => i.id), ['APP-001']);
  const sib = siblingStatuses(app.root);
  assert.equal(sib.length, 1);
  assert.equal(sib[0].repo, 'demo (DEM)');
  assert.deepEqual(sib[0].items.map((i) => i.id), ['DEM-001']);
  // DEM → APP se jménem APP
  const fromWeb = siblingStatuses(web.root);
  assert.equal(fromWeb[0].repo, 'demo-app (APP)');
  assert.deepEqual(fromWeb[0].items.map((i) => i.id), ['APP-001']);
  // soused bez složky evidence
  const lonely = makeAppRepo();
  const s = siblingStatuses(lonely.root);
  assert.equal(s[0].available, false);
  assert.match(s[0].reason, /nenalezeno/);
});

function fakeSource(docs) {
  const marked = new Map();
  return {
    marked,
    async listPending() { return docs.filter((d) => !marked.has(d.docId)); },
    async markImported(docId, info) { marked.set(docId, info.id); },
  };
}
const rep = (docId, area, over = {}) => ({ docId, title: `Hlášení ${docId}`, area, actionId: `act-${docId}`, reporterType: 'human', createdAt: '2026-09-29T08:00:00Z', ...over });

test('import: area app → APP-### v APP repu, ostatní do DEM; idempotentní přes obě repa', async () => {
  const { web, app } = makePair();
  const src = fakeSource([rep('d1', 'app'), rep('d2', 'admin'), rep('d3', 'app')]);
  const r = await importInbox({ source: src, root: web.root, appRoot: app.root });
  assert.deepEqual(r.created.map((c) => [c.docId, c.id]), [['d1', 'APP-001'], ['d2', 'DEM-001'], ['d3', 'APP-002']]);
  assert.ok(existsSync(join(app.root, F('APP-002'))));
  assert.ok(!existsSync(join(web.root, F('APP-001'))));
  assert.equal(inboxLines(app.root).length, 0);
  assert.equal(inboxLines(web.root).length, 0);
  assert.deepEqual(lintRepo(app.root, { siblings: new Map() }).errors, []);
  // značka ve zdroji spadla → příští běh nezaloží duplikát ani v jednom repu
  const src2 = fakeSource([rep('d1', 'app'), rep('d2', 'admin')]);
  const again = await importInbox({ source: src2, root: web.root, appRoot: app.root });
  assert.equal(again.created.length, 0);
  assert.equal(again.skipped.length, 2);
  assert.match(again.skipped[0].reason, /už importováno jako APP-001/);
  assert.equal(readdirSync(join(app.root, FINDINGS_DIR)).filter((n) => /^APP-\d{3}\.md$/.test(n)).length, 2);
});

test('import: APP repo není k dispozici → area app zůstane pending (nezaloží se ve DEM), ostatní se importují', async () => {
  const { web } = makePair();
  const src = fakeSource([rep('a1', 'app'), rep('w1', 'web')]);
  const r = await importInbox({ source: src, root: web.root, appRoot: null });
  assert.deepEqual(r.created.map((c) => c.id), ['DEM-001']);
  assert.equal(r.skipped.length, 1);
  assert.match(r.skipped[0].reason, /APP repa/);
  assert.equal(src.marked.has('a1'), false, 'zůstává pending');
  assert.equal(readdirSync(join(web.root, FINDINGS_DIR)).filter((n) => /^(DEM|APP)-\d{3}\.md$/.test(n)).length, 1);
});

test('import: APP repo se najde vedle (../demo-app) bez parametru; dry-run nezaloží nic', async () => {
  const { web, app } = makePair();
  const dry = await importInbox({ source: fakeSource([rep('x1', 'app')]), root: web.root, dryRun: true });
  assert.match(dry.created[0].id, /dry-run, APP/);
  assert.equal(readdirSync(join(app.root, FINDINGS_DIR)).filter((n) => /^APP-/.test(n)).length, 0);
  const real = await importInbox({ source: fakeSource([rep('x1', 'app')]), root: web.root });
  assert.equal(real.created[0].id, 'APP-001');
});

// ── verify ─────────────────────────────────────────────────────────────────

test('verify: APP-### je platné ID pro APP repo; DEM-### v APP repu ne; bez allowlistu se nespustí nic', async () => {
  const { verifyFinding } = await import('../verify.mjs');
  const { root, write } = makeAppRepo();
  write(F('APP-001'), appFinding('APP-001', { verify: '\n  command: "flutter test test/x_test.dart"\n  tests: []\n  fix_commit: abc1234\n  failed_at: null\n  passed_at: null\n  manual: null' }));
  await assert.rejects(() => verifyFinding(root, 'DEM-001', { log: () => {} }), /není ID ve tvaru APP-###/);
  await assert.rejects(() => verifyFinding(root, 'APP-001', { log: () => {} }), /není na seznamu povolených/);
});
