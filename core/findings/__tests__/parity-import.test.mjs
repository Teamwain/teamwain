// Parity port of upstream findings/__tests__/scripts.test.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (synthetic ledgers: prefix DEM, repo demo; see helpers.mjs).
// Skripty evidence nálezů (C6, D98): add, verify, status, import-inbox.
// node --test na syntetice v tmp — skutečný repo se nemění.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addFinding, createExclusive } from '../add.mjs';
import { verifyFinding, classify, stripAnsi, applyResult, linkNodeModules } from '../verify.mjs';
import { repoStatus, appStatus } from '../status.mjs';
import { importInbox } from '../import-inbox.mjs';
import { lintRepo } from '../lint.mjs';
import { loadAllowlist, matchAllowlist } from '../lib/model.mjs';
import { splitFinding } from '../lib/yaml.mjs';
import { makeRepo, finding } from './helpers.mjs';
import { FINDINGS_DIR } from './helpers.mjs';
import { cleanGitEnv } from '../lib/clean-git-env.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ADD = resolve(HERE, '..', 'bin', 'add.mjs');
const F = (id) => `${FINDINGS_DIR}/${id}.md`;
const fields = { title: 'Tlačítko nic nedělá', area: 'admin', severity: 'P2', source: 'chat 23. 9.' };

// ── import-inbox (náhrada Firestore; C6 server, D101 d) ─────────────────────

function fakeSource(docs) {
  const marked = new Map();
  return {
    marked,
    async listPending() { return docs.filter((d) => !marked.has(d.docId)); },
    async markImported(docId, info) { marked.set(docId, info.id); },
  };
}

test('import-inbox: hlášení → INBOX soubory, označená; druhý běh nic nezaloží', async () => {
  const { root } = makeRepo();
  const src = fakeSource([
    { docId: 'abc', title: 'Graf je prázdný', area: 'admin', actionId: 'act1', reporterType: 'human', createdAt: '2026-09-23T10:00:00Z' },
    { docId: 'def', title: 'Překlep na webu', area: 'web', severity: 'P3', actionId: 'act2', reporterType: 'agent', body: 'kroky 1, 2', createdAt: '2026-09-23T11:00:00Z' },
  ]);
  const r1 = await importInbox({ source: src, root });
  assert.deepEqual(r1.created.map((c) => c.id), ['DEM-001', 'DEM-002']);
  assert.equal(src.marked.get('abc'), 'DEM-001');
  const r2 = await importInbox({ source: src, root });
  assert.equal(r2.created.length, 0);
  assert.deepEqual(lintRepo(root, {}).errors, []);
});

test('import-inbox: soubor vznikl, ale značka ve zdroji selhala → příští běh nezaloží duplikát', async () => {
  const { root } = makeRepo();
  const docs = [{ docId: 'x1', title: 'Něco', area: 'backend', actionId: 'a1', createdAt: '2026-09-23T00:00:00Z' }];
  const failing = { async listPending() { return docs; }, async markImported() { throw new Error('síť'); } };
  await assert.rejects(importInbox({ source: failing, root }), /síť/);
  assert.ok(existsSync(join(root, F('DEM-001'))));
  const src = fakeSource(docs);
  const r = await importInbox({ source: src, root });
  assert.equal(r.created.length, 0);
  assert.equal(r.skipped[0].reason, 'už importováno jako DEM-001');
  assert.equal(src.marked.get('x1'), 'DEM-001');
});

test('import-inbox: nález nese odkaz na audit, ne reportéra; závažnost výchozí P2', async () => {
  const { root } = makeRepo();
  const src = fakeSource([{ docId: 'q1', title: 'Chyba v grafu', area: 'admin', actionId: 'actQ', reporterType: 'human', body: 'kroky', createdAt: '2026-09-25T08:00:00Z' }]);
  await importInbox({ source: src, root });
  const text = readFileSync(join(root, F('DEM-001')), 'utf8');
  assert.match(text, /source: "admin:q1"/);
  assert.match(text, /severity: P2/);
  assert.match(text, /Nahlášeno z adminu \(člověk\) 2026-09-25T08:00:00Z, audit `actQ`\.\n\nkroky/);
  assert.doesNotMatch(text, /reportedBy|Nahlásil/);
});

test('import-inbox: hlášení s e-mailem nebo telefonem se nepřevezme a zůstane pending', async () => {
  const { root } = makeRepo();
  const src = fakeSource([
    { docId: 'p1', title: 'Napiš na jan@example.com', area: 'web', createdAt: '2026-09-25T08:00:00Z' },
    { docId: 'p2', title: 'Volání', area: 'web', body: 'tel. 777 123 456', createdAt: '2026-09-25T08:01:00Z' },
    { docId: 'p3', title: 'V pořádku', area: 'web', createdAt: '2026-09-25T08:02:00Z' },
  ]);
  const r = await importInbox({ source: src, root });
  assert.deepEqual(r.created.map((c) => c.docId), ['p3']);
  assert.deepEqual(r.skipped.map((x) => [x.docId, /osobní údaj \((e-mail|telefon)\)/.exec(x.reason)?.[1]]), [['p1', 'e-mail'], ['p2', 'telefon']]);
  assert.equal(src.marked.has('p1'), false);
  assert.equal(src.marked.has('p2'), false);
});

test('import-inbox: dry-run nic nezaloží ani neoznačí', async () => {
  const { root } = makeRepo();
  const src = fakeSource([{ docId: 'd1', title: 'Něco', area: 'web', createdAt: '2026-09-25T08:00:00Z' }]);
  const r = await importInbox({ source: src, root, dryRun: true });
  assert.equal(r.created.length, 1);
  assert.equal(existsSync(join(root, F('DEM-001'))), false);
  assert.equal(src.marked.size, 0);
});

test('import-inbox: zdroj bez rozhraní → chyba', async () => {
  await assert.rejects(importInbox({ source: {}, root: makeRepo().root }), /listPending/);
});

// ── DEM-090: symlink node_modules na Windows ───────────────────────────────

const eperm = () => Object.assign(new Error('EPERM: operation not permitted, symlink'), { code: 'EPERM' });

test('linkNodeModules: symlink projde → žádný fallback', () => {
  const calls = [];
  linkNodeModules('/a', '/b', (...a) => { calls.push(a); });
  assert.deepEqual(calls, [['/a', '/b', 'dir']]);
});

test('linkNodeModules: EPERM u symlinku → zkusí junction', () => {
  const calls = [];
  linkNodeModules('/a', '/b', (src, dst, type) => { calls.push(type); if (type === 'dir') throw eperm(); });
  assert.deepEqual(calls, ['dir', 'junction']);
});

test('linkNodeModules: selže i junction → srozumitelná chyba s radou', () => {
  assert.throws(() => linkNodeModules('/a', '/b', () => { throw eperm(); }), /Developer Mode/);
});

test('linkNodeModules: jiná chyba než EPERM/EACCES se nepřekrývá fallbackem', () => {
  const calls = [];
  const enoent = Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  assert.throws(() => linkNodeModules('/a', '/b', (s, d, t) => { calls.push(t); throw enoent; }), /ENOENT/);
  assert.deepEqual(calls, ['dir']);
});
