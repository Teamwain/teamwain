// scripts/release/publish-public.mjs — T11a (issue #262): a clean, history-free snapshot of a teamwain release for the PUBLIC repo.
//   node scripts/release/publish-public.mjs --tag vX.Y.Z --out <dir> --notes <file> [--from <commit>] [--repo owner/name] [--dry-run] [--verify] [--skip-live-test <reason>]
// It builds the snapshot (one commit "teamwain vX.Y.Z" + the tag vX.Y.Z) and PRINTS the push / release commands. It never pushes, never creates a repo or a Release.
// Mandatory checks first (any finding = exit 1, output has places only, never values): secret scan, forbidden text, no import/, coupling gate, the "Pro uživatele" section,
// T24a (#565): every self reference `@v<major>` becomes `@vX.Y.Z` in the snapshot (scripts/release/pin.mjs); a moving one left = exit 1.
// T88o (#1062): the list of components (SBOM, scripts/release/sbom.mjs) is written next to the snapshot and attached to the Release; without it there is no release.
// T22b (#442): a green live test (e2e-live.yml, all profiles) of this commit; `--skip-live-test <reason>` is the emergency exit and the reason goes into the release notes.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { checkRunners, formatViolation, loadAllow } from '#core/gate/runner-guard.mjs';
import { scanTree, formatFindings } from '#core/security/secret-scan.mjs';
import { TEAMWAIN_FIXTURES } from '#core/security/secrets.mjs';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { isDirectRun } from './direct-run.mjs';
import { hasUserSection, liveGateProblems, notesWithSkip, skipReason, tagsOf, LIVE_WORKFLOW } from './plan.mjs';
import { DEV_REPO, PUBLIC_REPO, wizardUrlOf } from './repos.mjs';
import { PUBLIC_BLOCKS_FILE, keepPublicBlocks, namesOfClosed, publicBlockProblems } from './public-blocks.mjs';
import { pinTree, selfTexts, unpinnedRefs } from './pin.mjs';
import { buildSbom, sbomName, sbomProblems } from './sbom.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
export { PUBLIC_REPO };
/** Text that must not appear in a public snapshot (names of the private upstream project). */
export const FORBIDDEN_TEXT = /partner-?mood/i;
/** Files that may name the origin (attribution). Empty on purpose: the snapshot names it nowhere; Filip decides about additions. */
export const ALLOWED_ORIGIN_FILES = [];
/** Development material left out of the public snapshot (one source of truth, read from the exported tree). */
export const EXCLUDE_FILE = 'scripts/release/publish-exclude.txt';
export const COMMIT_AUTHOR = { name: 'teamwain', email: 'teamwain@users.noreply.github.com' };
/** No exceptions: the two synthetic redaction probes of the deploy adapter tests are generated at run time since T24e (#569), so the snapshot carries no token-looking literal. A new entry is a decision. */
export const SECRET_ALLOWLIST = [];
const MAX_TEXT_BYTES = 2 * 1024 * 1024;

const git = (cwd, args, env = {}) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...cleanGitEnv(), ...env }, timeout: 60000 }).trim();

function walk(dir, base = dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git' && dir === base) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out); else out.push(relative(base, p).split('\\').join('/'));
  }
  return out.sort();
}

/** Findings = places only: `file` or `file:line`. A file that names the origin outside the allowed list is a finding, also by its path. */
export function forbiddenTextFindings(dir, allowed = ALLOWED_ORIGIN_FILES) {
  const out = [];
  for (const file of walk(dir)) {
    if (allowed.includes(file)) continue;
    if (FORBIDDEN_TEXT.test(file)) out.push(file);
    const abs = join(dir, file);
    if (statSync(abs).size > MAX_TEXT_BYTES) continue;
    const lines = readFileSync(abs, 'latin1').split('\n');
    lines.forEach((l, i) => { if (FORBIDDEN_TEXT.test(l)) out.push(`${file}:${i + 1}`); });
  }
  return out;
}

