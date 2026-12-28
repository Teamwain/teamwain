// scripts/release/from-workflow.mjs — T11r (#1190): the two steps of .github/workflows/release.yml. The release itself is made by the scripts of docs/vydani.md; this file only orders them and guards the write.
//   node scripts/release/from-workflow.mjs prepare    builds and checks the image, shows what changes; reads only
//   node scripts/release/from-workflow.mjs publish    after the approval: writes exactly the approved image
// Input comes from the environment only: RELEASE_WORKFLOW, RELEASE_VERSION, RELEASE_COMMIT, RELEASE_APP_ID, RELEASE_FINGERPRINT and RELEASE_APP_PRIVATE_KEY (publish), GITHUB_TOKEN (reads this repository).
// GitHub runs a job of an environment WITHOUT reviewers at once, and private repositories have reviewers only on the Enterprise plan. So both steps read the environment, and publish also
// needs the recorded approval of this very run, before the key is touched. Whatever cannot be read is a refusal.
import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { checkApprovalEnvironment } from '#core/approval/environment.mjs';
import { getInstallationToken, makeAppJwt } from '#core/dispatch/app-token.mjs';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { isDirectRun } from './direct-run.mjs';
import { BUNDLE, CHANGES, NOTES, changesOf, openImage, sealImage, summaryOf, treeOfApi, treeOfGit } from './image.mjs';
import { tagsOf } from './plan.mjs';
import { commandBlock, pushCommands } from './publish-public.mjs';
import { DEV_REPO, PUBLIC_REPO } from './repos.mjs';
import { sbomName } from './sbom.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
export const ENVIRONMENT = 'release';
const BRANCH = 'main';
const API = 'https://api.github.com';
const SAFE_DIR = /^\/[A-Za-z0-9/._-]+$/;
/** The only right the token asks for, on the public repository alone. */
export const TOKEN_PERMISSIONS = Object.freeze({ contents: 'write' });

