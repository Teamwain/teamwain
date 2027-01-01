// core/ui/pulpit.mjs — the part `pulpit` of `status.json` (T28e, #471): what the person has to do after the installation.
// PUBLIC document (GitHub Pages): numbers, plain https links to GitHub and short sentences from the catalog `ui`; never a title of an issue / PR, never a secret.
// Every action is a LINK to the place on GitHub where the EXISTING mechanism lives (the PR page, the idea form, the state issue); the dashboard writes nothing.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { FAILURE_LABEL, IDEA_LABEL } from '#core/human/constants.mjs';
import { IDEA_FORM_FILE } from '#core/template/build.mjs';
import { countsAsChatOk, editedReviewText, hasRole, isEdited, isTeam, refsAuthors } from '#core/approval/team.mjs';
import { isActor } from '#core/approval/recenzent-code.mjs';
import { accepts, startsWithMark } from '#core/protocol/tokens.mjs';
import { parseRefs } from '#core/train/touches-scope.mjs';
import { KEEPALIVE_FILE, hasWatchedJob, isWatched, jobName, readWorkflowStates, usesKeepalive, workflowUrl } from '#core/doctor/checks-inactivity.mjs';
import { WORKFLOWS_DIR, readWorkflowDir } from '#core/doctor/facts.mjs';
import { advisorOf, isAdvisorUrl } from './extras.mjs';
import { TOKEN_LIKE, httpsUrl } from './status.mjs';
import { buildRuleProposals, ruleProblems } from './rules-card.mjs';
import { secondLook, secondLookProblems } from './second-look.mjs';
import { secondWait } from './second-wait.mjs';
import { secondOf } from '#core/dispatch/dispatch-recenzent.mjs';

export const MAX_APPROVALS = 5;
/** T41g (#864): the most switched-off jobs the card lists. */
export const MAX_ASLEEP = 10;
const MAX_JOB_NAME = 200;
export const MAX_LOOKS = 2;
export const CHECK_NAMES = Object.freeze(['tests', 'review', 'look']);
export const CHECK_STATES = Object.freeze(['ok', 'fail', 'pending', 'unknown']);
/** The link of the card "ChatGPT as the checker" that T243 replaced: no longer written, only accepted in an older document. */
export const CODEX_URL = 'https://chatgpt.com/codex';
const FAIL = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure']);
const MAX_FILES = 100000;
const COMMENTS_PAGE = 100;
/** A team asks for the author of each linked issue; a body with more links is not followed (the body is data). */
const MAX_REF_AUTHORS = 3;
/** A link to GitHub itself (the places of the existing mechanisms: a change, an issue, the repository settings). */
const githubUrl = (u) => { const s = httpsUrl(u); return s !== null && new URL(s).hostname === 'github.com'; };
const only = (obj, keys) => (obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.keys(obj).filter((k) => !keys.includes(k)).map((k) => `unknown field ${k}`) : ['not an object']);
const sentences = (key, vars) => Object.fromEntries(LANGUAGES.map((l) => [l, { text: t(key, vars, l) }]));

/** `ok` / `fail` / `pending` / `unknown` from the check runs of a head (none = `unknown`, never a false ✅). */
export function testsState(runs) {
  const list = Array.isArray(runs) ? runs.filter((r) => r && typeof r === 'object') : [];
  if (list.length === 0) return 'unknown';
  if (list.some((r) => FAIL.has(r.conclusion))) return 'fail';
  if (list.some((r) => r.status !== 'completed')) return 'pending';
  if (!list.every((r) => ['success', 'neutral', 'skipped'].includes(r.conclusion))) return 'fail';
  return list.some((r) => r.conclusion === 'success') ? 'ok' : 'unknown'; // only skipped / neutral = nothing was tried
}

/**
 * The verdict of the review for exactly this head: the newest verdict comment of a trusted author wins (`ok` = `chat-ok` or `schváleno`, `fail` = `oprav`,
 * `unknown` = `potřebuje Chat` or nothing). An edited comment never means `ok` (T267), an edited `oprav` still means `fail`. A mark alone proves nothing: the heading says which verdict it is. A full page of comments = `unknown` (a newer verdict may be unread).
 */
