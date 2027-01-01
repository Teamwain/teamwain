#!/usr/bin/env node
// core/office/trial-push.mjs - T202 (#1413), task `trial-push`: puts exactly the version a second AI has checked into the branch of the trials (`teamwain/zkouska`), from which Cloudflare builds the trial of the app (T201, core/office/trial.mjs).
// Only the pointer of ONE fixed branch moves: no code of the change is checked out, run or downloaded, and no name of a branch comes from the change. The settings come from the checkout of the default branch.
// The build of the trial holds a key to the apps of the company and Cloudflare reads some files before our own check, so a change of such a file (or of `.github`) never gets there.
// Called by templates/workflows/trial-place.yml. Without an argument it moves the branch; `--mark` (another job, whose only right to write is `issues: write`) reads the branch again and writes under the change what it holds and where it can be tried.
// `--who` (T259, the job in front of both, outside their queue) reads only the event and the settings: a comment of somebody who has no say here never gets into the queue, so it cannot push a waiting run out of it.
// Started by a comment under the change (the verdict of the review, or the wish of a person: "put this one there"), or by its tests that finished after the review. That only says which version; whether it may go there is read from GitHub again.
// A version that may not go there gets one plain sentence why under it (T271): the first job hands the reason over, the second one writes it, and the card of the wizard repeats it.
// By itself a version gets there once at most: its mark under the change says that it was there. A person may ask for it again.
// Switched off as a whole by TRIALS_ON of trial.mjs: the run then says the same sentence as the command and asks GitHub for nothing.
// Exit: 0 = moved, or not and the log says why; 1 = GitHub did not answer or the branch holds something else than it should; 2 = wrong wiring. Logs carry numbers and reasons, never a text of a person.
import { appendFileSync, readFileSync } from 'node:fs';
import { COMPARE_FILES_CAP, FRESH_MS, PAGE, PLACE_URL, TRIAL_BUILD, checksOfChange, touchesControl } from '#core/approval/overview-approval.mjs';
import { approvalAppId, viaOverview } from '#core/approval/overview-app.mjs';
import { hasRole, isTeam, refsAuthors } from '#core/approval/team.mjs';
import { loadProjectConfig, projectRoot, protectedProjectPaths } from '#core/config/index.mjs';
import { isDirectRun } from '#core/direct-run.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { PR_TESTS_CHECK } from '#core/github/ruleset.mjs';
import { reviewState, testsState } from '#core/ui/pulpit.mjs';
import { TRIAL_BRANCH } from '../security/internal-guard.mjs';
import { TRIALS_ON } from './trial.mjs';
import { LANGS, say } from './words.mjs';

const SHA_RE = /^[0-9a-f]{40}$/;
const REVIEW_RE = new RegExp('<' + '!-- (?:recenzent|chat-ok):([0-9a-f]{40}) -->'); // written in two pieces: Semgrep takes the mark of an HTML comment for the end of the code and skips the lines after it
const WISH_RE = new RegExp('^<' + '!-- teamwain-trial v1 pr=([1-9]\\d{0,8}) sha=([0-9a-f]{40}) -->(?:\\n|$)');
/**
 * By these files Cloudflare picks its tools before our check runs: TOOL_VERSION_FILES of core/security/internal-guard.mjs (a test compares them) and `package.json`, whose field `packageManager` picks the version of npm, pnpm, Yarn and Bun.
 * Source: "Overriding default versions", https://developers.cloudflare.com/workers/ci-cd/builds/build-image/#overriding-default-versions. Lower case, in any folder.
 */
export const TOOL_FILES = Object.freeze(['.tool-versions', '.nvmrc', '.node-version', '.python-version', 'runtime.txt', '.ruby-version', '.go-version', '.bun-version', '.yarnrc.yml', '.yarnrc', '.npmrc', 'bunfig.toml', 'package.json']);

