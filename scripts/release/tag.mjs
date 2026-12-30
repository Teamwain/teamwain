// scripts/release/tag.mjs — prints the plan and the commands to release a teamwain version (T9a, issue #233). It only READS (git, `gh api` GET) and pushes/creates nothing.
//   node scripts/release/tag.mjs [--version X.Y.Z] [--sha <commit>] [--notes <file>] [--lang cs|en]      (default version = package.json, default commit = origin/main)
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isDirectRun } from './direct-run.mjs';
import { releasePlan } from './plan.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 }).trim();
const tryRun = (cmd, args) => { try { return run(cmd, args); } catch { return null; } };

/** Workflows and composite actions that call teamwain itself (the `@v<major>` placeholders the snapshot pins). */
function selfFiles() {
  const out = {};
  const walk = (dir) => { for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) { const p = `${dir}/${e.name}`; if (e.isDirectory()) walk(p); else if (/\.ya?ml$/.test(e.name)) out[p] = readFileSync(join(ROOT, p), 'utf8'); } };
  for (const d of ['.github/workflows', 'actions']) walk(d);
  return out;
}

/** Check runs of the commit (read-only `gh api`); anything unreadable or unfinished is `unknown`, never green. */
export function stateOfRuns(conclusions) {
  if (!conclusions.length) return { state: 'unknown', detail: 'no check runs' };
  const bad = conclusions.filter((c) => ['failure', 'cancelled', 'timed_out', 'action_required'].includes(c));
  if (bad.length) return { state: 'red', detail: [...new Set(bad)].join(', ') };
  return conclusions.every((c) => ['success', 'skipped', 'neutral'].includes(c)) ? { state: 'green' } : { state: 'unknown', detail: 'checks not finished' };
}
/** T11r (#1190): the jobs of release.yml are check runs of the head of main too; the release that is running (or an earlier refused one) says nothing about the commit. */
export const RELEASE_CHECKS = Object.freeze(['Release: prepare', 'Release: publish']);
export const conclusionsOf = (runs) => runs.filter((r) => !RELEASE_CHECKS.includes(r.name)).map((r) => r.conclusion ?? 'pending');
/** `owner/name` of the `origin` remote (https or ssh form), or null. */
export const repoOfRemote = (url) => /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(url ?? '')?.[1] ?? null;
function mainState(sha) {
  const repo = repoOfRemote(tryRun('git', ['remote', 'get-url', 'origin']));
  if (!repo) return { state: 'unknown', detail: 'origin is not a GitHub remote' };
  const out = tryRun('gh', ['api', `repos/${repo}/commits/${sha}/check-runs?per_page=100`, '--jq', '[.check_runs[] | { name, conclusion }]']);
  return out === null ? { state: 'unknown', detail: 'gh api failed' } : stateOfRuns(conclusionsOf(JSON.parse(out)));
}

const tryRead = (p) => { try { return readFileSync(resolve(p), 'utf8'); } catch { return undefined; } };

export function main(argv = process.argv.slice(2), log = console.log) {
  const { values } = parseArgs({ args: argv, options: { version: { type: 'string' }, sha: { type: 'string' }, notes: { type: 'string' }, lang: { type: 'string', default: 'en' } } });
  const packageVersion = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
  const sha = values.sha ?? tryRun('git', ['rev-parse', 'origin/main']) ?? undefined;
  const existingTags = (tryRun('git', ['tag', '--list']) ?? '').split('\n').filter(Boolean);
  const notes = values.notes ? tryRead(values.notes) : undefined;
  const plan = releasePlan({ version: values.version ?? packageVersion, sha, files: selfFiles(), packageVersion, main: sha ? mainState(sha) : { state: 'unknown', detail: 'no commit' }, existingTags, notes, changelog: tryRead(join(ROOT, 'CHANGELOG.md')), lang: values.lang });
  for (const l of plan.lines) log(l);
  return plan.ok ? 0 : 1;
}

if (isDirectRun(import.meta.url)) process.exitCode = main();
