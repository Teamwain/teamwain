#!/usr/bin/env node
// scripts/workflows/undo.mjs - the task `undo` of `teamwain-lib-undo.yml` (T12b, #266): "undo the last change" with one tap.
//   node scripts/workflows/run-task.mjs undo            (the choice comes from the env TEAMWAIN_UNDO_PR: empty / `latest` = the last merged change, or the number of a pull request)
// It prepares a REVERT PULL REQUEST (GitHub's own `revertPullRequest`); it never pushes, never force-pushes and never writes to the default branch. The revert goes through the normal gate
// (checks, the approval of risk B) like any other change. A conflict (later changes touch the same places) or a refusal = a message in plain words and NOTHING is changed.
// The input is DATA: only digits / `latest` are accepted. The title of the original PR is cut, cleaned and used only in the body. No secret is read, printed or sent anywhere.
// T12b2 (#299): a PR made by the workflow token does not start `pull_request` runs, so right after creating it the task starts the gate (`pr-tests.yml`) by `workflow_dispatch` on the revert branch (the workflow token
// may do that); the result is the check `PR testy` on the head commit of the PR. With the optional secret TEAMWAIN_UNDO_TOKEN (like TEAMWAIN_UPDATE_TOKEN) the PR is made by that token: the checks start normally, no dispatch.
// Exit: 0 = done / already there / nothing to undo, 1 = could not be undone (the message says why, nothing changed), 2 = bad setup (no token, wrong repository).
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ghClient } from '#core/github/gh.mjs';
import { DEFAULT_LANGUAGE, isLanguage, t } from '#core/i18n/index.mjs';
import { loadProject } from '#core/init/project.mjs';

export const UNDO_ENV = 'TEAMWAIN_UNDO_PR';
export const UNDO_TOKEN_ENV = 'TEAMWAIN_UNDO_TOKEN';
/** The gate caller (templates/workflows/pr-tests.yml) the revert PR is checked by, and the dispatch endpoint of it. */
export const GATE_FILE = 'pr-tests.yml';
/** Marker of the revert PRs of this task (one per undone change); only a PR written by a bot with it counts. */
export const UNDO_MARKER = (n) => `<!-- teamwain-undo v1 pr=${n} -->`;
export const MAX_TITLE = 80;
const LOOKBACK = 50, MAX_PAGES = 10;
const PR_NUMBER = /^[1-9][0-9]{0,8}$/;
const REVERT = 'mutation($id: ID!, $title: String!, $body: String!) { revertPullRequest(input: { pullRequestId: $id, title: $title, body: $body, draft: false }) { revertPullRequest { number url headRefName } } }';

const isBot = (u) => u?.type === 'Bot';
const oneLine = (e, secret) => { const m = String(e?.message ?? e).split('\n')[0].replace(/\s+/g, ' ').slice(0, 160); return secret ? m.replaceAll(secret, '***') : m; };
const fail = (out, msg) => { out(`::error::undo: ${msg}`); return 2; };

