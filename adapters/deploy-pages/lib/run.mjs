// Runner of the deploy adapter `pages` (T10d, #256). Called by the workflow `deploy-pages.yml` through the task `deploy-pages` (scripts/workflows/run-task.mjs).
//   node adapters/deploy-pages/bin/deploy-pages.mjs --which=stage|comment|open|enable [--config=teamwain.config.json] [--github-output]
// stage   = checks the build output and puts the dashboard slot into it; outputs `deploy` (true|false), `dir` and `ok` (true = there is an app to open). A project that never had an app is SKIPPED (or gets the dashboard only) with a message.
//           No first page in the build while an app is already out there = exit 1 and nothing is published: the app must not disappear (T263, live-app.mjs).
//           With GH_TOKEN it first asks GitHub: a private project without Pages publishes nothing and gets the app as ONE file instead (T143, app-link.mjs; outputs `target` and `reason`).
// open    = the comment with the link to that file under the merged PR (APP_URL, APP_REASON and the same as `comment`).
// comment = after the deploy: "Open your app: <url>" under the merged PR of the commit (PAGES_URL, GITHUB_SHA, GITHUB_REPOSITORY, GH_TOKEN = the token of the workflow).
// enable  = turns Pages on (source GitHub Actions) through the API; a refusal prints the settings page (exit 0: it is a manual step, not a failure).
// Exit: 0 = done / skipped, 1 = a step failed, 2 = usage or config. No secret is read or printed: only the GITHUB_TOKEN of the job.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { pickLanguage, translator } from '#core/i18n/index.mjs';
import { activeProfile } from '#core/profiles/gate.mjs';
import { ADDRESS_FILE } from '#core/template/starter-web.mjs';
import { commentApp, stageAppStep, whereToOpen } from './app-link.mjs';
import { addDirectAddress, directAddressLine } from './direct-address.mjs';
import { enablePages } from './enable.mjs';
import { NO_WEB_PROFILES, liveApp } from './live-app.mjs';
import { resolveOptions } from './options.mjs';
import { hasApp, stagePages } from './stage.mjs';

export const WHICH = Object.freeze(['stage', 'comment', 'open', 'enable']);
const value = (argv, k) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const short = (e) => String(e?.message ?? e).split('\n')[0].slice(0, 200);

/** https URL without credentials and fragment (what the comment may link to). */
export function safeUrl(v) {
  try { const u = new URL(String(v)); return u.protocol === 'https:' && !u.username && !u.password && !u.hash && String(v).length <= 300 ? u.toString() : null; } catch { return null; }
}