export function reviewState(comments, { sha, trust, authors = null }) {
  if (!sha || !Array.isArray(comments) || comments.length >= COMMENTS_PAGE) return 'unknown';
  let state = 'unknown';
  for (const c of comments) { // GitHub lists issue comments oldest first
    const body = String(c?.body ?? '').replace(/\r\n?/g, '\n');
    const login = c?.user?.login;
    const marked = body.includes(`<!-- recenzent:${sha} -->`);
    if (countsAsChatOk(c, { sha, authors, trust })) state = 'ok';
    else if (marked && startsWithMark(body, accepts('review.approved')) && hasRole(login, 'reviewers', trust) && !isEdited(c)) state = 'ok';
    else if (marked && isActor(login, trust?.actors)) {
      if (startsWithMark(body, accepts('review.fix'))) state = 'fail';
      else if (startsWithMark(body, accepts('review.needsChat'))) state = 'unknown';
    }
  }
  return state;
}

/** T267 (#1604): would this version be reviewed if nobody had edited the comment of the review? Then the card says why it is not. */
export function reviewWasEdited(comments, o) {
  return reviewState(comments, o) === 'unknown' && reviewState(comments?.map?.((c) => ({ ...c, updated_at: c?.created_at })), o) === 'ok';
}

/** One PR that waits for the person: the sentence of what changed, the checks, the link. Never throws (a call that fails = the check is `unknown`). */
async function approvalOf({ api, repo, trust, secondAccount, second, now, timeZone, note }, number) {
  const get = async (path) => { try { return await api('GET', path); } catch { return null; } };
  const pr = await get(`/repos/${repo}/pulls/${number}`);
  const url = httpsUrl(pr?.html_url);
  if (!url) { note('changes', 'failed'); return null; } // it waits for a person and we cannot show it: say so (T263)
  const sha = typeof pr.head?.sha === 'string' && /^[0-9a-f]{40}$/.test(pr.head.sha) ? pr.head.sha : null;
  const runs = sha ? await get(`/repos/${repo}/commits/${sha}/check-runs?per_page=100`) : null;
  const comments = sha ? await get(`/repos/${repo}/issues/${number}/comments?per_page=${COMMENTS_PAGE}`) : null;
  const authors = sha && isTeam(trust) && parseRefs(pr.body).length <= MAX_REF_AUTHORS ? await refsAuthors({ call: (m, p) => api(m, `/repos/${repo}${p}`) }, pr.body) : null;
  const files = Number.isInteger(pr.changed_files) && pr.changed_files >= 0 ? Math.min(pr.changed_files, MAX_FILES) : null;
  const ai = secondLook(comments, { sha, trust, author: pr.user, secondAccount, pageSize: COMMENTS_PAGE }); // T243 (#1539)
  const wait = second && !ai ? await secondWait({ get, repo, number, comments, sha, trust, secondAccount, second, now, timeZone, pageSize: COMMENTS_PAGE }) : null; // T252 (#1563)
  const edited = reviewWasEdited(comments, { sha, trust, authors });
  const changes = sentences(files === null ? 'ui.changes.unknown' : files === 1 ? 'ui.changes.one' : 'ui.changes.many', { n: files ?? 0 });
  return {
    number, url,
    checks: { tests: testsState(runs?.check_runs), review: reviewState(comments, { sha, trust, authors }) },
    changes: Object.fromEntries(LANGUAGES.map((l) => [l, { text: [changes[l].text, wait?.[l], edited ? editedReviewText(l) : ''].filter(Boolean).join(' ') }])),
    ...(ai ? { ai } : {}),
  };
}

/** The open issue of a failed workflow (number + link only), or null. */
async function failureOf({ api, repo, note }) {
  try {
    const list = await api('GET', `/repos/${repo}/issues?state=open&labels=${encodeURIComponent(FAILURE_LABEL)}&per_page=1`);
    if (!Array.isArray(list)) note('tasks', 'failed');
    const i = (Array.isArray(list) ? list : []).find((x) => !x.pull_request && Number.isInteger(x.number) && httpsUrl(x.html_url));
    return i ? { number: i.number, url: httpsUrl(i.html_url) } : null;
  } catch { note('tasks', 'failed'); return null; }
}

/** T41g (#864): the regular jobs GitHub switched off after two months without a change, or null (none, or the list cannot be read: `doctor --online` says that). */
async function asleepOf({ api, repo, root, config }) {
  try {
    const local = readWorkflowDir(join(root, WORKFLOWS_DIR));
    if (Object.keys(local).length && !hasWatchedJob(config, local)) return null; // nothing depends on the GitHub schedule: GitHub is not asked
    const files = (await readWorkflowStates(api, repo)).filter((w) => w.state === 'disabled_inactivity' && isWatched(config, w.file)).map((w) => w.file);
    if (!files.length) return null;
    const database = files.includes(KEEPALIVE_FILE) && usesKeepalive(config);
    if (database) files.sort((a, b) => (b === KEEPALIVE_FILE) - (a === KEEPALIVE_FILE)); // the one that hurts first
    const items = files.map((f) => ({ name: jobName(f), url: workflowUrl(repo, f) })).filter((i) => i.name && i.name.length <= MAX_JOB_NAME && githubUrl(i.url) && !TOKEN_LIKE.test(JSON.stringify(i))).slice(0, MAX_ASLEEP); // an odd name must not make the whole document invalid
    if (!items.length) return null;
    return { text: sentences(database ? 'ui.asleep.database' : 'ui.asleep.jobs'), items };
  } catch { return null; }
}

