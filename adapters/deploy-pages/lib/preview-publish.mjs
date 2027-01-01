// Writes a built preview into (and removes one from) the orphan branch `teamwain-previews` (T52a #586, T52b #587): the folder `pr-<N>/` is replaced or deleted, nothing else on the branch is touched.
// Runs only in jobs that have `contents: write` (`publish` of pr-preview.yml, `cleanup` of pr-preview-cleanup.yml). It never runs project code: the site is a downloaded artifact, checked again here (links, forbidden names, size).
// No checkout and no stored credentials: a scratch repository is created, the token goes to git only through the environment of the push (never in a command line or a file).
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { githubAddresses } from '#core/github/host.mjs';
import { PICTURES, SOURCE_FILE, readPictures, takePictures, writePictures } from './pictures.mjs';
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

/** Folder of the state after the last merge (T183, #1389): the pictures "before" of the next change, and which pull request they come from. */
export const CURRENT = 'current';
const SOURCE = `${CURRENT}/${SOURCE_FILE}`;
const SHA_RE = /^[0-9a-f]{40,64}$/;
/** The commit the pictures of a folder were taken from; '' = not known (a folder `pictures` of the app itself, a broken file). */
const headOf = (dir) => { try { return String(JSON.parse(readFileSync(join(dir, SOURCE_FILE), 'utf8')).head ?? ''); } catch { return ''; } };

/** When the change whose pictures are in `current/` was merged; '' = no pictures of a merged state yet, or a broken file. */
const mergedAtOf = (work) => { try { return String(JSON.parse(readFileSync(join(work, SOURCE), 'utf8')).mergedAt ?? ''); } catch { return ''; } };

/**
 * Writes `pr-<N>/`: the site and its checked pictures (T183). Pictures only (a private project without Pages) = a folder with nothing but `pictures/`; when none came this time, the older ones go away.
 * `pictures/source.json` says which commit they show: when a later push saves none at all, the older ones stay, but they are never taken for the new version (settlePictures).
 * @param {{ site: string, number: string, head?: string, url: string, env?: object, git?: Function, attempts?: number, tmp?: string }} o `site` = the downloaded artifact; the staged pictures are taken out of it
 * @returns {{ status: 'published'|'unchanged', sha: string, path: string, files: number, pictures: number, noPictures: string, onlyPictures: boolean, sameSite: boolean, before: object[], beforeAt: string, after: object[] }} `before` / `after` = the checked pictures of `current/` and of this change (T185), `beforeAt` = when the change `current/` shows was merged ('' = not known); `sameSite` = nothing but the commit in `source.json` is new: no deploy is needed
 */
export function publishPreview({ site, number, head = '', url, env = {}, git = realGit, attempts = 4, tmp = tmpdir() }) {
  if (!prNumber(number)) throw new Error('the number of the pull request is not valid');
  const { staged, pictures, refused } = takePictures(site); // one bad picture = none; the preview itself goes on
  const files = listSite(site); // throws on a link, a forbidden name or a too big site
  const onlyPictures = staged && !files.length;
  if (!onlyPictures && !files.some((f) => f.rel === 'index.html')) throw new Error('the preview has no index.html');
  const own = existsSync(join(site, PICTURES)); // the app has its own folder of this name: its files are never overwritten
  const saved = own ? [] : pictures;
  const folder = previewFolder(number);
  let sameSite = false; let before = []; let beforeAt = '';
  const r = updateBranch({
    url, env, git, attempts, tmp, message: `preview: ${folder}`, create: files.length + saved.length > 0,
    mutate: (work) => { // REPLACES the folder: a file the new build no longer has disappears
      const dir = join(work, folder);
      const there = existsSync(dir);
      before = []; beforeAt = '';
      if (pictures.length) try { before = readPictures(join(work, CURRENT, PICTURES), { marked: true }); } catch { /* no pictures of a merged state, or none that can be trusted */ }
      if (before.length) beforeAt = mergedAtOf(work);
      rmSync(dir, { recursive: true, force: true });
      if (files.length) { mkdirSync(dir, { recursive: true }); cpSync(site, dir, { recursive: true }); }
      if (saved.length) {
        writePictures(join(dir, PICTURES), saved);
        if (SHA_RE.test(head)) writeFileSync(join(dir, PICTURES, SOURCE_FILE), `${JSON.stringify({ head })}\n`);
      }
      const seen = saved.length ? git(['status', '--porcelain', '--', folder, `:(exclude)${folder}/${PICTURES}/${SOURCE_FILE}`], { cwd: work, env }) : null;
      sameSite = seen?.status === 0 && !seen.stdout.trim();
      return there || existsSync(dir) ? [folder] : [];
    },
  });
  return { ...r, path: folder, files: files.length, pictures: saved.length, noPictures: own && pictures.length ? 'the app has its own folder `pictures`' : refused, onlyPictures, sameSite, before, beforeAt, after: pictures };
}

/**
 * Closed pull requests, BEFORE their folders are removed (T183): the pictures of the newest one merged into the default branch become `current/pictures/`, and a folder that holds only pictures is deleted here
 * (it was never a part of the site, so its end needs no new deploy).
 * Only pictures of the merged version count: `head` (the last commit of the pull request) must be the one in their `source.json`.
 * @param {{ closed: { number: string, mergedAt: string|null, head: string }[], url: string }} o `mergedAt` = null when it was not merged into the default branch
 * @returns {{ status: 'published'|'unchanged', sha: string, current: string|null }} `current` = the pull request whose pictures were moved
 */
export function settlePictures({ closed, url, env = {}, git = realGit, attempts = 4, tmp = tmpdir() }) {
  const list = closed.filter((c) => prNumber(c.number));
  let current = null;
  const r = updateBranch({
    url, env, git, attempts, tmp, create: false, message: 'preview: pictures of closed pull requests',
    mutate: (work) => {
      current = null; // a refused push starts again from a fresh state
      const paths = [];
      const last = mergedAtOf(work);
      const [best] = list.filter((c) => c.mergedAt && !(Date.parse(c.mergedAt) <= Date.parse(last)) && SHA_RE.test(c.head) && headOf(join(work, previewFolder(c.number), PICTURES)) === c.head).sort((a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt));
      let pictures = [];
      if (best) try { pictures = readPictures(join(work, previewFolder(best.number), PICTURES), { marked: true }); } catch { /* a folder `pictures` of the app itself: not ours */ }
      if (pictures.length) {
        writePictures(join(work, CURRENT, PICTURES), pictures);
        writeFileSync(join(work, SOURCE), `${JSON.stringify({ number: Number(best.number), mergedAt: best.mergedAt, head: best.head })}\n`);
        current = best.number; paths.push(CURRENT);
      }
      for (const c of list) {
        const folder = previewFolder(c.number);
        if (existsSync(join(work, folder)) && !existsSync(join(work, folder, 'index.html'))) { rmSync(join(work, folder), { recursive: true, force: true }); paths.push(folder); }
      }
      return paths;
    },
  });
  return { ...r, current };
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