/** The merged PR of a commit (the first one whose merge commit is `sha`, else the first merged one); `null` = a direct push. */
export async function mergedPrOf(gh, repo, sha) {
  const prs = await gh.call('GET', `/repos/${repo}/commits/${sha}/pulls?per_page=10`);
  const list = (Array.isArray(prs) ? prs : []).filter((p) => p?.merged_at);
  return (list.find((p) => p.merge_commit_sha === sha) ?? list[0])?.number ?? null;
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const { env = process.env, log = console.log, err = console.error, makeClient = (repo) => ghClient({ token: env.GH_TOKEN, repo }) } = io;
  const which = value(argv, 'which');
  if (!WHICH.includes(which)) { err(`deploy-pages: --which=${WHICH.join('|')} is required`); return 2; }
  let config; let root; let o;
  try {
    const file = resolve(value(argv, 'config') ?? 'teamwain.config.json');
    root = dirname(file);
    config = parseProjectConfig(JSON.parse(readFileSync(file, 'utf8')));
    o = resolveOptions({ config });
  } catch (e) { err(`deploy-pages: ${short(e)}`); return 2; }
  const tr = translator(pickLanguage({ config }));
  const repo = env.GITHUB_REPOSITORY || config.project.repo;
  const out = (facts) => { if (argv.includes('--github-output') && env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${Object.entries(facts).map(([k, v]) => `${k}=${v}`).join('\n')}\n`); };
  if (which === 'stage') {
    if (env.GH_TOKEN && (await whereToOpen(makeClient(repo), repo)) === 'file') {
      out({ deploy: 'false', dir: o.dir });
      try { stageAppStep({ root, config, out, log, keep: true }); return 0; } catch (e) { err(`deploy-pages: ${short(e)}`); return 1; }
    }
    const app = hasApp({ root, dir: o.dir });
    if (!app) {
      const live = await liveApp({ gh: env.GH_TOKEN ? makeClient(repo) : null, repo, domain: o.domain, fetchPage: io.fetchPage, pause: io.pause });
      // nobody could look (a sign-in, an outage, a domain without DNS): only a project of a kind that never has a web goes on, so it does not stay red for ever
      const stop = live === 'live' ? 'live' : live !== 'none' && !NO_WEB_PROFILES.includes(activeProfile(config)) ? 'unknown' : null;
      if (stop) { out({ deploy: 'false', dir: o.dir, ok: 'false' }); err(`::error::${tr(`cli.pages.stop.${stop}`, { dir: o.dir })}`); return 1; }
    }
    let r; let direct = null;
    try {
      r = stagePages({ root, dir: o.dir, uiDir: o.uiDir, domain: o.domain });
      if (r.deploy) direct = directAddressLine(addDirectAddress(resolve(root, o.dir), repo)); // T235
    } catch (e) { err(`deploy-pages: ${short(e)}`); return 1; }
    out({ deploy: String(r.deploy), dir: r.dir, ok: String(app) });
    if (!r.deploy) { log(`::notice::${tr(`cli.pages.skip.${r.reason}`, { dir: o.dir })}`); return 0; }
    if (!app) log(`::warning::${tr('cli.pages.noApp', { dir: o.dir })}`);
    log(tr(`cli.pages.ui.${r.ui}`, { dir: o.dir, uiDir: o.uiDir }));
    if (r.cname) log(tr(`cli.pages.cname.${r.cname}`, { dir: o.dir, domain: o.domain })); // T18c
    if (direct) log(direct);
    return 0;
  }
  if (which === 'enable') {
    if (!env.GH_TOKEN) { err('deploy-pages: enable needs GH_TOKEN (a token that may administer the repository)'); return 2; }
    let r;
    try { r = await enablePages(makeClient(repo), repo); } catch (e) { err(`deploy-pages: ${short(e)}`); return 1; }
    log(tr(`cli.pages.enable.${r.status}`, { url: r.url, settings: r.settings }));
    return 0;
  }
  if (which === 'open') { // a comment that could not be written never makes the run red: the app is built and saved
    if (!/^[0-9a-f]{40}$/.test(env.GITHUB_SHA ?? '')) { err('deploy-pages: GITHUB_SHA is not a commit id'); return 2; }
    try {
      const gh = makeClient(repo);
      const number = await mergedPrOf(gh, repo, env.GITHUB_SHA);
      if (number === null) { log('open-app: a direct push, there is no pull request to write under; the file is on the page of this run.'); return 0; }
      log(`open-app: the comment under PR #${number} is ${await commentApp({ gh, number, config, env, preview: false, phone: existsSync(join(root, ADDRESS_FILE)) })}.`);
    } catch (e) { log(`::warning::open-app: the comment was not written: ${short(e)}`); }
    return 0;
  }
  // comment
  const url = safeUrl(env.PAGES_URL);
  if (!url) { err('deploy-pages: PAGES_URL is not an https address (nothing to announce)'); return 1; }
  if (!/^[0-9a-f]{40}$/.test(env.GITHUB_SHA ?? '')) { err('deploy-pages: GITHUB_SHA is not a commit id'); return 2; }
  try {
    const gh = makeClient(repo);
    const number = await mergedPrOf(gh, repo, env.GITHUB_SHA);
    if (number === null) { log(tr('cli.pages.comment.noPr', { url })); return 0; }
    const body = tr('cli.pages.comment', { url });
    // T281: a run that finishes the work of a replaced push may come here again for the same PR. No answer = the comment is written: twice is better than never.
    const there = await gh.call('GET', `/repos/${repo}/issues/${number}/comments?per_page=100`).catch(() => []);
    if (!(Array.isArray(there) && there.some((c) => c?.body?.trim() === body.trim()))) await gh.call('POST', `/repos/${repo}/issues/${number}/comments`, { body });
    log(tr('cli.pages.comment.done', { number }));
    return 0;
  } catch (e) { err(`deploy-pages: ${short(e)}`); return 1; }
}