/** Parses the exclude list into RegExps over relative paths. */
export function excludePatterns(text) {
  return text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((p) => {
    const body = p.replace(/\/$/, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*');
    return new RegExp(`^${body}${p.endsWith('/') ? '(/.*)?' : ''}$`);
  });
}

/** Deletes the excluded files from the snapshot dir (and empty directories left behind); returns the removed paths. */
export function applyExcludes(dir, text = existsSync(join(dir, EXCLUDE_FILE)) ? readFileSync(join(dir, EXCLUDE_FILE), 'utf8') : '') {
  const pats = excludePatterns(text);
  const removed = walk(dir).filter((f) => pats.some((re) => re.test(f)));
  for (const f of removed) rmSync(join(dir, f), { force: true });
  const prune = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) if (e.isDirectory() && e.name !== '.git') { prune(join(d, e.name)); if (!readdirSync(join(d, e.name)).length) rmSync(join(d, e.name), { recursive: true }); } };
  prune(dir);
  return removed;
}

const RUNNER_ALLOW = 'core/gate/runner-allow.json';
/** The list of jobs allowed on a GitHub-hosted runner keeps only the workflows that are in the snapshot; with the others the CI of the public repository is red for everybody who looks at it. @returns {number} left out */
export function dropGoneJobs(dir) {
  const file = join(dir, RUNNER_ALLOW);
  if (!existsSync(file)) return 0;
  const all = loadAllow(file), kept = all.filter((e) => existsSync(join(dir, e.job.split('#')[0])));
  if (kept.length < all.length) writeFileSync(file, `[\n${kept.map((e) => `  { "job": ${JSON.stringify(e.job)}, "reason": ${JSON.stringify(e.reason)} }`).join(',\n')}\n]\n`);
  return all.length - kept.length;
}

/** `--verify`: the snapshot must install and pass its own tests (some of them need a git work tree, so it is one while the tests run).
 *  `steps` is injectable for tests. node_modules and the temporary .git are removed afterwards, so they never reach the published tree. @returns {string[]} problems */
