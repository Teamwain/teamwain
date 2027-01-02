// The GitHub-facing steps of the PR preview (T52b, #587), run by the task `pr-preview` (see preview-run.mjs): bundle, dispatch, comment, open, remove, sweep. All of them are async (git and REST).
// No project code runs here. `bundle` runs in the build job of deploy-pages.yml (read token); `remove` and `sweep` in the one job of pr-preview-cleanup.yml with `contents: write`;
// `dispatch` and `comment` in jobs that have only `actions: write` / `pull-requests: write` (never the right to write contents).
// The preview is a convenience: `bundle`, `comment` and `open` only WARN when they fail (production is never blocked by them); `dispatch`, `remove` and `sweep` fail loudly (the preview would not appear / would stay).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { pickLanguage, translator } from '#core/i18n/index.mjs';
import { commentApp } from './app-link.mjs';
import { compareNote } from './before-after.mjs';
import { resolveOptions } from './options.mjs';
import { gateDecision, previewUrl, prNumber } from './preview.mjs';
import { gitAccess, realGit, removePreviews } from './preview-publish.mjs';
import { bundlePreviews, fetchPreviews, previewNumbers } from './preview-bundle.mjs';
import { dispatchDeploy, openPrNumbers, previewNotes, safeRef, upsertComment } from './preview-announce.mjs';

export const OPS = Object.freeze(['bundle', 'dispatch', 'comment', 'open', 'remove', 'sweep']);
const value = (argv, k) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
/** The last commit of the pull request of this run; '' = not known. */
const headOf = (env) => { try { return String(JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')).pull_request?.head?.sha ?? ''); } catch { return ''; } };
const short = (e) => String(e?.message ?? e).split('\n')[0].slice(0, 200);

/** @param {string} which one of OPS @param {string[]} argv @param {object} io `{ env, log, err, git, out, number, makeClient? }` (from preview-run.mjs) @returns {Promise<number>} exit code */
export async function opsMain(which, argv, io) {
  const { env, log, err, git = realGit, out, number, makeClient = (repo) => ghClient({ token: env.GH_TOKEN, repo }) } = io;
  let config = null; let root = process.cwd();
  try {
    const file = resolve(value(argv, 'config') ?? 'teamwain.config.json');
    root = dirname(file);
    if (existsSync(file)) config = parseProjectConfig(JSON.parse(readFileSync(file, 'utf8')));
  } catch (e) { err(`pr-preview: the config cannot be read: ${short(e)}`); return 2; }
  const repo = env.GITHUB_REPOSITORY;

  if (which === 'bundle') {
    // `app.previews: false` (or a profile without a web) = nothing is bundled, so a deploy also takes the old previews off the site
    if (!config || !gateDecision(config).on) { out({ bundled: '0' }); log('::notice::pr-preview: previews are off for this project; none is bundled into the site.'); return 0; }
    let fetched = null;
    try {
      const { dir } = resolveOptions({ config });
      const access = gitAccess({ env, log });
      fetched = fetchPreviews({ url: access.url, env: access.env, git });
      if (!fetched) { out({ bundled: '0' }); log('pr-preview: no branch teamwain-previews yet; the site is unchanged.'); return 0; }
      const r = bundlePreviews({ site: resolve(root, dir), src: fetched.dir });
      out({ bundled: String(r.bundled.length) });
      if (r.status === 'exists') log('::warning::pr-preview: the build has its own `preview` folder; the previews were NOT bundled (your files are never overwritten).');
      else log(`pr-preview: bundled ${r.bundled.length} preview(s) into ${dir}/preview/ (${r.bytes} bytes)${r.bundled.length ? `: ${r.bundled.join(', ')}` : ''}`);
      for (const s of r.skipped) log(`::warning::pr-preview: ${s.name} was not bundled: ${s.reason}`);
      return 0;
    } catch (e) { out({ bundled: '0' }); log(`::warning::pr-preview: the previews were not bundled, production is deployed without them: ${short(e)}`); return 0; } finally { fetched?.drop(); }
  }

  if (!env.GH_TOKEN) { err(`pr-preview: ${which} needs GH_TOKEN (the token of the job)`); return 2; }
  try {
    if (which === 'dispatch') {
      const ref = safeRef(value(argv, 'ref'));
      if (!ref) { err('pr-preview: dispatch needs --ref=<default branch> (a plain branch name)'); return 2; }
      await dispatchDeploy(makeClient(repo), ref);
      log(`pr-preview: the Pages deploy was started on ${ref}.`);
      return 0;
    }
    if (which === 'comment') {
      if (!number) { err('pr-preview: comment needs --number=<pull request>'); return 2; }
      try {
        const url = previewUrl({ repo, domain: config ? resolveOptions({ config }).domain : undefined, number });
        const tr = translator(pickLanguage({ config }));
        const r = await upsertComment(makeClient(repo), number, `${tr('cli.preview.comment', { url })}${previewNotes({ config, env })}${compareNote({ config, env, sha: headOf(env) })}`);
        log(`pr-preview: the comment under PR #${number} is ${r} (${url}).`);
      } catch (e) { log(`::warning::pr-preview: the comment under PR #${number} was not written: ${short(e)}`); }
      return 0;
    }
    if (which === 'open') { // T143 (#1306): a private project without Pages
      if (!number) { err('pr-preview: open needs --number=<pull request>'); return 2; }
      const sha = headOf(env);
      try { log(`pr-preview: the comment under PR #${number} is ${await commentApp({ gh: makeClient(repo), number, config, env, preview: true, sha, more: compareNote({ config, env, sha }) })}.`); } catch (e) { log(`::warning::pr-preview: the comment under PR #${number} was not written: ${short(e)}`); }
      return 0;
    }
    // remove / sweep: the only steps that delete from the branch
    const access = gitAccess({ env, log });
    let numbers;
    if (which === 'remove') {
      if (!number) { err('pr-preview: remove needs --number=<pull request>'); return 2; }
      numbers = [number];
    } else {
      const open = await openPrNumbers(makeClient(repo)); // read BEFORE anything is deleted: a failed or cut-off list throws and nothing is removed
      const f = fetchPreviews({ url: access.url, env: access.env, git });
      try { numbers = f ? previewNumbers(f.dir).filter((n) => !open.has(n)) : []; } finally { f?.drop(); }
    }
    const r = numbers.length ? removePreviews({ numbers, url: access.url, env: access.env, git }) : { status: 'unchanged', removed: [] };
    out({ changed: String(r.status === 'published') });
    log(r.status === 'published' ? `pr-preview: removed ${r.removed.map((n) => `${n}/`).join(', ')} from the branch teamwain-previews; the site must be deployed again.` : 'pr-preview: nothing to remove.');
    return 0;
  } catch (e) { err(`pr-preview: ${which}: ${short(e)}`); return 1; }
}