const PAGES = 30;
const BOT = 'github-actions[bot]';
/** The address of a trial; nothing else is ever written as a link. */
export { PLACE_URL };
/** The hidden first line of the comment about what is in the trial. The page of the wizard reads it (wizard/js/change.js; a test compares them). */
export const placeMark = ({ number, sha, url }) => `<!-- teamwain-trial-place v1 pr=${number} sha=${sha} url=${url} -->`;
/** What people read under the mark: [Czech, English, German]. The end of the build is not known here, so it is not claimed. */
const PLACE_TEXT = Object.freeze([
  'Tuhle verzi ({sha}) jsem poslal na zkoušku: {url}\nChvíli se tam sestavuje, do té doby uvidíte tu předchozí. Později tam může být zase jiná změna. Zadávejte jen vymyšlená data.\nVidíte-li i po 15 minutách předchozí verzi, sestavení se nejspíš nepovedlo: řekněte to správci, důvod najde na Cloudflare.',
  'This version ({sha}) was sent to the trial: {url}\nIt takes a while to build, until then you see the one before. Another change may be there later. Enter only made-up data.\nIf you still see the one before after 15 minutes, the build has probably failed: tell your admin, the reason is on Cloudflare.',
  'Diese Version ({sha}) wurde zum Test geschickt: {url}\nDas Bauen dauert eine Weile, bis dahin sehen Sie die vorige. Später kann dort wieder eine andere Änderung sein. Geben Sie nur erfundene Daten ein.\nSehen Sie nach 15 Minuten noch immer die vorige, ist das Bauen wahrscheinlich fehlgeschlagen: Sagen Sie es Ihrem Admin, der Grund steht bei Cloudflare.',
]);
/** T271: the hidden first line of the comment that says why a version is not in the trial. The page reads it too (wizard/js/change.js; a test compares them). */
export const refusalMark = ({ number, sha, why }) => `<!-- teamwain-trial-no v1 pr=${number} sha=${sha} why=${why} -->`;
/** What people read under it: [Czech, English, German], the same sentences as on the card (locales, building.change.trial.no.*; a test compares them). */
export const REFUSALS = Object.freeze({
  read: ['Tuhle verzi se teď nepodařilo poslat na zkoušku. Zkuste to za chvíli znovu.', 'This version could not be sent to the trial right now. Try it again in a while.', 'Diese Version konnte gerade nicht in den Test gegeben werden. Versuchen Sie es in einer Weile noch einmal.'],
  tests: ['Tahle verze na zkoušku nešla: její testy ještě běží, nebo neprošly.', 'This version did not go to the trial: its tests are still running or did not pass.', 'Diese Version kam nicht in den Test: Ihre Prüfungen laufen noch oder sind nicht bestanden.'],
  review: ['Tahle verze na zkoušku nešla: chybí jí platná kontrola.', 'This version did not go to the trial: it has no valid review.', 'Diese Version kam nicht in den Test: Ihr fehlt eine gültige Prüfung.'],
  moved: ['Tahle verze na zkoušku nešla: mezitím přibyla novější, nebo žádost dorazila pozdě.', 'This version did not go to the trial: a newer one has come since, or the request arrived too late.', 'Diese Version kam nicht in den Test: Inzwischen gibt es eine neuere, oder die Anfrage kam zu spät an.'],
  settings: ['Tahle verze na zkoušku nemůže: mění nastavení projektu nebo nástrojů, a to se kvůli bezpečnosti předem nezkouší.', 'This version cannot go to the trial: it changes settings of the project or its tools, and for safety those are not tried in advance.', 'Diese Version kann nicht in den Test: Sie ändert Einstellungen des Projekts oder seiner Werkzeuge, und die werden aus Sicherheitsgründen nicht vorab getestet.'],
  big: ['Tahle verze na zkoušku nemůže: má tolik souborů, komentářů nebo kontrol, že ji nejde spolehlivě zkontrolovat celou.', 'This version cannot go to the trial: it has so many files, comments or checks that it cannot be reliably checked as a whole.', 'Diese Version kann nicht in den Test: Sie hat so viele Dateien, Kommentare oder Prüfungen, dass sie sich nicht zuverlässig als Ganzes prüfen lässt.'],
  fork: ['Tahle změna na zkoušku nemůže: přišla z jiné kopie projektu, a takové se kvůli bezpečnosti předem nezkouší.', 'This change cannot go to the trial: it comes from another copy of the project, and for safety those are not tried in advance.', 'Diese Änderung kann nicht in den Test: Sie kommt aus einer anderen Kopie des Projekts, und die werden aus Sicherheitsgründen nicht vorab getestet.'],
  other: ['Tahle změna na zkoušku nepatří: nevede přímo do hlavní verze projektu.', 'This change does not belong in the trial: it does not lead straight into the main version of the project.', 'Diese Änderung gehört nicht in den Test: Sie führt nicht direkt in die Hauptversion des Projekts.'],
});
/** The condition that does not hold -> the sentence. One that is not here is nobody's business (a stranger) or no news (it was there already, the change is closed). */
const SENTENCE = Object.freeze({ read: 'read', tests: 'tests', review: 'review', version: 'moved', fresh: 'moved', protected: 'settings', tools: 'settings', files: 'big', comments: 'big', counted: 'big', fork: 'fork', here: 'other', branch: 'other' });
const langOf = ({ project: { language = 'cs' } }) => (LANGS.includes(language) ? language : 'en'); // not set = Czech, as everywhere
const byRobot = (c) => c.user?.login === BOT && c.user.type === 'Bot';
const markedWith = (comments, sha) => comments.some((c) => byRobot(c) && String(c.body ?? '').startsWith('<!-- teamwain-trial-place v1 ') && String(c.body).split('\n')[0].includes(` sha=${sha} `));

