#!/usr/bin/env node
// scripts/wizard/public-check.mjs — T88n (#1061): before a deploy, the files of the Worker and of the wizard page must be the ones of the public repo in the tag of the released version.
//   node scripts/wizard/public-check.mjs     (env: DEPLOY_COMMIT, optional UNPUBLISHED_REASON; writes BUILD_* into GITHUB_ENV for deploy-config.mjs)
// Runs on the clean checkout, before wrangler.toml is filled: both sides then hold the SET_ placeholders, so a setting is never a difference.
// It compares git blob ids, so it never has the content of a differing file in hand and prints names only. A tag that cannot be read = stop, never "fine".
// An urgent fix goes out with a written reason: also while GitHub is down, but GET /api/version then says `public: false`.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { cleanGitEnv } from '../../core/findings/lib/clean-git-env.mjs';
import { isDirectRun } from '../release/direct-run.mjs';
import { PUBLIC_REPO } from '../release/repos.mjs';
import { readerFiles } from './file-page.mjs';
import { BRAND_DIR, WIZARD_DIR, siteFiles } from './stage.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
const inRepo = (abs) => relative(ROOT, abs).split(sep).join('/');
/** Compared whole, so an extra file counts too. */
export const DEPLOYED_DIRS = Object.freeze(['worker', inRepo(WIZARD_DIR), inRepo(BRAND_DIR), 'deploy/start']);
/** What the workflow runs to put the page together (with everything they import). */
const PAGE_SCRIPTS = Object.freeze(['scripts/wizard/stage.mjs', 'deploy/start/headers.mjs']);
/** What is never deployed. Everything else counts, also a file nobody expects (wrangler prefers a wrangler.json to our wrangler.toml). */
export const NOT_DEPLOYED = Object.freeze(['worker/README.md', 'worker/github-app.json', 'worker/test/', 'worker/node_modules/']);
export const MIN_REASON = 10;
const GIT_TIMEOUT_MS = 60000;
const isDeployed = (path) => !NOT_DEPLOYED.some((p) => (p.endsWith('/') ? path.startsWith(p) : path === p));

/** The scripts and the repository files they import. @throws on a package or an alias: it could not be compared */
function withImports(files) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, spec] of readFileSync(join(ROOT, file), 'utf8').matchAll(/^(?:import|export)\b(?:[^;'"]*\bfrom)?\s*['"]([^'"\n]+)['"]/gm)) {
      if (spec.startsWith('node:')) continue;
      if (!/^\.{1,2}\//.test(spec)) throw new Error(`${file}: cannot follow the import of ${spec}`);
      visit(inRepo(resolve(ROOT, dirname(file), spec)));
    }
  };
  files.forEach(visit);
  return [...seen];
}

/** @returns {string[]} what is compared: whole directories and single files from elsewhere. The files of the page come from stage.mjs, there is no second list. */
export function comparedPaths() {
  const files = [...siteFiles().map(([from]) => inRepo(from)), ...readerFiles(), ...withImports(PAGE_SCRIPTS)];
  return [...DEPLOYED_DIRS, ...new Set(files.filter((f) => !DEPLOYED_DIRS.some((d) => f.startsWith(`${d}/`))))];
}

/** @returns {Map<string, string>} path -> git blob id of the files on disk; a link or another special file gets its own mark, so it always differs. */
export function localFiles(root) {
  const out = new Map();
  const add = (path) => {
    const entry = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!entry) return; // `differences` reports it as missing
    if (entry.isDirectory()) { if (isDeployed(`${path}/`)) for (const name of readdirSync(join(root, path))) add(`${path}/${name}`); return; }
    if (!isDeployed(path)) return;
    if (!entry.isFile()) { out.set(path, 'not a regular file'); return; }
    const body = readFileSync(join(root, path));
    out.set(path, createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex'));
  };
  comparedPaths().forEach(add);
  return out;
}

/** The same for a tag of the public repo, read with git and without any token. @throws when the tag or GitHub does not answer */
export function publicFiles(tag, url = `https://github.com/${PUBLIC_REPO}.git`) {
  const dir = mkdtempSync(join(tmpdir(), 'public-check-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: GIT_TIMEOUT_MS, env: { ...cleanGitEnv(), GIT_TERMINAL_PROMPT: '0' } });
  try {
    git('init', '-q');
    git('fetch', '-q', '--depth', '1', url, `refs/tags/${tag}`);
    const lines = git('ls-tree', '-r', '-z', 'FETCH_HEAD', '--', ...comparedPaths()).split('\0').filter(Boolean);
    return new Map(lines.map((l) => { const [head, path] = l.split('\t'); return [path, head.split(' ')[2]]; }).filter(([path]) => isDeployed(path)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** @returns {string[]} one line per file that is changed, extra or missing (names only) */
export function differences(local, released) {
  return [...new Set([...local.keys(), ...released.keys()])].sort().flatMap((path) => {
    if (!released.has(path)) return [`not public: ${path}`];
    if (!local.has(path)) return [`missing here: ${path}`];
    return local.get(path) === released.get(path) ? [] : [`changed: ${path}`];
  });
}

/** @returns {{ ok: boolean, isPublic: boolean, lines: string[] }} `readPublic(tag)` is injected in tests */
export function decide({ root, version, reason = '', readPublic = publicFiles }) {
  const why = reason.replace(/[\s\p{C}]+/gu, ' ').trim(); // one line: a reason cannot start a workflow command
  if (why && why.length < MIN_REASON) return { ok: false, isPublic: false, lines: [`the reason for deploying unpublished code needs at least ${MIN_REASON} characters`] };
  const tag = `v${version}`;
  let lines;
  try {
    const released = readPublic(tag);
    lines = released.size ? differences(localFiles(root), released) : [`${tag} of ${PUBLIC_REPO} has no file to compare`];
  } catch { lines = [`${tag} of ${PUBLIC_REPO} cannot be read: it is not released yet, or GitHub does not answer`]; }
  if (why) return { ok: true, isPublic: false, lines: [...lines, `Deployed without the check of public code. Reason: ${why}`] };
  return { ok: !lines.length, isPublic: !lines.length, lines };
}

/** @returns {number} the exit code; `readPublic` is injected in tests */
export function main(env = process.env, readPublic = publicFiles) {
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const { ok, isPublic, lines } = decide({ root: ROOT, version, reason: env.UNPUBLISHED_REASON, readPublic });
  for (const l of lines) console.log(l);
  if (env.GITHUB_STEP_SUMMARY && lines.length) appendFileSync(env.GITHUB_STEP_SUMMARY, `${lines.map((l) => `    ${l}`).join('\n')}\n\n`);
  if (!ok) { console.error(`::error::Not deployed: the code is not the public v${version}. Release it first, or run again with a reason (unpublished_reason).`); return 1; }
  if (env.GITHUB_ENV) appendFileSync(env.GITHUB_ENV, `BUILD_VERSION=${version}\nBUILD_COMMIT=${env.DEPLOY_COMMIT}\nBUILD_PUBLIC=${isPublic}\n`);
  console.log(isPublic ? `The Worker and the wizard page are the public v${version}` : 'GET /api/version will say public: false');
  return 0;
}

if (isDirectRun(import.meta.url)) process.exitCode = main();