export function verifySnapshot(dir, steps = [['npm', ['ci']], ['npm', ['test']]]) {
  const hadGit = existsSync(join(dir, '.git'));
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024, timeout: 30 * 60 * 1000, env: cleanGitEnv() });
  try {
    if (!hadGit) { git(dir, ['init', '-q', '-b', 'main']); const who = { GIT_AUTHOR_NAME: 'verify', GIT_AUTHOR_EMAIL: 'v@v', GIT_COMMITTER_NAME: 'verify', GIT_COMMITTER_EMAIL: 'v@v' }; git(dir, ['add', '-A']); git(dir, ['-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'verify'], who); }
    for (const [cmd, args] of steps) {
      try { run(cmd, args); } catch (e) {
        return [`verify: \`${cmd} ${args.join(' ')}\` failed in the snapshot (exit ${e.status ?? 'timeout'})\n${String(e.stdout ?? '').split('\n').filter((l) => /^(not ok|# (fail|pass))/.test(l)).slice(0, 20).join('\n')}`];
      }
    }
    return [];
  } finally {
    rmSync(join(dir, 'node_modules'), { recursive: true, force: true });
    if (!hadGit) rmSync(join(dir, '.git'), { recursive: true, force: true });
  }
}

/** `coupling-check` commands of the repo's own CI (one source of truth), as argument lists. */
export function couplingCommands(dir) {
  const ci = join(dir, '.github/workflows/ci.yml');
  if (!existsSync(ci)) return [];
  return readFileSync(ci, 'utf8').split('\n').map((l) => /run:\s*node\s+(scripts\/coupling\/coupling-check\.mjs\s.*)$/.exec(l)?.[1]?.trim().split(/\s+/)).filter(Boolean);
}

/** @returns {string[]} problems (empty = the snapshot may be published). `closed` = the building blocks that were left out (keepPublicBlocks), nothing may name them; `skip` is for tests only; `tag` = the snapshot must be pinned to it (T24a). */
export function runChecks(dir, { skip = [], tag, closed } = {}) {
  const problems = [];
  if (!closed && existsSync(join(dir, 'templates', 'blocks'))) problems.push('nobody said which building blocks were left out, so their names cannot be looked for');
  if (tag) { const bad = unpinnedRefs(selfTexts(dir), tag); if (bad.length) problems.push(`${bad.length} self references not pinned to ${tag} (moving refs run code outside the release)\n${bad.slice(0, 20).map((b) => `  ${b}`).join('\n')}`); }
  problems.push(...publicBlockProblems(dir));
  const named = namesOfClosed(walk(dir).map((path) => ({ path, text: statSync(join(dir, path)).size <= MAX_TEXT_BYTES ? readFileSync(join(dir, path), 'latin1') : '' })), closed ?? []);
  if (named.length) problems.push(`building blocks that are not public are named in: ${named.join(', ')}`);
  if (existsSync(join(dir, 'import'))) problems.push('import/ is present in the snapshot');
  if (!skip.includes('secrets')) {
    const { findings, files, unused } = scanTree(dir, SECRET_ALLOWLIST.filter((a) => existsSync(join(dir, a.file))), TEAMWAIN_FIXTURES);
    if (unused.length) problems.push(`secret allowlist entry relieved nothing: ${unused.join(', ')}`);
    if (files === 0) problems.push('secret scan read no file');
    if (findings.length) problems.push(`secret scan: ${findings.length} suspected keys (values not printed)\n${formatFindings(findings)}`);
  }
  const allow = existsSync(join(dir, RUNNER_ALLOW)) ? loadAllow(join(dir, RUNNER_ALLOW)) : []; // T148: no list = nothing is allowed
  problems.push(...checkRunners(dir, allow).violations.map(formatViolation));
  const bad = forbiddenTextFindings(dir);
  if (bad.length) problems.push(`forbidden text (names of the private upstream) outside ${ALLOWED_ORIGIN_FILES.join(', ')}: ${bad.length} places\n${bad.map((b) => `  ${b}`).join('\n')}`);
  if (!skip.includes('coupling')) {
    const cmds = couplingCommands(dir);
    if (!cmds.length) problems.push('no coupling-check command found in .github/workflows/ci.yml (the gate cannot run)');
    for (const args of cmds) {
      try { execFileSync('node', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 }); } catch { problems.push(`coupling-check failed: ${args.slice(1).join(' ')}`); }
    }
  }
  return problems;
}

/** Extracts the tracked files of `ref` into the new/empty `out` (no .git, so no history). */
export function exportTree(ref, out) {
  if (existsSync(out) && readdirSync(out).length) throw new Error(`--out ${out} is not empty`);
  mkdirSync(out, { recursive: true });
  const tar = execFileSync('git', ['archive', '--format=tar', ref], { cwd: ROOT, maxBuffer: 512 * 1024 * 1024, env: cleanGitEnv() });
  execFileSync('tar', ['-x', '-C', out], { input: tar });
}

/** One commit "teamwain vX.Y.Z" (date = date of the source commit, so the snapshot is reproducible) + the annotated tag vX.Y.Z. T88a (#820): never `v<major>`. */
export function makeSnapshotRepo(dir, version, date) {
  const env = { GIT_AUTHOR_NAME: COMMIT_AUTHOR.name, GIT_AUTHOR_EMAIL: COMMIT_AUTHOR.email, GIT_COMMITTER_NAME: COMMIT_AUTHOR.name, GIT_COMMITTER_EMAIL: COMMIT_AUTHOR.email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  const { tag } = tagsOf(version);
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['add', '-A'], env);
  git(dir, ['commit', '-q', '-m', `teamwain ${tag}`], env);
  git(dir, ['tag', '-a', tag, '-m', `teamwain ${version}`], env);
  return git(dir, ['rev-parse', 'HEAD']);
}

/** The commands for the owner (printed, never run), chained by `commandBlock`: the first failure stops the rest. The snapshot folder is verified
 *  (verify-pin.mjs --dir) BEFORE anything is pushed, so a bad snapshot never gets a public tag (a pushed one can be neither moved nor deleted, docs/vydani.md). The release is created AFTER the tag is pushed and verify-pin.mjs (T24a) is green:
 *  an annotated tag, no moving self reference (`--verify-tag` keeps gh from making a lightweight tag of its own).
 *  T88o (#1062): the SBOM is compared with the snapshot BEFORE the push and looked up in the release after it; no SBOM = no commands.
 *  T42 (#511): the LAST command checks that the wizard (Pages) serves the release; until it is green the release is not done.
 *  T11r (#1190): `lease` = the public main that was approved; a change that came after it is not overwritten. Without it (by hand) the push is a plain --force. */
export function pushCommands({ out, tag, repo, notes, sbom, lease }) {
  if (!sbom) throw new Error('a release without an SBOM is refused');
  return [
    `node ${join(ROOT, 'scripts/release/verify-pin.mjs')} --tag ${tag} --dir ${out}`,
    `node ${join(ROOT, 'scripts/release/sbom.mjs')} --tag ${tag} --file ${sbom} --dir ${out}`,
    `cd ${out}`,
    `git remote add origin https://github.com/${repo}.git`,
    `git push ${lease ? `--force-with-lease=main:${lease}` : '--force'} origin main`,
    `git push origin ${tag}`,
    `cd ${ROOT} && node scripts/release/verify-pin.mjs --tag ${tag} --repo ${repo}`,
    `gh release create ${tag} --repo ${repo} --title "teamwain ${tag}" --notes-file ${notes} --latest --verify-tag ${sbom}`,
    `node scripts/release/sbom.mjs --tag ${tag} --file ${sbom} --repo ${repo}`,
    `cd ${ROOT} && node scripts/release/check-pages.mjs --tag ${tag}${repo === PUBLIC_REPO ? '' : ` --repo ${repo} --url ${wizardUrlOf(repo)}`}`,
  ];
}

/** The commands as ONE shell chain: pasted as a whole, a red step stops everything after it. */
export const commandBlock = (commands) => commands.map((c, i) => `  ${c}${i < commands.length - 1 ? ' &&' : ''}`);

/** Read-only GET of the GitHub API through `gh` (injectable as `opts.liveApi` for tests: no network there). */
const ghGet = (path) => JSON.parse(execFileSync('gh', ['api', path], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 }));

