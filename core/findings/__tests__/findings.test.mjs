// New tests of the findings port: generic defaults, siblings and the project root from configuration (not from the code location).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyProject } from '#core/fixtures/project.mjs';
import { addFinding } from '../add.mjs';
import { lintRepo, loadSiblings } from '../lint.mjs';
import { siblingStatuses } from '../status.mjs';
import { repoConfig, loadAllowlist, loadFindings, loadLegacyIds } from '../lib/model.mjs';
import { importInbox } from '../import-inbox.mjs';
import { FINDINGS_DIR, finding } from './helpers.mjs';

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'bin');
const fields = { title: 'Tlačítko nic nedělá', area: 'admin', severity: 'P2', source: 'chat' };
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT_|TEAMWAIN_|GITHUB_WORKSPACE)/.test(k)));
const run = (script, args, env = {}) => execFileSync(process.execPath, [join(BIN, script), ...args], { encoding: 'utf8', env: { ...cleanEnv(), ...env }, cwd: tmpdir() });

test('default: project without `findings` in the config → generic ledger (docs/ledgers/findings, prefix FND, no PM names)', () => {
  const root = copyProject(); // fixture teamwain.config.json has no `findings` block
  const cfg = repoConfig(root);
  assert.equal(cfg.dir, 'docs/ledgers/findings');
  assert.equal(cfg.prefix, 'FND');
  assert.equal(cfg.repo, 'demo'); // project.repo acme/demo
  assert.equal(cfg.baseRef, 'origin/main'); // project.defaultBranch
  assert.deepEqual(cfg.siblings, {});
  assert.equal(cfg.legacyLedger, null);
  assert.equal(cfg.allowlistFile, 'docs/ledgers/findings/verify-allowlist.json');
  assert.equal(cfg.legacyRe.test('FINDING-2609-X'), false, 'no legacy ids by default');
  assert.equal(cfg.crossRe.test('APP-001'), false, 'no cross-ledger links by default');
  assert.deepEqual(loadLegacyIds(root), new Set());
  assert.ok(loadAllowlist(root).length > 0, 'fixture ships an allowlist at the default location');
  const r = addFinding(root, fields, { date: '2026-10-27' });
  assert.equal(r.id, 'FND-001');
  assert.equal(r.file, 'docs/ledgers/findings/FND-001.md');
  assert.match(readFileSync(join(root, r.file), 'utf8'), /^repo: demo$/m);
  assert.deepEqual(lintRepo(root, {}).errors, []);
});

test('config: teamwain.config.json `findings` (dir, prefix) is honoured; findings.config.json wins per key', () => {
  const root = copyProject();
  const cfgPath = join(root, 'teamwain.config.json');
  const base = JSON.parse(readFileSync(cfgPath, 'utf8'));
  writeFileSync(cfgPath, JSON.stringify({ ...base, findings: { dir: 'ledger/nalezy', prefix: 'ACM', legacyLedger: 'ledger/old.md' } }));
  mkdirSync(join(root, 'ledger/nalezy'), { recursive: true });
  assert.equal(addFinding(root, fields).id, 'ACM-001');
  assert.equal(repoConfig(root).legacyLedger, 'ledger/old.md');
  writeFileSync(join(root, 'ledger/nalezy/findings.config.json'), JSON.stringify({ prefix: 'LOC', repo: 'jine' }));
  const cfg = repoConfig(root);
  assert.equal(cfg.prefix, 'LOC', 'the ledger-local file has precedence over teamwain.config.json');
  assert.equal(cfg.repo, 'jine');
  assert.equal(cfg.dir, 'ledger/nalezy', 'dir comes only from teamwain.config.json');
});

test('config: invalid `findings` block in teamwain.config.json is rejected by the schema', () => {
  const root = copyProject();
  const cfgPath = join(root, 'teamwain.config.json');
  const base = JSON.parse(readFileSync(cfgPath, 'utf8'));
  for (const findings of [{ prefix: 'lower' }, { dir: '../out' }, { nope: 1 }]) {
    writeFileSync(cfgPath, JSON.stringify({ ...base, findings }));
    assert.throws(() => repoConfig(root), /Invalid teamwain\.config\.json/, JSON.stringify(findings));
  }
});

test('siblings: only from the config; the default has none, a configured sibling is read and linked', () => {
  const parent = mkdtempSync(join(tmpdir(), 'findings-sib-'));
  const mk = (name, siblings) => {
    const root = join(parent, name);
    mkdirSync(join(root, FINDINGS_DIR), { recursive: true });
    writeFileSync(join(root, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: `acme/${name}` }, findings: { prefix: name === 'one' ? 'ONE' : 'TWO', ...(siblings ? { siblings } : {}) } }));
    return root;
  };
  const alone = mk('one');
  assert.deepEqual(siblingStatuses(alone), []);
  const one = mk('one2', { TWO: '../two' });
  const two = mk('two');
  writeFileSync(join(two, FINDINGS_DIR, 'TWO-001.md'), finding('TWO-001', { repo: 'two' }));
  const [st] = siblingStatuses(one);
  assert.equal(st.available, true);
  assert.equal(st.repo, 'two (TWO)');
  assert.deepEqual(st.items.map((i) => i.id), ['TWO-001']);
  const cfg = repoConfig(one);
  assert.ok(cfg.crossRe.test('TWO-001'), 'cross-ledger pattern is derived from the sibling prefixes');
  assert.ok(loadSiblings(one, cfg).get('TWO').ids.has('TWO-001'));
  writeFileSync(join(one, FINDINGS_DIR, 'ONE2-001.md'), 'x');
  assert.deepEqual(loadFindings(one), [], 'only files of the own prefix are findings');
});

test('CLI: project outside the code tree via TEAMWAIN_PROJECT_ROOT (add → status → lint)', () => {
  const root = copyProject();
  const env = { TEAMWAIN_PROJECT_ROOT: root };
  assert.match(run('add.mjs', ['--title', 'Z mimo stromu', '--area', 'web', '--severity', 'P1', '--source', 'test'], env), /FND-001 založen/);
  assert.match(readFileSync(join(root, FINDINGS_DIR, 'FND-001.md'), 'utf8'), /^title: .*Z mimo stromu/m);
  const status = JSON.parse(run('status.mjs', ['--json'], env));
  assert.equal(status.repos[0].items[0].id, 'FND-001');
  assert.match(run('lint.mjs', [], env), /findings:lint \(FND\) — 1 nálezů/);
});

test('CLI: lint exits 2 (not 1) when the lint itself cannot run — project without teamwain config', () => {
  const empty = mkdtempSync(join(tmpdir(), 'findings-noproj-'));
  assert.throws(() => run('lint.mjs', ['--root', empty]), (e) => e.status === 2 && /selhal/.test(e.stderr));
});

test('import-inbox: sibling APP comes only from the config; none configured → area app stays pending', async () => {
  const root = copyProject();
  const marked = [];
  const source = {
    async listPending() { return [{ docId: 'a1', title: 'Pád aplikace', area: 'app', createdAt: '2026-10-27T10:00:00Z' }]; },
    async markImported(docId) { marked.push(docId); },
  };
  const r = await importInbox({ source, root });
  assert.deepEqual(r.created, []);
  assert.match(r.skipped[0].reason, /APP/);
  assert.deepEqual(marked, []);
});
