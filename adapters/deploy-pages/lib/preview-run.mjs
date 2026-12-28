// Runner of the PR preview (T52a, #586; T52b, #587). Called by the workflows `pr-preview.yml`, `pr-preview-cleanup.yml` and `deploy-pages.yml` through the task `pr-preview` (scripts/workflows/run-task.mjs; thin CLI: bin/pr-preview.mjs).
//   node adapters/deploy-pages/bin/pr-preview.mjs --which=gate|stage|app|publish|bundle|dispatch|comment|open|remove|sweep [--number=<pr>] [--site=<folder>] [--ref=<branch>] [--github-output]
// gate    = is a preview wanted? Reads teamwain.config.json of the DEFAULT branch (a PR cannot switch itself on): profile web-pwa / web-auth and `app.previews` not false. Output `on`; with GH_TOKEN also `state`: `file` = a private project without Pages (T143, app-link.mjs), `pages` = as always.
// app     = only with `state=file`: the build as ONE file instead of the stage. Outputs `target`, `reason`. open = the comment with the link to it (APP_URL, APP_REASON, GH_TOKEN).
// stage   = after the build of the PR: copies the build folder to .teamwain-preview/site, refuses links / forbidden folders, makes the service worker safe. Output `ok`.
// publish = writes the downloaded site into the branch `teamwain-previews` as `pr-<N>/` (GH_TOKEN = the token of the job, GITHUB_REPOSITORY, GITHUB_SERVER_URL). Output `sha`.
// bundle  = (deploy-pages.yml, after the stage of the site) copies the branch `teamwain-previews` into `<site>/preview/` of the same deploy; `app.previews: false` = nothing is bundled; a failure only warns. Output `bundled`.
// dispatch = starts deploy-pages.yml on the default branch (`--ref`), so a new preview appears. comment = the ONE comment "Preview: <url>" under the PR (created, then updated). Both: GH_TOKEN.
// remove  = a closed PR: deletes `pr-<N>/` from the branch. sweep = the weekly cleanup: deletes every `pr-<N>/` whose PR is not open. Output `changed` (true = the site must be deployed again).
// Exit: 0 = done / nothing to do, 1 = a step failed, 2 = usage or config. Logs are English developer output; the token is never printed (it is masked before git sees it).
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { stageAppStep, whereToOpen } from './app-link.mjs';
import { resolveOptions } from './options.mjs';
import { STAGE_DIR, gateDecision, previewBase, prNumber, stagePreview } from './preview.mjs';
import { gitAccess, publishPreview, realGit } from './preview-publish.mjs';
import { OPS, opsMain } from './preview-ops.mjs';

export { gateDecision };
export const WHICH = Object.freeze(['gate', 'stage', 'app', 'publish', ...OPS]);
const value = (argv, k) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const short = (e) => String(e?.message ?? e).split('\n')[0].slice(0, 200);

export function main(argv = process.argv.slice(2), io = {}) {
  const { env = process.env, log = console.log, err = console.error, git = realGit, publish = publishPreview } = io;
  const which = value(argv, 'which');
  if (!WHICH.includes(which)) { err(`pr-preview: --which=${WHICH.join('|')} is required`); return 2; }
  const out = (facts) => { if (argv.includes('--github-output') && env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${Object.entries(facts).map(([k, v]) => `${k}=${v}`).join('\n')}\n`); };
  const number = prNumber(value(argv, 'number'));
  if (OPS.includes(which)) return opsMain(which, argv, { ...io, env, log, err, git, out, number }); // async: the caller awaits it

  if (which === 'publish') {
    const site = value(argv, 'site');
    if (!number || !site) { err('pr-preview: publish needs --number=<pull request> and --site=<folder>'); return 2; }
    if (!env.GH_TOKEN) { err('pr-preview: publish needs GH_TOKEN (the token of the job)'); return 2; }
    try {
      const access = gitAccess({ env, log });
      const r = publish({ site: resolve(site), number, url: access.url, env: access.env, git });
      out({ sha: r.sha, status: r.status });
      log(`pr-preview: ${r.status} ${r.path}/ (${r.files} files) on the branch teamwain-previews at ${r.sha.slice(0, 7)}`);
      return 0;
    } catch (e) { err(`pr-preview: ${short(e)}`); return 1; }
  }

  let config = null;
  let root = process.cwd();
  try {
    const file = resolve(value(argv, 'config') ?? 'teamwain.config.json');
    root = dirname(file);
    if (existsSync(file)) config = parseProjectConfig(JSON.parse(readFileSync(file, 'utf8')));
  } catch (e) { err(`pr-preview: the config cannot be read: ${short(e)}`); return 2; }

  if (which === 'gate') {
    const d = gateDecision(config);
    out({ on: String(d.on) });
    log(d.on ? `pr-preview: ${d.reason}` : `::notice::pr-preview: ${d.reason}; nothing to do, the run stays green.`);
    if (!d.on || !env.GH_TOKEN) return 0;
    const { makeClient = (repo) => ghClient({ token: env.GH_TOKEN, repo }) } = io;
    return whereToOpen(makeClient(env.GITHUB_REPOSITORY), env.GITHUB_REPOSITORY).then((state) => { out({ state }); log(`pr-preview: the preview opens from: ${state}`); return 0; });
  }
  if (which === 'app') {
    if (!config || !gateDecision(config).on) { out({ target: '', reason: '' }); log('::notice::pr-preview: no preview for this project.'); return 0; }
    try { stageAppStep({ root, config, out, log }); return 0; } catch (e) { err(`pr-preview: ${short(e)}`); return 1; }
  }
  // stage
  if (!number) { err('pr-preview: stage needs --number=<pull request>'); return 2; }
  if (!config || !gateDecision(config).on) { out({ ok: 'false' }); log('::notice::pr-preview: no preview for this project.'); return 0; }
  try {
    const { dir } = resolveOptions({ config });
    const r = stagePreview({ root, dir, number });
    out({ ok: String(r.ok) });
    if (!r.ok) { log(`::notice::pr-preview: nothing to preview (${r.reason}: the build left no ${dir}/index.html); the run stays green.`); return 0; }
    log(`pr-preview: staged ${r.files} files (${r.bytes} bytes) into ${STAGE_DIR}; service worker: ${r.sw}; base ${previewBase(env.GITHUB_REPOSITORY?.split('/')[1] ?? '<repo>', number)}`);
    return 0;
  } catch (e) { err(`pr-preview: ${short(e)}`); return 1; }
}