/** T22b: reads the runs of the live test on main and decides. Any failure to read = a problem (fails closed). */
export function liveTestProblems(sha, { api = ghGet, repo } = {}) {
  try {
    // T28f (#470): the live test lives in the DEVELOPMENT repo (teamwain.config.json), never in whatever `origin` points to.
    const dev = repo ?? DEV_REPO;
    const runs = api(`repos/${dev}/actions/workflows/${LIVE_WORKFLOW}/runs?branch=main&per_page=30`).workflow_runs ?? [];
    const changedSince = (runSha) => {
      const c = api(`repos/${dev}/compare/${runSha}...${sha}`);
      if (c.status !== 'ahead' && c.status !== 'identical') return { ok: false, problem: `the commit is ${c.status} of the tested one` };
      const files = (c.files ?? []).flatMap((f) => [f.filename, f.previous_filename].filter(Boolean));
      return (c.files ?? []).length >= 300 ? { ok: false, problem: 'the diff is too large to list' } : { ok: true, files };
    };
    return liveGateProblems({ sha, repo: dev, runs, changedSince });
  } catch (e) { return [`the live test could not be looked up (${String(e.message).split('\n')[0].slice(0, 120)}). Run it: gh workflow run ${LIVE_WORKFLOW} --ref main -f profiles=all`]; }
}