/** GET of the GitHub API; an error carries `status`, never the body. */
export const reader = (token, fetchImpl = fetch) => async (path) => {
  const r = await fetchImpl(`${API}${path}`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'teamwain-release', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status} (${path.split('?')[0]})`), { status: r.status });
  return r.json();
};
const run = (cmd, args, o = {}) => execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 256 * 1024 * 1024, env: cleanGitEnv(), ...o });
const show = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });
const chainRun = (commands, env) => execFileSync('bash', ['-euo', 'pipefail', '-c', commandBlock(commands).join('\n')], { cwd: ROOT, stdio: 'inherit', env });
const must = (ok, text) => { if (!ok) throw new Error(text); };

/** The switch and the input, before anything else. */
export function inputOf(env) {
  must(env.RELEASE_WORKFLOW === 'on', 'releasing from GitHub is off (repository variable RELEASE_WORKFLOW is not "on")');
  must(env.GITHUB_REPOSITORY === DEV_REPO && env.GITHUB_REF === `refs/heads/${BRANCH}` && env.GITHUB_EVENT_NAME === 'workflow_dispatch', `a release runs only by hand from ${BRANCH} of the development repository`);
  must(env.GITHUB_RUN_ATTEMPT === '1', 'a repeated run could use an old approval: start a new run');
  const tag = tagsOf(env.RELEASE_VERSION ?? '')?.tag;
  must(tag, 'the version must be X.Y.Z');
  must(/^[0-9a-f]{40}$/.test(env.RELEASE_COMMIT ?? ''), 'the commit must be the full 40-character SHA');
  must(/^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID ?? ''), 'the run has no number');
  must(SAFE_DIR.test(env.RUNNER_TEMP ?? ''), 'RUNNER_TEMP is not a plain path');
  must(/^[1-9][0-9]*$/.test(env.RELEASE_APP_ID ?? ''), `nothing can be written: create a GitHub App with Contents write, install it only on ${PUBLIC_REPO} and put its App ID into the repository variable RELEASE_APP_ID`);
  const work = join(env.RUNNER_TEMP, 'release');
  return { version: env.RELEASE_VERSION, tag, source: env.RELEASE_COMMIT, runId: env.GITHUB_RUN_ID, work, image: join(work, 'image') };
}

/** Would GitHub really wait for a person? @returns {Promise<string[]>} warnings; throws when it would not, or when an administrator could skip the wait */
export async function requireReviewers(dev, actor) {
  let bypass; // the shared rule reads a missing value as "no bypass" (a warning there); here only a clear `false` will do
  const call = async (_, path) => { const a = await dev(path); if (path.endsWith(`/environments/${ENVIRONMENT}`)) bypass = a?.can_admins_bypass; return a; };
  const r = await checkApprovalEnvironment({ call }, { name: ENVIRONMENT, defaultBranch: BRANCH, actor, base: `/repos/${DEV_REPO}` });
  must(r.ok, `nobody would have to approve the write (environment ${ENVIRONMENT}: ${r.code}${r.status ? ` ${r.status}` : ''}). It needs required reviewers and the only deployment branch ${BRANCH}; a private repository has required reviewers only on GitHub Enterprise. Until then release by docs/vydani.md`);
  must(bypass === false, `an administrator could skip the approval, or GitHub does not say: turn off "Allow administrators to bypass" of the environment ${ENVIRONMENT}`);
  return r.selfApproval ? ['the person who started this run may also approve it (Prevent self-review is off)'] : [];
}

/** The recorded decision about THIS run. A rejection next to an approval is not an approval. */
export async function requireApproval(dev, runId) {
  const all = await dev(`/repos/${DEV_REPO}/actions/runs/${runId}/approvals`);
  const ours = (Array.isArray(all) ? all : []).filter((a) => a?.environments?.some((e) => e?.name === ENVIRONMENT));
  must(ours.length > 0 && ours.every((a) => a.state === 'approved' && a.user?.login), 'this run has no recorded approval, nothing was written');
  return ours[0].user.login;
}

/** The commit is in main and its CI (the whole workflow, on main) is green. */
export async function requireGreenMain(dev, { source, head, git }) {
  try { git(['merge-base', '--is-ancestor', source, head]); } catch { throw new Error(`the commit ${source.slice(0, 12)} is not in ${BRANCH}`); }
  const { workflow_runs: runs } = await dev(`/repos/${DEV_REPO}/actions/workflows/ci.yml/runs?head_sha=${source}&branch=${BRANCH}&event=push&per_page=20`);
  const last = (runs ?? []).filter((r) => r.head_sha === source && r.head_branch === BRANCH && r.event === 'push')[0];
  must(last?.status === 'completed' && last.conclusion === 'success', `CI of the commit ${source.slice(0, 12)} is not green (${last?.conclusion ?? last?.status ?? 'no run'})`);
}

/** An existing tag is never moved or written over. */
export async function requireFreeTag(pub, tag) {
  const refs = await pub(`/repos/${PUBLIC_REPO}/git/matching-refs/tags/${tag}`);
  must(Array.isArray(refs), 'the public tags cannot be read');
  must(!refs.some((r) => r.ref === `refs/tags/${tag}`), `the tag ${tag} already exists in ${PUBLIC_REPO}: it is never moved, release the next version`);
}
const publicMain = async (pub) => (await pub(`/repos/${PUBLIC_REPO}/git/ref/heads/${BRANCH}`))?.object?.sha;

export async function prepare(env, deps = {}) {
  const x = inputOf(env);
  const dev = deps.dev ?? reader(env.GITHUB_TOKEN);
  const pub = deps.pub ?? reader(env.GITHUB_TOKEN);
  const git = (args, cwd = ROOT) => (deps.run ?? run)('git', args, { cwd });
  const script = deps.show ?? show;
  const warnings = await requireReviewers(dev, env.GITHUB_TRIGGERING_ACTOR);
  await requireGreenMain(dev, { source: x.source, head: env.GITHUB_SHA, git });
  await requireFreeTag(pub, x.tag);
  mkdirSync(x.image, { recursive: true });
  const notes = join(x.image, NOTES);
  const notesPath = `docs/vydani/${x.tag}.md`;
  try { writeFileSync(notes, git(['show', `${x.source}:${notesPath}`])); } catch { throw new Error(`the commit has no release notes ${notesPath}`); }

  // The steps 2 and 3 of docs/vydani.md. The plan reads the tree it lies in, so it runs from the released commit.
  const src = join(x.work, 'source');
  const out = join(x.work, 'snapshot');
  const tool = (name) => join(ROOT, 'scripts/release', name);
  git(['worktree', 'add', '--detach', src, x.source]);
  try { script('node', [join(src, 'scripts/release/tag.mjs'), '--version', x.version, '--sha', x.source, '--notes', notes, '--lang', 'cs']); } finally { git(['worktree', 'remove', '--force', src]); }
  script('node', [tool('publish-public.mjs'), '--tag', x.tag, '--from', x.source, '--out', out, '--notes', notes, '--verify']);
  const sbom = join(x.work, sbomName(x.tag));
  script('node', [tool('verify-pin.mjs'), '--tag', x.tag, '--dir', out]);
  script('node', [tool('sbom.mjs'), '--tag', x.tag, '--file', sbom, '--dir', out]);

  copyFileSync(sbom, join(x.image, sbomName(x.tag)));
  git(['bundle', 'create', join(x.image, BUNDLE), BRANCH, `refs/tags/${x.tag}`], out);
  const base = await publicMain(pub);
  const after = treeOfGit(git(['ls-tree', '-r', '-z', 'HEAD'], out));
  const changes = changesOf(treeOfApi(await pub(`/repos/${PUBLIC_REPO}/git/trees/${base}?recursive=1`)), after);
  if (changes.some((l) => l.slice(2).startsWith('.github/workflows/'))) warnings.push('workflow files change: GitHub refuses such a push from an app that has only Contents write (it also asks for Workflows write)');
  writeFileSync(join(x.image, CHANGES), `${changes.join('\n')}\n`);
  const fingerprint = sealImage(x.image, { tag: x.tag, source: x.source, commit: git(['rev-parse', 'HEAD'], out).trim(), tagObject: git(['rev-parse', `refs/tags/${x.tag}`], out).trim(), publicMain: base });
  const bytes = Object.keys(after).reduce((n, f) => n + (statSync(join(out, f), { throwIfNoEntry: false })?.size ?? 0), 0);
  appendFileSync(env.GITHUB_STEP_SUMMARY, summaryOf({ tag: x.tag, source: x.source, fingerprint, bytes, count: Object.keys(after).length, changes, warnings }));
  appendFileSync(env.GITHUB_OUTPUT, `fingerprint=${fingerprint}\n`);
  return fingerprint;
}

/** A token of the app for one hour, one repository and one right. The installation is looked up on that very repository. */
export async function publicToken({ appId, key, fetchImpl = fetch }) {
  const jwt = makeAppJwt({ appId, privateKeyPem: key });
  const [, repository] = PUBLIC_REPO.split('/');
  let id;
  try { id = (await reader(jwt, fetchImpl)(`/repos/${PUBLIC_REPO}/installation`))?.id; } catch (e) { throw new Error(`the app is not installed on ${PUBLIC_REPO}, or its App ID and key do not belong together (${e.message})`); }
  return (await getInstallationToken({ appId, installationId: id, repository, readKey: () => key, permissions: TOKEN_PERMISSIONS, fetchImpl })).token;
}

export async function publish(env, deps = {}) {
  const x = inputOf(env);
  const log = deps.log ?? console.log;
  const dev = deps.dev ?? reader(env.GITHUB_TOKEN);
  const pub = deps.pub ?? reader(env.GITHUB_TOKEN);
  const { RELEASE_APP_PRIVATE_KEY: key, GITHUB_TOKEN: _own, ...rest } = cleanGitEnv(env); // no command gets the key or the own token
  const git = (args, cwd = ROOT) => (deps.run ?? run)('git', args, { cwd, env: rest });
  await requireReviewers(dev, env.GITHUB_TRIGGERING_ACTOR);
  const who = await requireApproval(dev, x.runId);
  const m = openImage(x.image, { tag: x.tag, source: x.source, fingerprint: env.RELEASE_FINGERPRINT });
  await requireFreeTag(pub, x.tag);
  must(await publicMain(pub) === m.publicMain, 'the public repository changed since the list of files was made: start a new run');
  const out = join(x.work, 'approved');
  rmSync(out, { recursive: true, force: true });
  // the remote is not `origin`: the commands of docs/vydani.md add that one
  git(['clone', '-q', '-b', BRANCH, '--origin', 'image', join(x.image, BUNDLE), out]);
  must(git(['rev-parse', 'HEAD'], out).trim() === m.commit && git(['rev-parse', `refs/tags/${x.tag}`], out).trim() === m.tagObject, 'the bundle holds another commit or tag than the approved one');

  must(key, `nothing was written: put the private key of the release app into the secret RELEASE_APP_PRIVATE_KEY of the environment ${ENVIRONMENT} (never a repository secret)`);
  const token = await (deps.token ?? publicToken)({ appId: env.RELEASE_APP_ID, key });
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  for (const secret of [token, basic]) log(`::add-mask::${secret}`);
  log(`approved by ${who}, fingerprint ${env.RELEASE_FINGERPRINT}`);
  const commands = pushCommands({ out, tag: x.tag, repo: PUBLIC_REPO, notes: join(x.image, NOTES), sbom: join(x.image, sbomName(x.tag)), lease: m.publicMain });
  try {
    (deps.chain ?? chainRun)(commands, { ...rest, GH_TOKEN: token, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}` });
  } catch { throw new Error(`a command of the release failed (its message is above). If the tag ${x.tag} is already public, do not repeat the run: finish or withdraw the release by docs/vydani.md`); } // the original error is dropped on purpose
  must((await pub(`/repos/${PUBLIC_REPO}/git/ref/tags/${x.tag}`))?.object?.sha === m.tagObject, 'the public tag is not the approved one');
  must((await pub(`/repos/${PUBLIC_REPO}/releases/tags/${x.tag}`))?.immutable === true, 'the release is out but not locked: see "Zámek vydání" in docs/vydani.md');
  log(`✓ ${x.tag} is released and locked`);
}

export async function main(argv = process.argv.slice(2), env = process.env, err = console.error, deps = {}) {
  const step = { prepare, publish }[argv[0]];
  if (!step || argv.length !== 1) { err('✗ usage: from-workflow.mjs prepare|publish'); return 2; }
  try { await step(env, deps); return 0; } catch (e) { err(`::error::${String(e.message).split('\n')[0]}`); return 1; }
}

if (isDirectRun(import.meta.url)) process.exitCode = await main();