/** The hidden first line of "put this one there", written by the page in the name of the person. */
export const wishMark = ({ number, sha }) => `<!-- teamwain-trial v1 pr=${number} sha=${sha} -->`;

/** `{ number, sha, wish, comment }` = which version the new comment is about; null = nothing for us. It proves nothing by itself. */
export function askedFor(event) {
  const { issue, comment } = event ?? {};
  if (event?.action !== 'created' || !issue?.pull_request || !Number.isSafeInteger(issue.number) || comment?.user?.type !== 'User') return null;
  const body = String(comment.body ?? '').replace(/\r\n?/g, '\n'), wish = WISH_RE.exec(body);
  if (wish) return Number(wish[1]) === issue.number ? { number: issue.number, sha: wish[2], wish: true, comment } : null;
  const review = REVIEW_RE.exec(body);
  return review && { number: issue.number, sha: review[1], wish: false, comment };
}

/** The tests of a version have finished well: which change is it? The event names only the version, so GitHub is asked; not exactly one open change of it = nothing for us. */
async function testedOf(event, gh, { repo, defaultBranch }) {
  const r = event?.workflow_run, sha = r?.head_sha;
  if (event?.action !== 'completed' || r?.conclusion !== 'success' || !SHA_RE.test(sha ?? '') || String(r.head_repository?.full_name).toLowerCase() !== repo.toLowerCase()) return null;
  const mine = (await gh.call('GET', `/commits/${sha}/pulls?per_page=${PAGE}`)).filter((p) => p.state === 'open' && p.head?.sha === sha && p.base?.ref === defaultBranch);
  return mine.length === 1 ? { number: mine[0].number, sha, wish: false, tested: true, comment: { created_at: r.updated_at } } : null;
}

