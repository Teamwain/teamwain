// Shared by the tests of the removal (T94h1, #921): sample projects in temporary folders and the installation into them.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MANIFEST_FILE, parseManifest } from '#core/init/manifest.mjs';
import { adoptPlan, applyAdopt } from '#core/setup/adopt.mjs';
import { listFiles } from '#core/template/adopt.mjs';
import { inspectFolder } from '../disk.mjs';
import { adoptAnswers } from '../plan.mjs';

const dirs = [];
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
export const put = (d, rel, text) => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), text); };
export const read = (d, rel) => readFileSync(join(d, rel), 'utf8');
export const project = (files = {}) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 't94h1-')));
  dirs.push(d);
  for (const [rel, data] of Object.entries(files)) put(d, rel, typeof data === 'string' ? data : JSON.stringify(data));
  return d;
};
/** `{ path: text }` of the whole project. */
export const tree = (d) => Object.fromEntries(listFiles(d).map((f) => [f, read(d, f)]));

export const SIMPLE = { 'package.json': { name: 'w', dependencies: { react: '1' }, scripts: { build: 'vite build', check: 'eslint', test: 'vitest' } }, 'package-lock.json': '{}', 'index.html': '', 'vercel.json': '{}' };
export const DATABASE = {
  'package.json': { name: 's', dependencies: { '@supabase/supabase-js': '2' }, scripts: { build: 'b', check: 'c', test: 't' } }, 'pnpm-lock.yaml': '', 'supabase/migrations/1.sql': '',
  'deploy/risk.json': '{"mine":1}', 'deploy/release-train.json': '{"mine":3}', '.claude/rules/brana-git.md': 'mine', '.github/dependabot.yml': 'mine',
};
export const MONOREPO = {
  'package.json': { name: 'root', private: true, workspaces: ['panel'], scripts: { test: 'node --test' } }, 'package-lock.json': '{}', 'panel/package.json': { name: 'panel', scripts: { build: 'vite build' } },
  'CLAUDE.md': 'mine', 'AGENTS.md': 'mine', 'docs/readme.md': 'mine', '.github/workflows/pr-tests.yml': 'on: pull_request\n', '.github/workflows/ship.yml': 'on: push\n',
};
export const SAMPLES = { SIMPLE, DATABASE, MONOREPO };
export const RULE = '.claude/rules/release-vlak.md';
export const WORKFLOW = '.github/workflows/teamwain-captain.yml';

/** The installation into an existing project, the only code that writes one today. `more` = further answers. @returns {string[]} paths it wrote */
export function install(d, more = {}) {
  const plan = adoptPlan({ root: d, a: { ...adoptAnswers({ report: inspectFolder(d), git: { repo: 'acme/app' }, answers: {} }), ...more } });
  assert.equal(plan.error, undefined);
  return applyAdopt(d, plan);
}
export const manifestOf = (d) => parseManifest(read(d, MANIFEST_FILE));
/** Rewrites the manifest: `change` gets the parsed JSON. */
export const patchManifest = (d, change) => { const m = JSON.parse(read(d, MANIFEST_FILE)); change(m); writeFileSync(join(d, MANIFEST_FILE), `${JSON.stringify(m, null, 2)}\n`); };