export function main(argv = process.argv.slice(2), log = console.log, err = console.error, opts = {}) {
  const { values: v } = parseArgs({ args: argv, options: { tag: { type: 'string' }, out: { type: 'string' }, notes: { type: 'string' }, from: { type: 'string' }, repo: { type: 'string', default: PUBLIC_REPO }, 'dry-run': { type: 'boolean', default: false }, verify: { type: 'boolean', default: false }, 'skip-live-test': { type: 'string' } } });
  const version = /^v(\d+\.\d+\.\d+)$/.exec(v.tag ?? '')?.[1];
  if (!version) { err('✗ --tag vX.Y.Z is required'); return 1; }
  if (!v['dry-run'] && !v.out) { err('✗ --out <dir> is required (or --dry-run)'); return 1; }
  if (!v.notes || !existsSync(v.notes)) { err('✗ --notes <file> (text of the GitHub Release) is required'); return 1; }
  if (!hasUserSection(readFileSync(v.notes, 'utf8'))) { err('✗ release notes have no "## Pro uživatele" (or "## For users") section'); return 1; }
  const skip = v['skip-live-test'] === undefined ? null : skipReason(v['skip-live-test']);
  if (skip && !skip.ok) { err(`✗ ${skip.problem}`); return 1; }
  const ref = v.from ?? v.tag;
  let sha;
  try { sha = git(ROOT, ['rev-parse', '--verify', `${ref}^{commit}`]); } catch { err(`✗ ${ref} is not a commit or tag of this repository (use --from <commit> before the tag exists)`); return 1; }
  // T22b: a version that did not pass the live test is not published (unless the owner says why not, in writing).
  if (skip) log(`⚠ live test skipped: ${skip.reason} (goes to the release notes)`);
  else { const live = liveTestProblems(sha, { api: opts.liveApi }); if (live.length) { for (const p of live) err(`✗ ${p}`); return 1; } log('✓ the live test (all profiles) is green for this commit'); }
  let notesFile = resolve(v.notes);
  const dir = v['dry-run'] ? mkdtempSync(join(tmpdir(), 'teamwain-public-')) : resolve(v.out);
  if (!v['dry-run'] && existsSync(dir) && (lstatSync(dir).isSymbolicLink() || readdirSync(dir).length)) { err(`✗ --out ${dir} is not an empty folder`); return 1; } // before anything: what is there is not ours to clean up
  let done = false; // whatever stops the way leaves no unfiltered copy behind
  try {
    exportTree(sha, dir);
    const removed = applyExcludes(dir);
    log(`✓ ${removed.length} development files left out of the snapshot (${EXCLUDE_FILE})`);
    log(`✓ ${dropGoneJobs(dir)} jobs of workflows that were left out are off the list of allowed runners (${RUNNER_ALLOW})`);
    const closed = keepPublicBlocks(dir);
    log(`✓ ${closed.length} building blocks that are not public left out (${PUBLIC_BLOCKS_FILE})`);
    const pinned = pinTree(dir, v.tag);
    log(`✓ ${pinned.refs} self references in ${pinned.files} files pinned to ${v.tag} (no moving @v${version.split('.')[0]} inside the release)`);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const problems = runChecks(dir, { ...opts, tag: v.tag, closed });
    const date = git(ROOT, ['show', '-s', '--format=%cI', sha]);
    const sbomText = `${JSON.stringify((opts.buildSbom ?? buildSbom)(dir, { tag: v.tag, date }), null, 2)}\n`;
    problems.push(...sbomProblems(sbomText, { dir, tag: v.tag }));
    if (v.verify && !problems.length) problems.push(...verifySnapshot(dir, opts.verifySteps));
    if (pkg.version !== version) problems.push(`package.json version ${pkg.version} differs from ${v.tag}`);
    if (problems.length) { for (const p of problems) err(`✗ ${p}`); return 1; }
    log(`✓ checks passed for ${v.tag} (commit ${sha.slice(0, 12)})`);
    if (v['dry-run']) { log('dry-run: nothing was created.'); return 0; }
    if (skip) { notesFile = join(dirname(notesFile), `${basename(notesFile).replace(/\.md$/, '')}.live-skip.md`); writeFileSync(notesFile, notesWithSkip(readFileSync(v.notes, 'utf8'), skip.reason)); log(`✓ release notes with the reason of the skip: ${notesFile}`); }
    log(`✓ snapshot: ${dir} (commit ${makeSnapshotRepo(dir, version, date).slice(0, 12)}, tag ${v.tag})`);
    const sbom = join(dirname(dir), sbomName(v.tag));
    writeFileSync(sbom, sbomText);
    log(`✓ SBOM: ${sbom} (${JSON.parse(sbomText).components.length} components)`);
    log('\nCommands (run them yourself after the owner approves; this script pushes nothing; paste the whole block, a failed step stops the rest). The release is done only when the last one (the wizard check) is green:');
    const { tag } = tagsOf(version);
    for (const line of commandBlock(pushCommands({ out: dir, tag, repo: v.repo, notes: notesFile, sbom }))) log(line);
    done = true;
    return 0;
  } catch (e) {
    err(`✗ ${String(e.message).split('\n')[0]}`);
    return 1;
  } finally {
    if (v['dry-run'] || !done) rmSync(dir, { recursive: true, force: true });
  }
}

if (isDirectRun(import.meta.url)) process.exitCode = main();
