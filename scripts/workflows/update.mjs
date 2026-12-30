#!/usr/bin/env node
// scripts/workflows/update.mjs - the task `update` of `teamwain-lib-update.yml` (T12c, #267): the weekly "is there a newer teamwain?" check of a project.
//   node scripts/workflows/run-task.mjs update
// 1. reads the exact pins (`uses: <owner>/teamwain/...@vX.Y.Z`) of the installed `.github/workflows/*.yml` of the checkout (the default branch),
// 2. asks the PUBLIC API for the latest release (no token: a failure is a ::warning:: and exit 0 - GitHub being down must not turn a project red),
// 3. newer release: with the optional secret TEAMWAIN_UPDATE_TOKEN a ready pull request (path b; T31a: the whole `migrate` + `sync` when the render step left a JSON, else only the pins), otherwise - and when the PR fails - the ONE issue with the plain-words
//    changelog and the clicks (path a; GITHUB_TOKEN may not change `.github/workflows/`). Up to date: an open update issue is closed.
//    T262 (#1593): the version of the project = the lower of the pins and of `.teamwain/manifest.json`. New pins with an old manifest = an unfinished update (`pins.rest`): the same PR brings the rest, or the issue says how to get it.
// Everything from the release (text, tag, URL) is DATA: validated, cut, never interpolated into a shell. exit 2 = bad input (no token / config), 0 otherwise.
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ghClient } from '#core/github/gh.mjs';
import { BEGINNER_REPO_REF } from '#core/github/ruleset.mjs';
import { DEFAULT_LANGUAGE, isLanguage, t } from '#core/i18n/index.mjs';
import { takeoverLost, takeoverLostText } from '#core/init/takeover-state.mjs';
import { loadProject } from '#core/init/project.mjs';
import { LATEST_RELEASE_URL, MAX_FILES, UPDATE_LABEL, UPDATE_LABEL_COLOR, UPDATE_TOKEN_ENV } from '#core/update/constants.mjs';
import { isExact } from '#core/update/sync-limits.mjs';
import { SHA_PIN, parseTag, hasShaPins, pinsOf } from '#core/update/version.mjs';
import { classifyProject, manifestVersion } from '#core/update/installed.mjs';
import { olderReleaseCommits, releaseCommit } from '#core/update/release-sha.mjs';
import { hasMarker, planUpdate, restRefused, updateIssue } from '#core/update/plan.mjs';
import { openUpdatePr } from '#core/update/pr.mjs';
import { SyncRefused, openSyncPr, parseSyncResult, updatePrRefused } from '#core/update/sync-pr.mjs';

const isBot = (u) => u?.type === 'Bot';
const fail = (out, msg) => { out(`::error::update: ${msg}`); return 2; };
const WF_FILE = /^[A-Za-z0-9._-]+\.ya?ml$/;

/** The installed workflow files of the checkout (a plain directory listing; names are validated again before they become links). */
export function readWorkflows(root) {
  const dir = join(root, '.github', 'workflows');
  let names = [];
  try { names = readdirSync(dir).filter((f) => WF_FILE.test(f)).sort().slice(0, MAX_FILES * 2); } catch { /* no workflows installed */ }
  return names.map((name) => { const bytes = readFileSync(join(dir, name)); return { name, text: bytes.toString('utf8'), exact: isExact(bytes) }; });
}

/** The latest release without a token. `null` = cannot be read or has no exact tag (the caller warns and stops). */
export async function fetchLatest(fetchImpl = fetch) {
  try {
    const res = await fetchImpl(LATEST_RELEASE_URL, { headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'teamwain-update' } });
    if (!res.ok) return null;
    const r = await res.json();
    if (!parseTag(r?.tag_name)) return null;
    return { tag: r.tag_name, url: typeof r.html_url === 'string' ? r.html_url : '', body: typeof r.body === 'string' ? r.body : '' };
  } catch { return null; }
}

/** The JSON of the step `update-render` (data, checked again here). Missing / for another release = `null`; a broken one is a warning and `null` too. */
export function readSyncResult(file, tag, out = console.log) {
  if (!file) return null;
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return null; }
  try { return parseSyncResult(text, tag); } catch (e) {
    if (e instanceof SyncRefused) throw e; // a file refused by name: the caller says which and why in the issue (no silent "only the pins")
    out(`::warning::update: the prepared full update is not usable (${String(e?.message ?? e).split('\n')[0].slice(0, 120)}); only the pins are updated`); return null; }
}

