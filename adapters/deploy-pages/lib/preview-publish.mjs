// Writes a built preview into (and removes one from) the orphan branch `teamwain-previews` (T52a #586, T52b #587): the folder `pr-<N>/` is replaced or deleted, nothing else on the branch is touched.
// Runs only in jobs that have `contents: write` (`publish` of pr-preview.yml, `cleanup` of pr-preview-cleanup.yml). It never runs project code: the site is a downloaded artifact, checked again here (links, forbidden names, size).
// No checkout and no stored credentials: a scratch repository is created, the token goes to git only through the environment of the push (never in a command line or a file).
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { githubAddresses } from '#core/github/host.mjs';
import { PREVIEW_BRANCH, listSite, prNumber, previewFolder } from './preview.mjs';

export const REPO_RE = /^(?!\.{1,2}\/)[A-Za-z0-9_.-]{1,100}\/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;
const BOT = ['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com'];

/** `https://<host>/<owner>/<repo>.git` from the Actions environment; anything else than an https host and a plain `owner/repo` is refused. */
export function remoteUrl(serverUrl, repo) {
  if (!REPO_RE.test(String(repo ?? ''))) throw new Error('GITHUB_REPOSITORY is not a plain owner/repo');
  const u = new URL(String(serverUrl ?? ''));
  if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error('GITHUB_SERVER_URL is not a plain https address');
  return `${u.origin}/${repo}.git`;
}

/** Environment of git for the authenticated requests of ONE host (the header is not part of any argument, so it is not in the process list). */
export function authEnv(url, token) {
  const origin = new URL(url).origin;
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  return { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `http.${origin}/.extraheader`, GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`, GIT_TERMINAL_PROMPT: '0', basic };
}

/** `{ url, env }` for the git calls of a job: the remote of this repository and, with a token, the authorization (its base64 form is masked in the log, GitHub does not do that on its own). */
export function gitAccess({ env, log = () => {} }) {
  const url = remoteUrl(env.GITHUB_SERVER_URL ?? githubAddresses().web, env.GITHUB_REPOSITORY);
  if (!env.GH_TOKEN) return { url, env: {} };
  const { basic, ...gitEnv } = authEnv(url, env.GH_TOKEN);
  log(`::add-mask::${basic}`);
  return { url, env: gitEnv };
}

/** The real git: `(args, { cwd, env }) -> { status, stdout, stderr }`, argv only, no shell. */
export const realGit = (args, { cwd, env } = {}) => {
  const r = spawnSync('git', args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8' });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
};

export const MISSING_REF = /couldn't find remote ref/i;

/**
 * Changes the branch `teamwain-previews` in a scratch repository and pushes it. `mutate(work)` edits the files of the working tree and returns the paths to stage (`git add -A -- <paths>`).
 * Several writers share the branch, so a refused push (somebody else was faster) is retried from a fresh fetch, up to `attempts` times; every attempt has its own scratch repository
 * (a refused push never leaves a local commit that would make the next attempt look "unchanged"). `create: false` = a missing branch is "nothing to do", never created.
 * @returns {{ status: 'published'|'unchanged', sha: string }} `sha` is empty when the branch does not exist and was not created
 */
export function updateBranch({ url, env = {}, git = realGit, attempts = 4, tmp = tmpdir(), message, create = true, mutate }) {
  const attemptOnce = () => {
    const work = mkdtempSync(join(tmp, 'teamwain-preview-'));
    const run = (args, { allowFail = false } = {}) => {
      const r = git(args, { cwd: work, env });
      if (r.status !== 0 && !allowFail) throw new Error(`git ${args[0]} failed: ${String(r.stderr).split('\n')[0].slice(0, 200)}`);
      return r;
    };
    try {
      run(['init', '-q', '-b', PREVIEW_BRANCH]);
      run(['remote', 'add', 'origin', url]);
      const fetched = run(['fetch', '-q', '--depth=1', 'origin', PREVIEW_BRANCH], { allowFail: true });
      if (fetched.status === 0) run(['checkout', '-q', '-f', '-B', PREVIEW_BRANCH, 'FETCH_HEAD']);
      else if (!MISSING_REF.test(fetched.stderr)) throw new Error(`git fetch failed: ${String(fetched.stderr).split('\n')[0].slice(0, 200)}`);
      else if (!create) return { done: true, result: { status: 'unchanged', sha: '' } };
      const paths = mutate(work);
      if (paths.length) run(['add', '-A', '--', ...paths]); // a path that is neither tracked nor present would make `git add` fail
      if (fetched.status === 0 && run(['diff', '--cached', '--quiet'], { allowFail: true }).status === 0) return { done: true, result: { status: 'unchanged', sha: run(['rev-parse', 'HEAD']).stdout.trim() } };
      run([...BOT, 'commit', '-q', '-m', message]);
      const pushed = run(['push', '-q', 'origin', `HEAD:refs/heads/${PREVIEW_BRANCH}`], { allowFail: true });
      if (pushed.status === 0) return { done: true, result: { status: 'published', sha: run(['rev-parse', 'HEAD']).stdout.trim() } };
      return { done: false, why: String(pushed.stderr).split('\n').find((l) => l.trim()) ?? '' };
    } finally { rmSync(work, { recursive: true, force: true }); }
  };
  let why = '';
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const r = attemptOnce();
    if (r.done) return r.result;
    why = r.why;
  }
  throw new Error(`the push was refused ${attempts} times: ${why}`.slice(0, 300));
}

/**
 * @param {{ site: string, number: string, url: string, env?: object, git?: Function, attempts?: number, tmp?: string }} o
 * @returns {{ status: 'published'|'unchanged', sha: string, path: string, files: number }}
 */
export function publishPreview({ site, number, url, env = {}, git = realGit, attempts = 4, tmp = tmpdir() }) {
  if (!prNumber(number)) throw new Error('the number of the pull request is not valid');
  const files = listSite(site); // throws on a link, a forbidden name or a too big site
  if (!files.some((f) => f.rel === 'index.html')) throw new Error('the preview has no index.html');
  const folder = previewFolder(number);
  const r = updateBranch({
    url, env, git, attempts, tmp, message: `preview: ${folder}`,
    mutate: (work) => { rmSync(join(work, folder), { recursive: true, force: true }); mkdirSync(join(work, folder), { recursive: true }); cpSync(site, join(work, folder), { recursive: true }); return [folder]; }, // REPLACES the folder: a file the new build no longer has disappears
  });
  return { ...r, path: folder, files: files.length };
}

/**
 * Removes the folders `pr-<N>/` of the given pull requests from the branch (T52b: a closed PR, the weekly sweep). A missing branch or folder = `unchanged`, nothing is pushed.
 * @param {{ numbers: string[], url: string, env?: object, git?: Function, attempts?: number, tmp?: string }} o
 * @returns {{ status: 'published'|'unchanged', sha: string, removed: string[] }}
 */
export function removePreviews({ numbers, url, env = {}, git = realGit, attempts = 4, tmp = tmpdir() }) {
  const folders = [...new Set(numbers)].map((n) => { if (!prNumber(n)) throw new Error('the number of the pull request is not valid'); return previewFolder(n); });
  let removed = [];
  const r = updateBranch({
    url, env, git, attempts, tmp, create: false, message: `preview: remove ${folders.join(', ')}`.slice(0, 200),
    mutate: (work) => { removed = folders.filter((f) => existsSync(join(work, f))); for (const f of removed) rmSync(join(work, f), { recursive: true, force: true }); return removed; },
  });
  return { ...r, removed: r.status === 'published' ? removed : [] };
}