const whole = (list, total) => Array.isArray(list) && total === list.length && total <= PAGE;
/** Everything has finished and nothing failed, and the tests of the change themselves passed. What is no test of the change is left out as in overview-approval.mjs. */
function green({ checks, statuses, office, trialBuild }) {
  if (!whole(checks.check_runs, checks.total_count) || !whole(statuses.statuses, statuses.total_count)) return false;
  const runs = checksOfChange(checks.check_runs, office, trialBuild);
  return testsState(runs) === 'ok' && statuses.statuses.every((s) => s.state === 'success')
    && runs.some((r) => r.name === PR_TESTS_CHECK && r.app?.slug === 'github-actions' && r.status === 'completed' && r.conclusion === 'success');
}
const namesOf = (files) => files.flatMap((f) => [f.filename, f.previous_filename]).filter((p) => p !== undefined);

/** reason -> what must hold. A condition holds only when it is exactly `true`: a missing fact is a "no". */
const CONDITIONS = Object.freeze({
  // finished tests are the word of nobody. A review only from a reviewer: the same text by anybody else must not bring back a version that was approved before. A wish only from somebody who may approve, through our app, and unedited
  person: (f) => f.asked.tested === true || (f.asked.wish ? hasRole(f.asked.comment.user.login, 'approvers', f.trust) && approvalAppId(f.trust) !== null && viaOverview(f.asked.comment, approvalAppId(f.trust)) : hasRole(f.asked.comment.user.login, 'reviewers', f.trust)),
  read: (f) => [f.files, f.checks, f.statuses, f.comments, f.authors, f.pr].every((x) => x !== undefined), // GitHub answered everything
  // a run started again later must not bring an old change back over a newer one
  fresh: (f) => Math.abs(f.now - Date.parse(f.asked.comment.created_at)) <= FRESH_MS,
  // a full page = there may be more, and among them a review that was taken back: also a person cannot ask for such a version
  comments: (f) => Array.isArray(f.comments) && f.comments.length < PAGE,
  // a version somebody else has replaced since does not come back by itself
  once: (f) => f.asked.wish || !markedWith(f.comments, f.asked.sha),
  open: (f) => f.pr.number === f.asked.number && f.pr.state === 'open' && f.pr.merged === false,
  fork: (f) => [f.pr.base, f.pr.head].every((s) => s.repo.full_name.toLowerCase() === f.repo.toLowerCase()), // never one, also when it is gone
  here: (f) => f.pr.base.ref === f.defaultBranch,
  branch: (f) => f.pr.head.ref !== TRIAL_BRANCH && f.defaultBranch !== TRIAL_BRANCH,
  version: (f) => f.pr.head.sha === f.asked.sha,
  files: (f) => f.files.length > 0 && f.files.length < COMPARE_FILES_CAP && f.files.length === f.pr.changed_files && f.files.every((x) => typeof x.filename === 'string'),
  protected: (f) => !touchesControl(f.files, f.settingsPaths),
  tools: (f) => !namesOf(f.files).some((p) => TOOL_FILES.includes(p.split('/').pop().toLowerCase())),
  counted: (f) => [f.checks, f.statuses].every((x) => !(x.total_count > PAGE)), // more than one page: they may all be green, but not all were read
  tests: (f) => green(f),
  review: (f) => reviewed(f),
});
export const REASONS = Object.freeze(Object.keys(CONDITIONS));

/** '' = this version may go to the trial, else the first condition that does not hold. */
export function whyNot(facts) {
  for (const reason of REASONS) {
    let holds = false;
    try { holds = CONDITIONS[reason](facts); } catch { /* a missing fact */ }
    if (holds !== true) return reason;
  }
  return '';
}

const reviewed = (f) => reviewState(f.comments, { sha: f.asked.sha, trust: f.trust, authors: f.authors }) === 'ok';
const toldBefore = (comments, version) => comments.some((c) => byRobot(c) && String(c.body ?? '').split('\n')[0] === refusalMark(version));
/** Nobody asked, and the version was in the trial already or this very "no" is under it: a run started again has nothing to say. */
const noNews = (comments, version) => markedWith(comments, version.sha) || toldBefore(comments, version);
/**
 * The sentence to write, or '' = quiet. A person who asked always gets an answer. Otherwise it is said once, and only what will not change by itself: a newer version brings its own review,
 * tests that finished before the review are followed by the review, and a review during the tests by the end of the tests. Comments that were not read whole say nothing about a review to come,
 * so `read` and `comments` are said also after the tests; the second job keeps them from being repeated.
 */