async function ensureLabel(gh, repo) {
  try { await gh.call('GET', `/repos/${repo}/labels/${encodeURIComponent(UPDATE_LABEL)}`); } catch (e) { if (e?.status === 404) await gh.call('POST', `/repos/${repo}/labels`, { name: UPDATE_LABEL, color: UPDATE_LABEL_COLOR }); else throw e; }
}

/** The update issues of the factory (label + marker + written by a bot), newest first, open and closed. */
async function findIssues(gh, repo) {
  const list = await gh.paginate(`/repos/${repo}/issues?state=all&labels=${encodeURIComponent(UPDATE_LABEL)}`);
  return list.filter((i) => !i.pull_request && isBot(i.user) && hasMarker(i.body)).sort((a, b) => b.number - a.number).map((i) => ({ number: i.number, state: i.state, title: i.title, body: i.body }));
}

/**
 * @param {{ argv?: string[], env?: object, client?: object, patClient?: object, fetchImpl?: Function, out?: (line: string) => void, summary?: (text: string) => void }} o `client` / `patClient` / `fetchImpl` are injected by the tests
 * @returns {Promise<number>} the exit code
 */
export async function run({ env = process.env, client, patClient, fetchImpl, out = console.log, summary } = {}) {
  const root = env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || process.cwd();
  let project;
  try { project = loadProject(root); } catch (e) { return fail(out, String(e.message).split('\n')[0]); }
  const { project: p } = project.config;
  if (env.GITHUB_REPOSITORY && env.GITHUB_REPOSITORY.toLowerCase() !== p.repo.toLowerCase()) return fail(out, `this run is in ${env.GITHUB_REPOSITORY}, the config is for ${p.repo}`);
  const lang = isLanguage(p.language) ? p.language : DEFAULT_LANGUAGE;
  if (takeoverLost(root) === 'lost') return fail(out, takeoverLostText(lang, 'lost')); // T94j: nothing is offered or written
  let gh = client;
  if (!gh) {
    if (!env.GITHUB_TOKEN) return fail(out, 'GITHUB_TOKEN is missing');
    gh = ghClient({ token: env.GITHUB_TOKEN, repo: p.repo });
  }
  const release = await fetchLatest(fetchImpl);
  if (!release) { out('::warning::update: the latest release of teamwain cannot be read (no exact tag or the API is unreachable); nothing was changed'); return 0; }
  const files = readWorkflows(root);
  // T24a (#565): a project pinned to a SHA follows the commit of the release (looked up only then: one more public call)
  if (hasShaPins(files)) {
    release.sha = await releaseCommit(release.tag, fetchImpl);
    // unknown commit = unknown state of the SHA pins: "up to date" would close the open issue for good, so nothing is written at all
    if (!release.sha) { out(`::warning::update: the commit of ${release.tag} cannot be read and the project has SHA pins; nothing was changed`); return 0; }
    // another SHA than the latest: only a commit of an older release (or an older note) may be moved
    if (files.some(({ text }) => pinsOf(text).some((r) => SHA_PIN.test(r) && r !== release.sha))) {
      release.olderShas = await olderReleaseCommits(release.tag, fetchImpl);
      if (!release.olderShas) { out('::warning::update: the list of older releases cannot be read and the project has another SHA pin; nothing was changed'); return 0; }
    }
  }
  const pins = classifyProject(files, release.tag, manifestVersion(root), { latestSha: release.sha, olderShas: release.olderShas, warn: (text) => out(`::warning::update: ${text}`) });
  for (const u of pins.unknown ?? []) out(`::warning::update: ${u.file} pins ${u.sha}, which is not the commit of a known release; it is left as it is`);
  // neither outdated nor provably up to date: an open issue is not closed
  if (pins.unknown && pins.status !== 'outdated') return 0;
  const done = (text) => { out(`update: ${text}`); summary?.(`### teamwain update\n\n${t('update.summary', { status: text }, lang)}\n`); };
  try {
    const issues = await findIssues(gh, p.repo);
    let fallbackWhy;
    const again = env.GITHUB_EVENT_NAME === 'workflow_dispatch'; // a person asks: the run ends with a pull request or an issue, whatever was closed before
    if (pins.status === 'outdated' && env[UPDATE_TOKEN_ENV]) {
      try {
        const pat = patClient ?? ghClient({ token: env[UPDATE_TOKEN_ENV], repo: p.repo });
        // the person refused the rest (closed its issue or its pull request): the weekly run leaves them alone, only "Run workflow" asks again
        if (pins.rest && !again && (restRefused(issues, release.tag) || await updatePrRefused({ gh: pat, repo: p.repo, tag: release.tag }))) {
          done(`${release.tag} - the rest of the update was refused, nothing to do`);
          return 0;
        }
        const sync = readSyncResult(env.TEAMWAIN_SYNC_JSON, release.tag, out); // T31a: the whole `migrate` + `sync` of the new version, rendered WITHOUT the token; none = the pins only (as before)
        if (pins.rest && !sync) throw new SyncRefused('whyRest'); // the pins are new already: a PR with the pins only would be empty
        const changed = files.filter((f) => f.exact && pins.outdated.some((o) => o.file === f.name));
        const pr = sync ? await openSyncPr({ gh: pat, repo: p.repo, base: p.defaultBranch, result: sync, release, current: pins.current, lang, rest: pins.rest, again, pinFiles: changed.map((f) => ({ path: `.github/workflows/${f.name}`, text: f.text })) }) : await openUpdatePr({ gh: pat, repo: p.repo, base: p.defaultBranch, files: changed, release, lang, again });
        const open = issues.find((i) => i.state === 'open');
        if (open) await gh.call('POST', `/repos/${p.repo}/issues/${open.number}/comments`, { body: `PR #${pr.number}` }).catch(() => {});
        done(`${release.tag} - pull request #${pr.number} (${pr.action})`);
        return 0;
      } catch (e) { fallbackWhy = (e instanceof SyncRefused ? t(`update.${e.key}`, e.params, lang) : String(e?.message ?? e)).split('\n')[0].replace(/\s+/g, ' ').slice(0, e instanceof SyncRefused ? 300 : 120).replaceAll(env[UPDATE_TOKEN_ENV], '***'); out(`::warning::update: the pull request did not work out (${fallbackWhy}); falling back to the issue`); }
    }
    const issue = pins.status === 'outdated' ? updateIssue({ repo: p.repo, branch: p.defaultBranch, release, current: pins.current, outdated: pins.outdated, lang, fallbackWhy, rest: pins.rest, beginner: project.config.workflows?.repoRef === BEGINNER_REPO_REF }) : null;
    const plan = planUpdate({ issues, status: pins.status, rest: pins.rest, again, issue, latest: release.tag, current: pins.current, lang });
    if (plan.action === 'create') {
      await ensureLabel(gh, p.repo);
      const made = await gh.call('POST', `/repos/${p.repo}/issues`, { title: plan.title, body: plan.body, labels: [UPDATE_LABEL] });
      done(`${release.tag} - created the issue #${made?.number ?? '?'}`);
    } else if (plan.action === 'update') {
      await gh.call('PATCH', `/repos/${p.repo}/issues/${plan.number}`, { title: plan.title, body: plan.body });
      done(`${release.tag} - updated the issue #${plan.number}`);
    } else if (plan.action === 'close') {
      await gh.call('POST', `/repos/${p.repo}/issues/${plan.number}/comments`, { body: plan.comment });
      await gh.call('PATCH', `/repos/${p.repo}/issues/${plan.number}`, { state: 'closed', state_reason: 'completed' });
      done(`up to date - closed the issue #${plan.number}`);
    } else done(pins.status === 'none' ? 'no exact version pin to compare, nothing to do' : `${release.tag} - nothing to change (${pins.status})`);
    return 0;
  } catch (e) {
    const why = String(e?.message ?? e).split('\n')[0].slice(0, 200);
    out(`::warning::update: nothing was written (${why}). The workflow needs \`issues: write\` and \`contents: read\`.`);
    summary?.(`### teamwain update\n\nNothing was written: ${why}\n`);
    return 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  process.exitCode = await run({ summary: file ? (text) => appendFileSync(file, text) : undefined });
}