/**
 * @param {{ api: Function, repo: string, root: string, config: object, activity: object[], lang: string }} o `activity` = the list of `buildActivity` (the PRs in the state `review` are the approvals, except those the review returned)
 *   `note` = hears what could not be read (`unreadNotes`, status.mjs); `addons` = the catalog (tests); a second AI that is switched off asks GitHub nothing
 * @returns {Promise<object>} the value of `status.pulpit` (always an object: the page draws the empty states itself)
 */
export async function buildPulpit({ api, repo, root, config, activity, lang, now = new Date(), addons, note = () => {} }) {
  const numbers = activity.filter((a) => a.kind === 'pr' && a.status === 'review').map((a) => a.number); // at most MAX_ACTIVITY
  const second = secondOf(config, addons);
  // A returned change (`oprav` for this head) has no "approve" button; the cap comes after, so returned ones do not push out the waiting ones.
  const waiting = (await Promise.all(numbers.map((n) => approvalOf({ api, repo, trust: config.trust, secondAccount: config.review?.second?.account, second, now, timeZone: config.project?.timezone, note }, n)))).filter((a) => a && a.checks.review !== 'fail');
  const approvals = waiting.slice(0, MAX_APPROVALS);
  if (waiting.length > MAX_APPROVALS) note('changes', 'cut');
  const ideaBase = `https://github.com/${repo}/issues/new`;
  const advisor = advisorOf({ config: { app: { undecided: true } }, lang }); // the link to the advisor prompt is always offered here (the card of T14l only while undecided)
  const name = repo.split('/')[1];
  const profile = config.app?.profile ?? 'unknown';
  const c = config.commands;
  const failure = await failureOf({ api, repo, note });
  const asleep = await asleepOf({ api, repo, root, config });
  const rules = await buildRuleProposals({ api, repo, root }); // T20c (#483): open rule proposals of T20b
  return {
    project: { name, doneUrl: `https://github.com/${repo}/pulls?q=is%3Apr+is%3Amerged` },
    approvals,
    idea: { url: existsSync(join(root, IDEA_FORM_FILE)) ? `${ideaBase}?template=new-idea.yml` : `${ideaBase}?labels=${encodeURIComponent(IDEA_LABEL)}&title=${encodeURIComponent('Idea: ')}` },
    ask: advisor ? { url: advisor.url, summary: sentences('ui.ask.summary', { name, profile, repo }) } : null,
    settings: {
      people: { url: `https://github.com/${repo}/settings/access` },
      pause: c?.enabled === true && Number.isInteger(c.issue) && c.issue > 0 ? { url: `https://github.com/${repo}/issues/${c.issue}` } : null,
    },
    ...(failure ? { failure } : {}),
    ...(asleep ? { asleep } : {}),
    ...(rules.length ? { rules } : {}),
  };
}