function tells(why, f) {
  const sentence = SENTENCE[why] ?? '';
  if (f.asked.wish || !sentence) return sentence;
  if (sentence === 'moved' || (Array.isArray(f.comments) && noNews(f.comments, { ...f.asked, why: sentence })) || (f.asked.tested && !['read', 'comments'].includes(why) && !reviewed(f))) return '';
  if (why === 'tests' && !f.checks.check_runs?.some((r) => r.name === PR_TESTS_CHECK && r.status === 'completed')) return '';
  return sentence;
}

/** Every comment under the change, for the second job: the same "no" may stand behind the first page. More than PAGES pages = an error, so nothing is written twice. */
async function everyComment(gh, number) {
  const all = [];
  for (let page = 1; page <= PAGES; page += 1) {
    const got = await gh.call('GET', `/issues/${number}/comments?per_page=${PAGE}&page=${page}`);
    all.push(...got);
    if (got.length < PAGE) return all;
  }
  throw new Error('too many comments');
}

/** The authors of the tasks from `Refs`; undefined = GitHub did not answer. `refsAuthors` says null also then, and that would read as "no valid review"; a task that is not there (404, 410) stays null. */
async function authorsOf(gh, body) {
  let lost = false;
  const asking = { call: async (...a) => { try { return await gh.call(...a); } catch (e) { lost ||= ![404, 410].includes(e?.status); throw e; } } };
  const authors = await refsAuthors(asking, body).catch(() => undefined);
  return lost ? undefined : authors;
}

/** Everything `whyNot` judges, GET only. The authors come first and the change last: the verdicts are as new as they can be, and what was added to the change meanwhile is noticed. */
async function factsOf(gh, asked, o) {
  const get = async (path) => { try { return await gh.call('GET', path); } catch { return undefined; } };
  const { number, sha } = asked;
  const first = isTeam(o.trust) ? await get(`/pulls/${number}`) : null;
  const authors = first && await authorsOf(gh, first.body);
  const [compared, checks, statuses, comments] = await Promise.all([
    get(`/compare/${encodeURIComponent(o.defaultBranch)}...${sha}`), get(`/commits/${sha}/check-runs?filter=latest&per_page=${PAGE}`), get(`/commits/${sha}/status?per_page=${PAGE}`),
    get(`/issues/${number}/comments?per_page=${PAGE}`),
  ]);
  return { ...o, asked, files: compared?.files, checks, statuses, comments, authors, pr: await get(`/pulls/${number}`) };
}

/** What the branch holds now: a SHA, '' = there is no such branch. Anything else GitHub says is an error, never a guess. */
export async function heldBy(gh) {
  const r = await gh.raw('GET', `/git/ref/heads/${TRIAL_BRANCH}`);
  if (r.status === 404) return '';
  if (r.status !== 200 || r.data?.ref !== `refs/heads/${TRIAL_BRANCH}` || !SHA_RE.test(r.data.object?.sha ?? '')) throw Object.assign(new Error('the branch of the trials cannot be read'), { status: r.status });
  return r.data.object.sha;
}

/** Moves the branch, or makes it when somebody deleted it (`now` = what it held a moment ago). -> true = GitHub says that the branch holds exactly `sha`. */
async function move(gh, sha, now) {
  if (now === sha) return true; // no push, so no needless build
  if (now) await gh.call('PATCH', `/git/refs/heads/${TRIAL_BRANCH}`, { sha, force: true });
  else await gh.call('POST', '/git/refs', { ref: `refs/heads/${TRIAL_BRANCH}`, sha });
  return await heldBy(gh) === sha;
}

