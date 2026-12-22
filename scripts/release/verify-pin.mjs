// scripts/release/verify-pin.mjs — T24a (#565): checks that a release is pinned. It only READS (git, `gh api` GET).
//   node scripts/release/verify-pin.mjs --tag vX.Y.Z --dir <snapshot>          offline: the snapshot folder (before or after the tag is made)
//   node scripts/release/verify-pin.mjs --tag vX.Y.Z [--repo owner/name]       online: the published tag and its tree
// Pinned = (1) every self reference in .github/workflows and actions is `@vX.Y.Z` (no moving `@v0`, no branch), (2) the tag vX.Y.Z is
// ANNOTATED (a lightweight tag = created by the API or `gh release create` instead of `git push` from the snapshot; docs/vydani.md), (3) the folder carries no
// tag `v<major>`: T88a (#820), a release since 0.4.0 neither moves nor needs it (the public one stays at 0.3.2).
// exit 0 = pinned, 1 = a problem (places only), 2 = bad input.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isDirectRun } from './direct-run.mjs';
import { tagsOf } from './plan.mjs';
import { SELF_DIRS, selfTexts, unpinnedRefs } from './pin.mjs';
import { PUBLIC_REPO } from './repos.mjs';

const MAX_LISTED = 20;
const list = (places) => places.slice(0, MAX_LISTED).map((p) => `  ${p}`).concat(places.length > MAX_LISTED ? [`  … ${places.length - MAX_LISTED} more`] : []).join('\n');
const isSelfYaml = (path) => SELF_DIRS.some((d) => path.startsWith(`${d}/`)) && /\.ya?ml$/.test(path);

/** Offline: the snapshot folder. The tag is checked only when the folder is already a git repository that has it. @returns {string[]} problems */
export function verifyDir(dir, tag, { git = (args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() } = {}) {
  const t = tagsOf(tag.replace(/^v/, ''));
  const problems = [];
  const texts = selfTexts(dir);
  if (!Object.keys(texts).length) problems.push(`no workflow or action in ${dir}`);
  const bad = unpinnedRefs(texts, t.tag);
  if (bad.length) problems.push(`${bad.length} self references are not pinned to ${t.tag}:\n${list(bad)}`);
  if (!existsSync(resolve(dir, '.git'))) return problems;
  const typeOf = (name) => { try { return git(['cat-file', '-t', `refs/tags/${name}`]); } catch { return null; } }; // null = not made yet: the folder is checked before makeSnapshotRepo
  const type = typeOf(t.tag);
  if (type && type !== 'tag') problems.push(`tag ${t.tag} is ${type}, not annotated (make it with git tag -a)`);
  if (typeOf(t.major)) problems.push(`the folder has the tag ${t.major}: a release never moves it, delete it here (git tag -d ${t.major})`);
  return problems;
}

/** `gh api` GET (injectable for tests: no network there). */
const ghGet = (path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, timeout: 60000 }));

/** Online: the published tag and its tree. Anything unreadable is a problem (fails closed). @returns {string[]} problems */
export function verifyOnline(repo, tag, { api = ghGet } = {}) {
  const t = tagsOf(tag.replace(/^v/, ''));
  const problems = [];
  let ref;
  try { ref = api(`repos/${repo}/git/ref/tags/${t.tag}`); } catch (e) { return [`tag ${t.tag} cannot be read in ${repo} (${String(e.message).split('\n')[0].slice(0, 100)})`]; }
  let commit = ref?.object?.sha;
  if (ref?.object?.type !== 'tag') problems.push(`tag ${t.tag} in ${repo} is ${ref?.object?.type ?? 'unknown'}, not annotated (push the tag made by publish-public.mjs; never create it with the API or gh release create)`);
  else { try { commit = api(`repos/${repo}/git/tags/${commit}`)?.object?.sha; } catch { commit = null; } }
  if (!commit) return [...problems, `the commit of ${t.tag} cannot be read`];
  let tree;
  try { tree = api(`repos/${repo}/git/trees/${commit}?recursive=1`); } catch { return [...problems, `the tree of ${t.tag} cannot be read`]; }
  if (tree?.truncated) problems.push(`the tree of ${t.tag} is too large to read in one call; check the snapshot folder with --dir`);
  const files = (tree?.tree ?? []).filter((e) => e.type === 'blob' && isSelfYaml(e.path));
  if (!files.length) return [...problems, `no workflow or action in the tree of ${t.tag}`];
  const texts = {};
  for (const f of files) {
    try { texts[f.path] = Buffer.from(api(`repos/${repo}/git/blobs/${f.sha}`).content ?? '', 'base64').toString('utf8'); } catch { problems.push(`${f.path} cannot be read`); }
  }
  const bad = unpinnedRefs(texts, t.tag);
  if (bad.length) problems.push(`${bad.length} self references in ${t.tag} are not pinned:\n${list(bad)}`);
  return problems;
}

export function main(argv = process.argv.slice(2), log = console.log, err = console.error, opts = {}) {
  let v;
  try { ({ values: v } = parseArgs({ args: argv, options: { tag: { type: 'string' }, dir: { type: 'string' }, repo: { type: 'string', default: PUBLIC_REPO } } })); } catch (e) { err(`✗ ${e.message}`); return 2; }
  if (!tagsOf(String(v.tag ?? '').replace(/^v/, '')) || !String(v.tag).startsWith('v')) { err('✗ --tag vX.Y.Z is required'); return 2; }
  if (v.dir && !existsSync(v.dir)) { err(`✗ --dir ${v.dir} does not exist`); return 2; }
  const problems = v.dir ? verifyDir(resolve(v.dir), v.tag, opts) : verifyOnline(v.repo, v.tag, opts);
  if (problems.length) { for (const p of problems) err(`✗ ${p}`); return 1; }
  log(`✓ ${v.tag} is pinned (${v.dir ? `folder ${v.dir}` : v.repo}): no moving self reference${v.dir ? '' : ', annotated tag'}`);
  return 0;
}

if (isDirectRun(import.meta.url)) process.exitCode = main();
