// Synthetic project for the findings tests (ported from <upstream> scripts/findings/__tests__/helpers.mjs @ f10df66ff0732660f2eca10cd23e7910af356701).
// Synthetic on purpose: a test over real findings could be "fixed" by editing the data and stop proving the rule.
// The projects are copies of core/fixtures/project (acme/demo) with a ledger config; ledger prefix DEM, sibling ledger APP.

import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { FIXTURE_PROJECT, copyProject } from '#core/fixtures/project.mjs';
import { INBOX_MARKER } from '../lib/inbox.mjs';

export const FINDINGS_DIR = 'docs/ledgers/findings';
export const LEGACY_LEDGER = 'docs/ledgers/LEGACY_STATUS.md';
export const ALLOWLIST_FILE = `${FINDINGS_DIR}/verify-allowlist.json`;
export const FIXTURE_ALLOWLIST = join(FIXTURE_PROJECT, ALLOWLIST_FILE);

/** Ledger config of the main synthetic ledger (prefix DEM, sibling APP next to it). */
export const MAIN_CONFIG = {
  legacy_id_pattern: String.raw`FINDING-2609-[A-Z0-9]+(?:-[A-Z0-9]+)*|DEM-26\d\d-[A-Z0-9]+(?:-[A-Z0-9]+)*`,
  cross_repo_pattern: String.raw`FND-\d+|APP-\d{3,}`,
};

const teamwainConfig = (project, findings) => JSON.stringify({ schemaVersion: 1, project, trust: { actors: ['acme-owner'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' }, findings }, null, 2);
const inboxFile = (repo) => `---\ntype: ledger\nrepo: ${repo}\n---\n\n# INBOX\n\n${INBOX_MARKER}\n`;
const writerOf = (root) => (rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };

/** Main ledger (repo demo, prefix DEM) in a copy of the sample project; the legacy ledger and the allowlist are in place. */
export function makeRepo({ legacy = ['FINDING-2609-OLD-ONE', 'FINDING-2609-OLD-TWO'], siblings = { APP: '../demo-app' } } = {}) {
  const root = copyProject();
  const w = writerOf(root);
  w('teamwain.config.json', teamwainConfig({ repo: 'acme/demo', defaultBranch: 'main', timezone: 'UTC' }, { prefix: 'DEM', legacyLedger: LEGACY_LEDGER, siblings }));
  w(`${FINDINGS_DIR}/findings.config.json`, `${JSON.stringify({ ...MAIN_CONFIG, base_ref: 'origin/main' }, null, 2)}\n`);
  w(LEGACY_LEDGER, `# ledger\n\n${legacy.map((id) => `### ${id} — starý nález\n\ntext\n`).join('\n')}`);
  w(`${FINDINGS_DIR}/INBOX.md`, inboxFile('demo'));
  return { root, write: w };
}

/** Header of a finding — `over` overrides/adds lines; a value of `undefined` omits the line. */
export function finding(id, over = {}, body = 'Popis nálezu.\n') {
  const base = {
    type: 'ledger',
    repo: 'demo',
    id,
    title: '"Syntetický nález"',
    status: 'OPEN',
    area: 'backend',
    severity: 'P2',
    source: '"test"',
    related: '[]',
  };
  const all = { ...base, ...over };
  const lines = Object.entries(all).filter(([, v]) => v !== undefined).map(([k, v]) => (
    v.startsWith('\n') ? `${k}:${v}` : `${k}: ${v}`
  ));
  return `---\n${lines.join('\n')}\n---\n\n${body}`;
}

export const VERIFY_OK = '\n  command: "npx jest src/__tests__/x.test.ts"\n  failed_at: abc1234\n  passed_at: def5678\n  manual: null';
export const DEPLOYED_OK = '\n  cil: hosting\n  datum: 2026-09-23\n  kdo: vlastník';
export const MANUAL_OK = '\n  command: null\n  failed_at: null\n  passed_at: null\n  manual:\n    kdo: vlastník\n    kdy: 2026-09-23\n    na_cem: "iPhone 15, Safari"\n    artefakt: "docs/x.png"\n    proc_ne_test: "vizuální vada"';

// ── APP variant (the same tools for two ledgers) ──────────────────────────

export const APP_CONFIG = {
  repo: 'demo-app',
  legacy_ledger: LEGACY_LEDGER,
  prefix: 'APP',
  legacy_id_pattern: String.raw`FND-\d+|(?:BUG|SEC|KI|DOC|FINDING)-\d{4}-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*|KI-\d+|T\d-\d\d`,
  cross_repo_pattern: String.raw`DEM-\d{3}|DEM-26\d\d-[A-Z0-9]+(?:-[A-Z0-9]+)*`,
  siblings: { DEM: '../demo' },
  base_ref: 'origin/main',
};

/** Synthetic APP ledger: config only in the ledger file (no teamwain.config.json, as a sibling root without the factory). */
export function makeAppRepo({ legacy = ['FND-101', 'BUG-2609-OLD-ONE'], config = APP_CONFIG } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'c6-findings-app-'));
  const w = writerOf(root);
  w(LEGACY_LEDGER, `# ledger\n\n${legacy.map((id) => `### ${id} — starý nález\n\ntext\n`).join('\n')}`);
  w(`${FINDINGS_DIR}/findings.config.json`, `${JSON.stringify(config, null, 2)}\n`);
  w(`${FINDINGS_DIR}/INBOX.md`, inboxFile('demo-app'));
  return { root, write: w };
}

/** Header of an APP finding (like `finding`, with repo `demo-app`). */
export const appFinding = (id, over = {}, body) => finding(id, { repo: 'demo-app', ...over }, body);

/** Two ledgers side by side: `<tmp>/demo` (DEM, with the factory config) and `<tmp>/demo-app` (APP). */
export function makePair() {
  const parent = mkdtempSync(join(tmpdir(), 'c6-findings-pair-'));
  const mk = (name, build) => {
    const root = join(parent, name);
    mkdirSync(root, { recursive: true });
    build(writerOf(root), root);
    return { root, write: writerOf(root) };
  };
  const web = mk('demo', (w, root) => {
    w('teamwain.config.json', teamwainConfig({ repo: 'acme/demo', defaultBranch: 'main', timezone: 'UTC' }, { prefix: 'DEM', legacyLedger: LEGACY_LEDGER, siblings: { APP: '../demo-app' } }));
    w(`${FINDINGS_DIR}/findings.config.json`, `${JSON.stringify({ ...MAIN_CONFIG, base_ref: 'origin/main' }, null, 2)}\n`);
    w(LEGACY_LEDGER, '# ledger\n\n### FINDING-2609-OLD-ONE — starý nález\n\ntext\n');
    mkdirSync(dirname(join(root, ALLOWLIST_FILE)), { recursive: true });
    copyFileSync(FIXTURE_ALLOWLIST, join(root, ALLOWLIST_FILE));
    w(`${FINDINGS_DIR}/INBOX.md`, inboxFile('demo'));
  });
  const app = mk('demo-app', (w) => {
    w(LEGACY_LEDGER, '# ledger\n\n### FND-101 — starý nález\n\ntext\n');
    w(`${FINDINGS_DIR}/findings.config.json`, `${JSON.stringify(APP_CONFIG, null, 2)}\n`);
    w(`${FINDINGS_DIR}/INBOX.md`, inboxFile('demo-app'));
  });
  return { parent, web, app };
}