/** What both jobs need first: the settings of the default branch. `{ code }` = the run ends here. */
function start({ env, out, load, trials }) {
  const wrong = (why) => { out(`::error::trial-push: ${why}`); return { code: 2 }; };
  const root = projectRoot(env);
  let config;
  try { config = load(root); } catch { return wrong('the settings of the default branch cannot be read'); }
  if (String(env.GITHUB_REPOSITORY ?? '').toLowerCase() !== config.project.repo.toLowerCase()) return wrong('this run is in another repository than the settings');
  if (config.office?.trial !== true) { out('trial-push: this project has no place for trials (office.trial is off)'); return { code: 0 }; }
  if (!trials) { out(say(langOf(config))('trialOff')); return { code: 0 }; }
  if (!PLACE_URL.test(config.office.trialUrl ?? '')) return wrong('office.trialUrl is missing or is not the address of a trial');
  return { config, root, wrong };
}

/** @param {{ env?: object, client?: object, out?: (line: string) => void, now?: () => number, load?: Function, trials?: boolean, trialBuild?: object|null }} o the last six are injected by the tests */
export async function run({ env = process.env, client, out = console.log, now = Date.now, load = loadProjectConfig, trials = TRIALS_ON, trialBuild = TRIAL_BUILD } = {}) {
  const { code, config, root, wrong } = start({ env, out, load, trials });
  if (code !== undefined) return code;
  const { repo, defaultBranch } = config.project;
  let event;
  try { event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH ?? '', 'utf8')); } catch { return wrong('the event cannot be read').code; }
  if (!client && !env.GH_TOKEN) return wrong('GH_TOKEN is missing').code;
  const gh = client ?? ghClient({ token: env.GH_TOKEN, repo });
  let asked = null, told = false;
  // Said before the branch moves: when the answer of GitHub is lost, the second job still looks what is there. Names that actions/run-task passes on; another one would be silently empty there.
  const tell = (result) => { told = true; if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `issue=${asked.number}\nsha=${asked.sha}\nresult=${result}\n`); };
  const refuse = (sentence) => tell(`no-${sentence}${asked.wish ? '-wish' : ''}`); // `-wish`: a person asked, so the second job always answers
  const judge = async () => {
    const facts = await factsOf(gh, asked, { repo, defaultBranch, trust: config.trust, office: config.office, settingsPaths: protectedProjectPaths(root), now: now(), trialBuild }), why = whyNot(facts);
    if (why) out(`trial-push: #${asked.number} stays out of the trial (${why})`);
    return { why, sentence: why && tells(why, facts) };
  };
  try {
    asked = env.GITHUB_EVENT_NAME === 'issue_comment' ? askedFor(event) : env.GITHUB_EVENT_NAME === 'workflow_run' ? await testedOf(event, gh, { repo, defaultBranch }) : null;
    if (!asked) { out('trial-push: nothing to do'); return 0; }
    const first = await judge();
    if (first.why) { if (first.sentence) refuse(first.sentence); return 0; }
    // T271: right before the branch moves everything is read once more: a review taken back, a red test or a newer version of the last seconds stops it, and is said whoever asked
    const held = await heldBy(gh), last = await judge();
    if (last.why) { if (SENTENCE[last.why]) refuse(SENTENCE[last.why]); return 0; }
    tell(asked.wish ? 'wish' : 'checked');
    if (!await move(gh, asked.sha, held)) { out(`::error::trial-push: #${asked.number}: the branch ${TRIAL_BRANCH} holds another version`); return 1; }
    if (asked.wish) tell('wish-there'); // GitHub keeps the last value of an output: from now on another version in the branch means that this one was replaced
  } catch (e) { if (asked && !told) refuse('read'); out(`::error::trial-push: #${asked?.number ?? '?'}: stopped (HTTP ${e?.status ?? '?'})`); return 1; }
  out(`trial-push: #${asked.number} is in the trial at ${asked.sha.slice(0, 8)}`);
  return 0;
}