/** Problems of `s.pulpit` (optional: an older document has none). `looks` (two proposals of a look) is drawn only when present; nothing writes it yet. @returns {string[]} */
export function pulpitProblems(s) {
  if (!('pulpit' in s)) return [];
  const p = s.pulpit;
  const out = only(p, ['project', 'approvals', 'idea', 'ask', 'settings', 'looks', 'failure', 'rules', 'asleep']);
  if (out[0] === 'not an object') return out;
  const text = (v, at) => [...only(v, LANGUAGES), ...LANGUAGES.flatMap((l) => [...only(v?.[l], ['text']).map((x) => `${at}.${l}: ${x}`), ...(typeof v?.[l]?.text === 'string' && v[l].text.length > 0 && v[l].text.length <= 600 ? [] : [`${at}.${l}.text: text required`])])];
  if (!Array.isArray(p.approvals) || p.approvals.length > MAX_APPROVALS) out.push(`approvals: a list of at most ${MAX_APPROVALS}`);
  (Array.isArray(p.approvals) ? p.approvals : []).forEach((a, n) => {
    const at = `approvals[${n}]`;
    out.push(...only(a, ['number', 'url', 'checks', 'changes', 'ai']).map((x) => `${at}: ${x}`));
    if (!Number.isInteger(a?.number) || a.number < 1) out.push(`${at}.number: positive integer`);
    if (!githubUrl(a?.url)) out.push(`${at}.url: a github.com URL`);
    out.push(...only(a?.checks, CHECK_NAMES).map((x) => `${at}.checks: ${x}`));
    for (const [k, v] of Object.entries(a?.checks ?? {})) if (!CHECK_STATES.includes(v)) out.push(`${at}.checks.${k}: one of ${CHECK_STATES.join('|')}`);
    if (!CHECK_STATES.includes(a?.checks?.tests) || !CHECK_STATES.includes(a?.checks?.review)) out.push(`${at}.checks: tests and review required`);
    out.push(...text(a?.changes, `${at}.changes`));
    if (a && typeof a === 'object' && 'ai' in a) out.push(...secondLookProblems(a.ai).map((x) => `${at}.ai: ${x}`));
  });
  if ('project' in p) { // T86a (#777): optional, an older document without it stays valid; the name of the repository is already in every link
    out.push(...only(p.project, ['name', 'doneUrl']).map((x) => `project: ${x}`));
    if (!/^[A-Za-z0-9_.-]{1,100}$/.test(p.project?.name ?? '')) out.push('project.name: a repository name');
    if (!githubUrl(p.project?.doneUrl)) out.push('project.doneUrl: a github.com URL');
  }
  out.push(...only(p.idea, ['url']));
  if (!githubUrl(p.idea?.url)) out.push('idea.url: a github.com URL');
  if (p.ask !== null) {
    out.push(...only(p.ask, ['url', 'summary']));
    if (!isAdvisorUrl(p.ask?.url)) out.push('ask.url: only the advisor prompt in the repository of the factory');
    out.push(...text(p.ask?.summary, 'ask.summary'));
  }
  out.push(...only(p.settings, ['people', 'codex', 'pause']));
  out.push(...only(p.settings?.people, ['url']).map((x) => `settings.people: ${x}`));
  if (!githubUrl(p.settings?.people?.url)) out.push('settings.people.url: a github.com URL');
  if (p.settings && 'codex' in p.settings) { out.push(...only(p.settings.codex, ['url']).map((x) => `settings.codex: ${x}`)); if (p.settings.codex?.url !== CODEX_URL) out.push('settings.codex.url: only the Codex page'); }
  if (p.settings?.pause !== null) { out.push(...only(p.settings?.pause, ['url']).map((x) => `settings.pause: ${x}`)); if (!githubUrl(p.settings?.pause?.url)) out.push('settings.pause.url: a github.com URL or null'); }
  if ('looks' in p) {
    if (!Array.isArray(p.looks) || p.looks.length !== MAX_LOOKS) out.push(`looks: exactly ${MAX_LOOKS} proposals`);
    (Array.isArray(p.looks) ? p.looks : []).forEach((l, n) => { out.push(...only(l, ['id', 'url']).map((x) => `looks[${n}]: ${x}`)); if (!/^[a-z][a-z0-9-]{0,40}$/.test(l?.id ?? '')) out.push(`looks[${n}].id: bad id`); if (httpsUrl(l?.url) === null) out.push(`looks[${n}].url: https URL`); });
  }
  if ('failure' in p) { out.push(...only(p.failure, ['number', 'url']).map((x) => `failure: ${x}`)); if (!Number.isInteger(p.failure?.number) || p.failure.number < 1) out.push('failure.number: positive integer'); if (!githubUrl(p.failure?.url)) out.push('failure.url: a github.com URL'); }
  if ('asleep' in p) { // T41g (#864)
    out.push(...only(p.asleep, ['text', 'items']).map((x) => `asleep: ${x}`), ...text(p.asleep?.text, 'asleep.text'));
    const items = Array.isArray(p.asleep?.items) ? p.asleep.items : [];
    if (items.length < 1 || items.length > MAX_ASLEEP) out.push(`asleep.items: 1 to ${MAX_ASLEEP} jobs`);
    items.forEach((i, n) => { out.push(...only(i, ['name', 'url']).map((x) => `asleep.items[${n}]: ${x}`)); if (typeof i?.name !== 'string' || !i.name || i.name.length > MAX_JOB_NAME) out.push(`asleep.items[${n}].name: text required`); if (!githubUrl(i?.url)) out.push(`asleep.items[${n}].url: a github.com URL`); });
  }
  if ('rules' in p) out.push(...ruleProblems(p.rules)); // T20c (#483)
  return out;
}