/** `{ kind: 'latest' }`, `{ kind: 'number', number }`, or `null` for anything else (nothing is guessed from a free text). */
export function parseChoice(raw) {
  const v = String(raw ?? '').trim().replace(/^#/, '');
  if (v === '' || v.toLowerCase() === 'latest') return { kind: 'latest' };
  return PR_NUMBER.test(v) ? { kind: 'number', number: Number(v) } : null;
}

/** A title of a person made safe for a body: one line, cut, no HTML, no @mention, no backtick. */
export function cleanTitle(v) {
  return String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[<>`]/g, '').replace(/@/g, '@​').trim().slice(0, MAX_TITLE);
}

/** The latest merged PR of the default branch among the closed ones (by merge time), or null. */
export function lastMerged(closed, branch) {
  const merged = (Array.isArray(closed) ? closed : []).filter((p) => p?.merged_at && p.base?.ref === branch && Number.isSafeInteger(p.number));
  return merged.sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at))[0] ?? null;
}

export function undoBody(pr, lang) {
  const n = pr.number;
  const lines = [UNDO_MARKER(n), t('undo.prIntro', { number: n, link: pr.html_url }, lang)];
  const title = cleanTitle(pr.title);
  if (title) lines.push(t('undo.prWhat', { title }, lang));
  lines.push(t('undo.prNext', { number: n }, lang), t('undo.prChecks', {}, lang));
  return lines.join('\n\n');
}

/** An open revert PR of this task for the change (written by a bot, with the marker), or null: a second tap makes no second PR. */
async function findOpenUndo(gh, repo, n, trustedLogin) {
  const list = await gh.paginate(`/repos/${repo}/pulls?state=open`);
  const hit = list.find((p) => (isBot(p.user) || (trustedLogin && p.user?.login === trustedLogin)) && String(p.body ?? '').includes(UNDO_MARKER(n)));
  return hit ? { number: hit.number, url: hit.html_url } : null;
}

/** The PR to undo: `{ pr }` or `{ say }` (the key of the plain-words message). */
async function pick(gh, repo, branch, choice) {
  if (choice.kind === 'number') {
    let pr;
    try { pr = await gh.call('GET', `/repos/${repo}/pulls/${choice.number}`); } catch (e) { if (e?.status === 404) return { say: 'notFound', vars: { number: choice.number } }; throw e; }
    if (!pr?.merged_at || pr.base?.ref !== branch) return { say: 'notMerged', vars: { number: choice.number, branch } };
    return { pr };
  }
  // The list goes by the last touch, not by the merge: a comment moves an old change up. A merge is a touch too, so whatever was not touched since the best merge found was merged before it.
  for (let page = 1, closed = []; page <= MAX_PAGES; page += 1) {
    const got = await gh.call('GET', `/repos/${repo}/pulls?state=closed&base=${encodeURIComponent(branch)}&sort=updated&direction=desc&per_page=${LOOKBACK}&page=${page}`);
    closed = [...closed, ...got];
    const pr = lastMerged(closed, branch);
    if (got.length < LOOKBACK || (pr && Date.parse(got.at(-1).updated_at) <= Date.parse(pr.merged_at))) return pr ? { pr } : { say: 'nothing', vars: { branch } };
  }
  return { say: 'unsure', vars: {} };
}

/** GitHub says a revert cannot be made as an error (GraphQL answers HTTP 200 with `errors`): a conflict or a refusal, never a crash. */
async function revert(gh, pr, lang) {
  const r = await gh.call('POST', '/graphql', { query: REVERT, variables: { id: pr.node_id, title: t('undo.prTitle', { number: pr.number }, lang), body: undoBody(pr, lang) } });
  const made = r?.data?.revertPullRequest?.revertPullRequest;
  if (Number.isSafeInteger(made?.number)) return { ok: true, number: made.number, url: made.url, branch: typeof made.headRefName === 'string' ? made.headRefName : '' };
  const why = String(r?.errors?.[0]?.message ?? 'no answer').replace(/\s+/g, ' ').slice(0, 160);
  return { ok: false, why, conflict: /conflict|could not be reverted|cannot be reverted|not be cleanly/i.test(why) };
}

/** Starts the gate on the revert branch. `'started'` | `'failed'`; never throws (the revert PR is made, the dispatch is the bonus that makes its checks appear). */
export async function dispatchGate(gh, repo, branch) {
  if (!branch || !/^[A-Za-z0-9_./-]+$/.test(branch) || branch.includes('..')) return 'failed';
  try { await gh.call('POST', `/repos/${repo}/actions/workflows/${GATE_FILE}/dispatches`, { ref: branch }); return 'started'; } catch { return 'failed'; }
}

/**
 * @param {{ env?: object, client?: object, out?: (line: string) => void, summary?: (text: string) => void }} o `client` / `patClient` are injected by the tests
 * @returns {Promise<number>} the exit code
 */
export async function run({ env = process.env, client, patClient, out = console.log, summary } = {}) {
  const root = env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || process.cwd();
  let project;
  try { project = loadProject(root); } catch (e) { return fail(out, String(e.message).split('\n')[0]); }
  const { project: p } = project.config;
  if (env.GITHUB_REPOSITORY && env.GITHUB_REPOSITORY.toLowerCase() !== p.repo.toLowerCase()) return fail(out, `this run is in ${env.GITHUB_REPOSITORY}, the config is for ${p.repo}`);
  const lang = isLanguage(p.language) ? p.language : DEFAULT_LANGUAGE;
  const say = (key, vars = {}) => t(`undo.${key}`, vars, lang);
  const finish = (code, key, vars, status) => {
    const text = say(key, vars);
    out(code === 0 ? `undo: ${text}` : `::error::undo: ${text}`);
    summary?.(`### teamwain undo\n\n${say('summary', { status: status ?? text })}\n\n${text}\n`);
    return code;
  };
  const choice = parseChoice(env[UNDO_ENV]);
  if (!choice) return finish(1, 'badInput');
  let gh = client;
  if (!gh) {
    if (!env.GITHUB_TOKEN) return fail(out, 'GITHUB_TOKEN is missing');
    gh = ghClient({ token: env.GITHUB_TOKEN, repo: p.repo });
  }
  try {
    const found = await pick(gh, p.repo, p.defaultBranch, choice);
    if (!found.pr) return finish(found.say === 'nothing' ? 0 : 1, found.say, found.vars);
    const pr = found.pr;
    if (!pr.merge_commit_sha || typeof pr.node_id !== 'string') return finish(1, 'noCommit', { number: pr.number });
    // the optional token (TEAMWAIN_UNDO_TOKEN): the PR is made by it, so the checks start by themselves; a failure of it falls back to the workflow token (the dispatch below)
    const tok = env[UNDO_TOKEN_ENV];
    const patGh = tok ? (patClient ?? ghClient({ token: tok, repo: p.repo })) : null;
    let patLogin = null;
    if (patGh) { try { patLogin = (await patGh.call('GET', '/user'))?.login ?? null; } catch { /* an app token has no user: its PRs are by a Bot */ } }
    const open = await findOpenUndo(gh, p.repo, pr.number, patLogin);
    if (open) return finish(0, 'exists', { number: pr.number, undo: open.number, url: open.url });
    let made = null;
    let viaToken = false;
    if (patGh) {
      try { made = await revert(patGh, pr, lang); viaToken = made.ok; } catch (e) { made = { ok: false, why: oneLine(e, tok), conflict: false }; }
      if (!made.ok && !made.conflict) { out(`::warning::undo: the revert with ${UNDO_TOKEN_ENV} did not work out (${oneLine(made.why, tok)}); trying the workflow token`); made = null; }
    }
    if (!made) made = await revert(gh, pr, lang);
    if (!made.ok) return finish(1, made.conflict ? 'conflict' : 'refused', { number: pr.number, why: made.why });
    try { await gh.call('POST', `/repos/${p.repo}/issues/${pr.number}/comments`, { body: say('originalComment', { undo: made.number }) }); } catch { /* the comment is a bonus: the revert PR is made */ }
    if (viaToken) return finish(0, 'created', { number: pr.number, undo: made.number, url: made.url });
    const branch = made.branch || (await gh.call('GET', `/repos/${p.repo}/pulls/${made.number}`).then((x) => x?.head?.ref ?? '', () => ''));
    const gate = await dispatchGate(gh, p.repo, branch);
    return finish(0, gate === 'started' ? 'createdChecks' : 'createdNoChecks', { number: pr.number, undo: made.number, url: made.url });
  } catch (e) {
    const why = String(e?.message ?? e).split('\n')[0].replace(/\s+/g, ' ').slice(0, 160);
    return finish(1, 'refused', { why });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  process.exitCode = await run({ summary: file ? (text) => appendFileSync(file, text) : undefined });
}