/** The job in front of the queue: is the comment by somebody whose word counts here? It only opens the way, `run` checks everything again. `author_association` is not enough: in a company GitHub hides who belongs to it (core/github/may-write.mjs). */
export async function who({ env = process.env, out = console.log, load = loadProjectConfig, trials = TRIALS_ON } = {}) {
  const { code, config, wrong } = start({ env, out, load, trials });
  if (code !== undefined) return code;
  let asked;
  try { asked = askedFor(JSON.parse(readFileSync(env.GITHUB_EVENT_PATH ?? '', 'utf8'))); } catch { return wrong('the event cannot be read').code; }
  const known = asked !== null && CONDITIONS.person({ asked, trust: config.trust });
  out(`trial-push: ${known ? 'goes to the queue' : 'nothing to do'}`);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `proceed=${known}\n`);
  return 0;
}

/** The second job: writes under the change what the branch holds, read again now. TRIAL_NUMBER, TRIAL_SHA and TRIAL_BY (`wish` = a person asked for it, `wish-there` = and it did get there, `no-…` = it may not go there, and why, with `-wish` behind it when a person asked) are the outputs of the first one. */
export async function mark({ env = process.env, client, out = console.log, load = loadProjectConfig, trials = TRIALS_ON } = {}) {
  const { code, config, wrong } = start({ env, out, load, trials });
  if (code !== undefined) return code;
  const { TRIAL_NUMBER: number = '', TRIAL_SHA: sha = '', TRIAL_BY: by = '' } = env, url = config.office.trialUrl, [, no = '', wished] = /^no-([a-z]+)(-wish)?$/.exec(by) ?? [], lang = LANGS.indexOf(langOf(config)), wish = by === 'wish' || by === 'wish-there';
  if (!/^[1-9]\d{0,8}$/.test(number) || !SHA_RE.test(sha) || (by.startsWith('no-') && !Object.hasOwn(REFUSALS, no))) return wrong('the first job did not say which version').code;
  if (!client && !env.GH_TOKEN) return wrong('GH_TOKEN is missing').code;
  const gh = client ?? ghClient({ token: env.GH_TOKEN, repo: config.project.repo });
  const refuse = async (why) => { await gh.call('POST', `/issues/${number}/comments`, { body: `${refusalMark({ number, sha, why })}\n${REFUSALS[why][lang]}` }); out(`trial-push: #${number} was told why (${why})`); return 0; };
  try {
    if (no && !wished && noNews(await everyComment(gh, number), { number, sha, why: no })) { out(`trial-push: #${number} knows it already (${no})`); return 0; }
    if (no) return await refuse(no);
    // two runs about one version (the review and the tests at the same minute) write one comment
    if (!wish && markedWith(await everyComment(gh, number), sha)) { out(`trial-push: #${number} has its mark already`); return 0; }
    const held = await heldBy(gh);
    if (held !== sha) { out(`trial-push: another version than the one of #${number} is in the trial by now, no mark`); return wish ? await refuse(held && by === 'wish-there' ? 'moved' : 'read') : 0; }
    const text = PLACE_TEXT[lang].replace('{sha}', sha.slice(0, 8)).replace('{url}', url);
    await gh.call('POST', `/issues/${number}/comments`, { body: `${placeMark({ number, sha, url })}\n${text}` });
  } catch (e) { out(`::error::trial-push: #${number}: no mark (HTTP ${e?.status ?? '?'})`); return 1; }
  out(`trial-push: #${number} has its mark`);
  return 0;
}

if (isDirectRun(import.meta.url)) process.exitCode = await (process.argv.includes('--who') ? who() : process.argv.includes('--mark') ? mark() : run());
