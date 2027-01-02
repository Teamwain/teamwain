// core/setup/ci.mjs — `teamwain setup --ci --from-issue N`: the installation without a terminal, inside GitHub Actions with `GITHUB_TOKEN` (T10a, issue #251).
// Flow: read the form issue -> parse its answers (issue-form.mjs) -> the SAME wizard (`runSetup`, no questions, `--yes` implied) with the steps of ci-steps.mjs
//       -> a comment with the summary (🤖 / 🧠 / 👤 overview) on the issue -> close the issue when nothing failed.
// Rules: secrets are never read or written; `.github/workflows/` is never written (init runs in a throw-away copy and only its other files are carried over); the token is never printed.
// Exit codes as `setup`: 0 ok, 1 init conflict, 2 bad input (nothing was changed), 3 a step failed (the rest ran).
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { runInit } from '#core/init/init.mjs';
import { MANIFEST_FILE, entryOf } from '#core/init/manifest.mjs';
import { stripStallCron, stripTickCron } from '#core/init/workflows.mjs';
import { CLOUD_TEAMWAIN_DIR } from '#core/init/teamwain-dir.mjs';
import { runDoctor } from '#core/doctor/run.mjs';
import { realRoot, stateOf, writeSafe } from '#core/init/fs-safe.mjs';
import { t } from '#core/i18n/index.mjs';
import { SESSIONS, normalizeAnswers } from './answers.mjs';
import { parseIssueForm } from './issue-form.mjs';
import { AI_MODES, AI_MODES_ALL, AI_MODE_AUTOMATION, AI_MODE_CHAT_TASK, AI_MODE_PERSON, startOf } from '#core/dispatch/ai-mode.mjs';
import { OFFICE_MARK, forgetOffice, officeHere, officeLine } from './office-idea.mjs';
import { hasAck } from '#core/dispatch/ack.mjs';
import { APPROVES_MARK, OVERVIEW_APPROVAL_WORKFLOWS, approvalAppId } from '#core/approval/overview-app.mjs';
import { ACTIONS_SECRETS, actionsValues } from '#core/dispatch/actions-config.mjs';
import { accountsOf } from '#core/dispatch/accounts.mjs';
import { loadProjectFile } from '#core/config/index.mjs';
import { overviewMarkdown } from './overview.mjs';
import { LOCK_FILE_URL, itemText } from './checklist.mjs';
import { dashboardUrl } from '#core/ui/status.mjs';
import { BEGINNER } from '#core/template/profile.mjs';
import { STARTER_LOCK, STARTER_PACKAGE } from '#core/template/starter-web.mjs';
import { PROFILES_WITHOUT_CHECKS, planStarter } from '#core/template/starter-native.mjs';
import { adoptInitOptions, planAdoption } from '#core/template/adopt.mjs';
import { advisorErrorsComment, advisorOutcome, advisorSummaryLines, createFirstWin, firstWinLines, starterLines, writeAppSection } from '#core/template/advisor.mjs';
import { designLines, planDesignWrites } from '#core/design/brief.mjs';
import { INSIDE, belongs } from '#core/github/may-write.mjs';
import { SETUP_FILE, runRoutines } from './routines-run.mjs';
import { runSetup, setupContext } from './run.mjs';
import { NO_AI, answersFor, firstTaskNote, startComment } from './start-mode.mjs';
import { repoIsPrivate } from './steps/preflight.mjs';
import { ghApi, realExec } from './steps/exec.mjs';
import { isPagesLine, pagesAreOn } from './steps/pages.mjs';
import { CI_STEPS, assertNoWorkflowWrites, isWorkflowPath } from './steps/ci-steps.mjs';

/** Who may start an installation by an issue (`author_association` of GitHub): the people who can already write to the repository. In a company GitHub is asked for the right itself (T109, core/github/may-write.mjs). */
export const CI_ASSOCIATIONS = INSIDE;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const STATUS_MARK = Object.freeze({ done: '✅', nochange: '➖', manual: '⚠️', failed: '❌', skipped: '⏭️' });
/** `workflows.repoRef` of every `--ci` installation: workflows are never written by it, the template repository has them (rendered with this value). */
export const CI_REPO_REF = 'github.repository';
/** The key `ackDecision` gives a new task: one message per task, whoever writes it. */
const FIRST_TASK_KEY = 'intake';
const COMMENT_MAX = 60000; // GitHub allows 65 536 characters in a comment

/** Text with the value of the token removed (the token is in the environment of the job, never in anything we print). */
export const redactToken = (text, token) => (token ? String(text).replaceAll(token, '[redacted]') : String(text));

/** What `init` may not copy into a staging directory: the repository metadata, dependencies, and the workflows (the template already has them). */
const skipInStaging = (rel) => rel === '.git' || rel.startsWith(`.git${sep}`) || rel === 'node_modules' || rel.startsWith(`node_modules${sep}`) || isWorkflowPath(rel.split(sep).join('/'));

/**
 * `init` for `--ci`: it runs in a throw-away copy of the project (without `.github/workflows/`), then every file it wrote that is NOT a workflow and is not in the project yet is carried over.
 * Existing files stay as they are (the template's own); a workflow the init would write is skipped and named in the output. A path that is a workflow is refused by the hard check before any write.
 * @returns {{ code: number, lines: string[], files?: string[] }} the shape of `runInit`
 */
export function stagedInit(opts) {
  const root = opts.dir;
  const tr = (k, v) => t(k, v, 'en');
  const stage = mkdtempSync(join(tmpdir(), 'teamwain-ci-init-'));
  try {
    cpSync(root, stage, { recursive: true, filter: (src) => !skipInStaging(relative(root, src)) });
    // The template repository carries the workflows and they name no repository (`workflows.repoRef`, T10b #252): the config must say so, or `sync --check` would see a drift in every workflow.
    // `teamwainDir`: the path of the action on the runner is useless to a cloud Routine (T10i #280): the routines name the fixed cloud path the session hook fills.
    const { app: advisorApp, appName, lockfile, adopt, design, ...initOpts } = opts;
    // T18d (#370): an existing project (`adopt` = the plan of core/template/adopt.mjs): its detected profile and commands, no starter, nothing of the project overwritten. Without `adopt` nothing below changes.
    const app = adopt?.adopt ? (adopt.app.undecided ? (advisorApp ?? adopt.app) : adopt.app) : advisorApp; // the code decides when the stack is clear; the advisor only when it is not
    const own = adopt?.adopt ? adoptInitOptions(adopt) : undefined;
    if (own) { delete initOpts.packageJson; delete initOpts.commands; } // T14c (#317): `app` = the `app` section of the config from the advisor result (`init` only plans with it); T14l (#341): `appName` / `lockfile` belong to the starter
    const r = runInit({ teamwainDir: CLOUD_TEAMWAIN_DIR, ...initOpts, ...(own ?? {}), dir: stage, repoRef: CI_REPO_REF, app }); // T89d2: `app` only tells the plan the profile (which building blocks); the config gets it below
    const lines = r.lines.map((l) => l.split(stage).join(root));
    if (r.code !== 0) return { ...r, lines };
    if (app) { try { writeAppSection(stage, app); lines.push(`ci: app.profile = ${app.profile}${app.undecided ? ' (undecided)' : ''} written to the config`); } catch (e) { return { code: 2, lines: [...lines, `setup --ci: the profile was not written (${String(e.message).split('\n')[0].slice(0, 200)})`] }; } }
    const copied = [];
    const skippedWorkflows = (r.files ?? []).filter(isWorkflowPath);
    // T50g: the template tick carries no schedule, `init` rendered it with one (`routines-api`). The manifest must say "installed = the template's file", or the first `teamwain sync` would call that
    // difference a conflict and leave it alone (the cron would never come). Only exactly this difference (the TICK-CRON block); any other edit of a template workflow stays a conflict.
    adoptTickWithoutCron({ root, stage, files: skippedWorkflows });
    const officeFile = forgetOffice({ root, stage });
    // T14l (#341): the starter of the profile goes in next to the init files, never over a file that is there. Its package.json (+ lockfile) replaces the placeholder one of `init` (a placeholder would build nothing).
    const starter = adopt?.adopt ? { status: 'adopted', files: new Map(), skipped: [] } : planStarter({ root, profile: app?.profile, appName, lockfile, design, feedbackButton: app?.feedbackButton, lang: opts.language, repo: opts.repo }); // T54/#553: `app.feedbackButton: false` switches the "I want a change" button off; T19c1 (#412): `design` = the colours of the Expo app.json; T14m (#355): web-pwa/unsure = web starter, android-kotlin / ios-swift / expo = native starters
    const ownPackage = starter.files.has(STARTER_PACKAGE);
    const wanted = (r.files ?? []).filter((f) => !isWorkflowPath(f) && !(ownPackage && (f === STARTER_PACKAGE || f === STARTER_LOCK)));
    assertNoWorkflowWrites(wanted, tr); // the hard check again on the list that is really written
    for (const rel of wanted) {
      if (stateOf(root, rel) !== 'missing') continue; // already there (the template's file): never overwritten
      writeSafe(root, rel, readFileSync(join(stage, rel), 'utf8'), { mode: statSync(join(stage, rel)).mode & 0o777 });
      copied.push(rel);
    }
    for (const [rel, f] of starter.files) { writeSafe(root, rel, f.data, { mode: f.mode }); copied.push(rel); }
    // T19b (#398): the design input (`design/brief.md`, `design/tokens.json`) next to the starter; never over a file that is there. An adopted project is the person's own: no design files either.
    let designPlan;
    if (design && !adopt?.adopt) {
      designPlan = planDesignWrites({ root, choice: design.choice, detail: design.detail, lang: design.lang });
      for (const [rel, f] of designPlan.files) { writeSafe(root, rel, f.data, { mode: f.mode }); copied.push(rel); }
      lines.push(`ci: design input written (${designPlan.files.size} files, choice ${designPlan.choice})${designPlan.kept.length ? `; kept as they are: ${designPlan.kept.join(', ')}` : ''}`);
    }
    if (starter.files.size) lines.push(`ci: starter app written (${starter.files.size} files, profile ${app?.profile ?? 'web-pwa'})`);
    if (starter.skipped.length) lines.push(`ci: starter files kept as they are (they differ): ${starter.skipped.join(', ')}`);
    if (starter.status === 'failed') lines.push(`ci: starter not written (the lockfile could not be made: ${starter.detail})`);
    // T10j (#284): the Routines package for a beginner without a terminal (names of variables only, no secret): written into the same list of files, so it is committed with the rest
    if (opts.sessions === 'claude-routines' && stateOf(root, SETUP_FILE) === 'missing') {
      const pack = runRoutines({ dir: root, write: true });
      if (pack.code === 0) copied.push(SETUP_FILE); else lines.push(`ci: ${SETUP_FILE} not written (${pack.lines[0] ?? 'unknown'})`);
    }
    if (skippedWorkflows.length) lines.push(`ci: not written (workflows are never written in --ci, the template has them): ${skippedWorkflows.join(', ')}`);
    return { ...r, lines, files: copied, officeFile, starter: { status: starter.status, written: starter.files.size, skipped: starter.skipped, detail: starter.detail, profile: app?.profile ?? 'web-pwa', ...(adopt?.adopt ? { adopt } : {}), ...(designPlan ? { design: { written: designPlan.files.size, kept: designPlan.kept, warnings: designPlan.warnings, choice: designPlan.choice } } : {}) } };
  } finally { rmSync(stage, { recursive: true, force: true }); }
}

/** Workflows whose template carries no schedule while `init` renders one: file -> the function that drops the block (the tick of `routines-api`, T50g; the watcher of `chat-task`, T53). */
const CRON_LESS = { '.github/workflows/dispatch-tick.yml': stripTickCron, '.github/workflows/ai-stall.yml': stripStallCron };
/** Rewrites the staged manifest so the workflow of the template (identical to the rendered one but for the schedule block) counts as installed; nothing else is touched. */
export function adoptTickWithoutCron({ root, stage, files }) {
  let changed = false;
  for (const [rel, strip] of Object.entries(CRON_LESS)) {
    if (!files.includes(rel) || stateOf(root, rel) !== 'file' || stateOf(stage, MANIFEST_FILE) !== 'file') continue;
    const rendered = readFileSync(join(stage, rel), 'utf8');
    const onDisk = readFileSync(join(root, rel), 'utf8');
    if (onDisk === rendered || onDisk !== strip(rendered, rel)) continue;
    const m = JSON.parse(readFileSync(join(stage, MANIFEST_FILE), 'utf8'));
    m.files[rel] = entryOf(onDisk);
    writeFileSync(join(stage, MANIFEST_FILE), `${JSON.stringify(m, null, 2)}\n`);
    changed = true;
  }
  return changed;
}

/** What the first task / the starter leave for the person: keys of `setup.ci.human.*`. */
export function followUps({ made, starter }) {
  const adopt = starter?.status === 'adopted' ? starter.adopt : undefined;
  return [
    ...(made?.status === 'failed' ? ['idea'] : []),
    ...(adopt && (!adopt.commands || adopt.missing?.some((m) => m === 'check' || m === 'build')) ? ['checks'] : []),
    ...(starter?.design?.warnings?.length ? ['design'] : []),
    ...(starter?.status !== 'adopted' && PROFILES_WITHOUT_CHECKS.includes(starter?.profile) ? ['testsMissing'] : []),
  ];
}

/**
 * The markdown comment of the result: a short block for the person first, everything technical folded under "For IT", plain sentences (`after`) below it.
 * With `aiMode: chat-task` (the button of the wizard) nothing is pasted anywhere, so the lines about the Dispatcher secrets and the overview (Routine, id, token) are left out (T80d).
 * @param {{ r: object, a: object, lang: string, repo: string, tasks?: string[], it?: string[], after?: string[], aiMode?: string, isPrivate?: boolean, office?: boolean, officeFile?: string|null, desk?: boolean, approves?: boolean }} o `desk` (CH22) = the project has the file of the company desk, said by a hidden mark; `officeFile` = the text of that file when the project does not have it; `approves` (T156) = the project takes an approval from the page of the wizard, said by a hidden mark; `kept` (T213) = the way of the AI the settings keep and the one of the form; `noAi` (T223) = `{ environment }` of the Dispatcher when the project has no AI: nothing about its keys, login or Dispatcher
 */
export function ciSummary({ r, a, lang, repo, tasks = [], it = [], after = [], aiMode, isPrivate, office = false, officeFile, desk = false, approves = false, kept, noAi }) {
  const T = (k, v) => t(`setup.ci.${k}`, v, lang);
  const chatTask = aiMode === AI_MODE_CHAT_TASK;
  const start = startOf(aiMode); // T83b: no key either; the overview is left out for the same reason
  const forDispatcher = (line) => (chatTask || noAi) && [ACTIONS_SECRETS.env, ACTIONS_SECRETS.githubToken, ...(noAi ? [`\`${noAi.environment}\``] : [])].some((n) => line.includes(n));
  const isLock = (line) => line.includes(LOCK_FILE_URL); // T88d: three clicks the person does, not a matter for IT
  const own = (line) => isLock(line) || isPagesLine(line, repo); // T85h: the address of the app is one choice on one page, nothing for IT either
  const byPerson = (r.stepManual ?? []).filter(own);
  const manual = (r.stepManual ?? []).filter((m) => !forDispatcher(m) && !own(m));
  const optional = (r.stepOptional ?? []).filter((m) => !forDispatcher(m));
  const about = (page) => [...manual, ...optional].some((m) => m.includes(`/settings/${page}`));
  const idle = (x) => (x.id === 'secrets' && !about('secrets')) || (x.id === 'environments' && !['done', 'failed'].includes(x.status) && !about('environments')); // T223: without an AI these two have nothing to do unless something else needs them
  const results = (r.results ?? []).filter((x) => !(chatTask && x.id === 'secrets' && x.status === 'manual' && !manual.length) && !(noAi && idle(x)));
  const failed = results.filter((x) => x.status === 'failed').length;
  const dashboard = a?.deploy === 'pages' && pagesAreOn(r, repo) ? dashboardUrl(repo) : null; // T85h: no address is promised while Pages is off; T10e (#259): the dashboard of the beginner
  const todo = []; // only what really waits for a person
  if (r.code !== 0) todo.push(T('human.retry'));
  if (r.prUrl) todo.push(T('human.confirm', { url: r.prUrl }));
  if (noAi && (r.code === 0 || r.code === 3)) todo.push([T('human.noAi'), ...(kept ? [T('human.noAiChoice', kept)] : []), T('human.noAiConnect')].join(' '));
  else if (kept && (r.code === 0 || r.code === 3)) todo.push(T('human.aiKept', kept));
  if (chatTask && (r.code === 0 || r.code === 3)) todo.push(T('human.chatTask'));
  if (start && (r.code === 0 || r.code === 3)) todo.push(t(`setup.startMode.human.${aiMode}`, {}, lang));
  todo.push(...byPerson);
  if (manual.length) todo.push(T('human.manual', { count: manual.length }));
  todo.push(...tasks.map((k) => T(`human.${k}`)));
  if (office && (r.code === 0 || r.code === 3)) todo.push(...officeLine({ repo, lang, isPrivate, desk, text: officeFile }));
  const out = [`## 🏭 ${T('title')}`, '', T(r.code === 0 ? 'human.ok' : 'human.failed')];
  if (dashboard) out.push('', T('human.dashboard', { url: dashboard }));
  out.push('', ...(todo.length ? [T('human.now'), '', ...todo.map((x) => `- ${x}`)] : [T('human.nothing')]));
  out.push('', '<details>', `<summary>${T('human.it')}</summary>`, '');
  if (r.code === 0) out.push(T('done'));
  else if (r.code === 3) out.push(T('partial', { failed }));
  else out.push(T('stopped', { detail: String(r.detail ?? r.lines?.at(-1) ?? '').slice(0, 600) }));
  if (results.length) {
    out.push('', `### ${T('stepsHeader')}`, '');
    for (const x of results) out.push(`- ${STATUS_MARK[x.status] ?? '•'} ${itemText({ id: `step-${x.id}` }, lang).what} — ${T(`status.${x.status}`)}`);
  }
  if (r.prUrl) out.push('', T('pr', { url: r.prUrl }));
  if (manual.length) out.push('', T('manualHeader'), '', ...manual.map((m, i) => `${i + 1}. ${m}`));
  if (optional.length) out.push('', T('optionalHeader'), '', ...optional.map((m) => `- ⚪ ${m}`)); // T10j (#284): not steps, nothing is waiting for them
  if (r.checklist) out.push('', T('checklist', { url: r.checklist }));
  out.push('', dashboard ? T('dashboard', { url: dashboard }) : T('dashboardLocal'));
  if (a && !chatTask && !start && !noAi) out.push('', ...overviewMarkdown({ repo, sessions: a.sessions, deploy: a.deploy, notify: a.notify, run: a.run, trialIssue: a.trialIssue, beginner: true, private: isPrivate }, lang));
  const files = results.find((x) => x.id === 'files'), pr = /\/pull\/(\d+)$/.exec(r.prUrl ?? files?.waits ?? '')?.[1];
  const where = pr || ['manual', 'failed'].includes(files?.status) ? filesWaitMark(pr) : ['done', 'nochange'].includes(files?.status) ? FILES_IN_MARK : null;
  out.push(...it, ...(where ? ['', where] : []), '', '</details>', ...after);
  if (approves && (r.code === 0 || r.code === 3)) out.push('', APPROVES_MARK);
  if (desk && (r.code === 0 || r.code === 3)) out.push('', OFFICE_MARK);
  return out.join('\n');
}

/** The settings in the project as they are on the disk, or null (none yet, or they cannot be read). */
const settingsOf = (root) => { try { return JSON.parse(readFileSync(join(root, 'teamwain.config.json'), 'utf8')); } catch { return null; } };
/** `project.private` of the config the installation just wrote (undefined = not known). */
const privateOf = (root) => settingsOf(root)?.project?.private;

/** CH17: the setup files are not in the default branch: they wait in the draft PR of this number (0 = there is no PR, the comment says what to do). The wizard reads it (worker/src/input.mjs FILES_MARK_RE; a test compares them). */
export const filesWaitMark = (pr) => `<!-- teamwain-files-wait v1 #${pr ?? 0} -->`;

/** The opposite, said by every installation that put them there: it takes back the mark of an older one. */
export const FILES_IN_MARK = '<!-- teamwain-files-in v1 -->';

/** Does the Dispatcher have accounts of its own (an AI with `adapters.sessions: none`)? */
const hasAccounts = (root) => { try { return accountsOf(loadProjectFile('dispatch', root)).length > 0; } catch { return false; } };

/**
 * T213 (#1424): how the AI is connected once the installation is over. A repeated one never rewrites the settings, so what stands there holds and not the answer in the form; every text for the person follows it.
 * T223 (#1472): settings without any AI = `aiMode: NO_AI` (`sessions` stays the answer of the form, `answersFor` drops it); an adapter this code does not know is still an AI, and so is an account of the Dispatcher.
 * @returns {{ aiMode?: string, sessions?: string, kept?: { have?: string, want: string } }} `kept` = the form really asked for another way, which was not used (what it leaves out is no choice)
 */
export function connectedAi(root, { aiMode, sessions }) {
  const have = settingsOf(root);
  if (!have) return { aiMode, sessions };
  const mode = AI_MODES_ALL.includes(have.ai?.mode) ? have.ai.mode : undefined;
  const adapter = have.adapters?.sessions ?? 'none';
  const now = { aiMode: mode, sessions: startOf(mode)?.sessions ?? adapter };
  const name = (x) => startOf(x.aiMode)?.name ?? [x.sessions, ...(x.aiMode === AI_MODE_CHAT_TASK ? [x.aiMode] : [])].join(', ');
  if (adapter === 'none' && (mode === undefined || mode === AI_MODES[0]) && !hasAccounts(root)) return { aiMode: NO_AI, sessions, ...(aiMode || sessions ? { kept: { want: name({ aiMode, sessions: sessions ?? startOf(aiMode)?.sessions ?? 'claude-routines' }) } } : {}) };
  const sameAi = sessions === undefined || sessions === now.sessions;
  const [is, want] = [name(now), name({ aiMode: aiMode ?? (sameAi ? mode : undefined), sessions: sessions ?? now.sessions })];
  return { aiMode: mode, sessions: SESSIONS.includes(now.sessions) ? now.sessions : sessions, ...(is === want ? {} : { kept: { have: is, want } }) }; // `none` and an adapter the form does not offer are no answer of the setup
}

/** T156: does the project really take an approval from the wizard: the number of the app is in its config and the workflow is there (a template older than this code has none). */
const approvesHere = (root) => {
  try { return approvalAppId(JSON.parse(readFileSync(join(root, 'teamwain.config.json'), 'utf8')).trust) !== null && OVERVIEW_APPROVAL_WORKFLOWS.every((f) => stateOf(root, `.github/workflows/${f}`) === 'file'); } catch { return false; }
};

/** Writes the markdown to `$GITHUB_OUTPUT` as the multi-line output `summary` and to `$GITHUB_STEP_SUMMARY` (each only when the runner provides the file). */
export function writeActionOutputs(env, summary) {
  if (env.GITHUB_OUTPUT) { const d = `ghadelimiter_${randomUUID()}`; appendFileSync(env.GITHUB_OUTPUT, `summary<<${d}\n${summary}\n${d}\n`); }
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary}\n`);
}

/**
 * T83b: the first task is created with the token of the run and GitHub starts no workflow for such an event, so `ack.yml` never writes the message for ChatGPT under it: the installation does, with the same marker (never twice).
 * @returns {string[]|undefined} the lines after the link to the task; undefined = another mode, or no task
 */
function personNote({ api, repo, made, aiMode, actors, lang }) {
  if (aiMode !== AI_MODE_PERSON || !Number.isSafeInteger(made.number)) return undefined;
  const { number } = made;
  const path = `/repos/${repo}/issues/${number}/comments`;
  let written = true;
  try {
    const have = made.status === 'exists' ? api('GET', `${path}?per_page=100`) : [];
    if (!hasAck(have, FIRST_TASK_KEY, actors)) api('POST', path, { body: startComment({ key: FIRST_TASK_KEY, number, repo, lang }) });
  } catch { written = false; }
  return firstTaskNote({ written, number, repo, lang });
}

/**
 * @param {{ issue: number, dir: string, env?: object, exec?: Function, doctor?: Function, date?: string }} o `exec` = the `gh` / `git` executor (injectable, tests use a fake)
 * @returns {Promise<{ code: number, lines: string[], summary: string }>}
 */
export async function runSetupCi({ issue, dir, env = process.env, exec = realExec, doctor = runDoctor, date }) {
  const token = env.GH_TOKEN || env.GITHUB_TOKEN || '';
  const repo = env.GITHUB_REPOSITORY ?? '';
  const done = (code, lines, summary = '') => ({ code, lines: lines.map((l) => redactToken(l, token)), summary: redactToken(summary, token) });
  if (!token) return done(2, ['setup --ci: GH_TOKEN (or GITHUB_TOKEN) is not set: the action passes `github-token` there']);
  if (!REPO_RE.test(repo)) return done(2, ['setup --ci: GITHUB_REPOSITORY must look like owner/name (a GitHub Actions job sets it)']);
  const api = (m, p, b) => ghApi(exec, m, p, b);
  let form;
  try { form = api('GET', `/repos/${repo}/issues/${issue}`); } catch (e) { return done(2, [`setup --ci: the issue #${issue} cannot be read (${String(e.message).split('\n')[0].slice(0, 160)})`, 'nothing was written']); }
  if (!form || form.pull_request) return done(2, [`setup --ci: #${issue} is not an issue (a pull request, or empty)`, 'nothing was written']);
  const say = async (text) => { try { api('POST', `/repos/${repo}/issues/${issue}/comments`, { body: redactToken(text, token).slice(0, COMMENT_MAX) }); return true; } catch { return false; } }; // the run result is the exit code and the log; a refused comment is not a failure
  let company = false; // T109: in the account of a company the person who installs is not the owner of the repository
  if (form.author_association !== 'OWNER') {
    try { company = api('GET', `/repos/${repo}`).owner.type === 'Organization'; } catch (e) { return done(2, [`setup --ci: the project cannot be read (${String(e.message).split('\n')[0].slice(0, 160)})`, 'nothing was written']); }
  }
  const may = await belongs((path) => api('GET', path), repo, form, { company });
  if (!may) {
    const lang = parseIssueForm(form.body).lang;
    await say(t(may === null ? 'setup.ci.cannotTell' : company ? 'setup.ci.notAllowedCompany' : 'setup.ci.notAllowed', { assoc: form.author_association ?? '?' }, lang));
    if (may === null) return done(2, [`setup --ci: GitHub did not say whether the author of #${issue} may write into the project`, 'nothing was written']);
    return done(2, [`setup --ci: the author of #${issue} is ${form.author_association ?? 'unknown'}: only ${company ? 'somebody who may write into the project' : CI_ASSOCIATIONS.join(' / ')} may start the installation`, 'nothing was written']);
  }
  const parsed = parseIssueForm(form.body);
  const { lang } = parsed;
  const raw = { deploy: BEGINNER.deploy, ...parsed.answers, repo, ...(company ? { owner: form.user.login } : {}) }; // T109: a company never writes a comment, so whoever installs is the one who confirms and approves // T10j: a question the template form does not have takes the BEGINNER choice (the template carries `deploy-pages.yml`, so `sync --check` stays 0)
  let root;
  try { root = realRoot(dir); } catch (e) { return done(2, [`setup --ci: ${e.message}`]); }
  const { errors } = normalizeAnswers(raw, { ctx: setupContext(root) });
  if (parsed.errors.length || errors.length) {
    const all = [...parsed.errors, ...errors];
    await say([`## 🏭 ${t('setup.ci.title', {}, lang)}`, '', t('setup.ci.formErrors', {}, lang), '', ...all.map((e) => `- ${e}`)].join('\n'));
    return done(2, [...all.map((e) => `setup --ci: ${e}`), 'nothing was written']);
  }
  const { aiMode, sessions, kept } = connectedAi(root, { aiMode: parsed.aiMode, sessions: raw.sessions });
  if (sessions !== undefined) raw.sessions = sessions; // also when the form names no AI: the texts and the checklist speak of the AI that is really connected
  const a = answersFor(normalizeAnswers(raw, { ctx: setupContext(root) }).answers, aiMode);
  // T83b: GitHub has no automations of Copilot in a public project: said at once, before anything is written; a visibility that cannot be read (null) stops it too
  const isPrivate = aiMode === AI_MODE_AUTOMATION ? repoIsPrivate(exec, repo) : true;
  if (isPrivate !== true) {
    const why = t(`setup.startMode.${isPrivate === false ? 'publicProject' : 'unknownVisibility'}`, { repo }, lang);
    await say([`## 🏭 ${t('setup.ci.title', {}, lang)}`, '', why].join('\n'));
    return done(2, [`setup --ci: ${why}`, 'nothing was written']);
  }
  // T14c (#317): the advisor field. Empty / missing = today's behaviour; text that does not parse stops the installation before anything is written (the person edits the issue).
  const advisor = advisorOutcome(parsed.advisor, lang);
  if (!advisor.ok) {
    await say(advisorErrorsComment(advisor.errors, lang));
    return done(2, [...advisor.errors.map((e) => `setup --ci: advisor: ${e}`), 'nothing was written']);
  }
  const app = advisor.empty ? undefined : advisor.decision.app;
  const adopt = planAdoption(root); // T18d (#370): the repository holds the person's own code -> no starter, the detected stack
  let starter, officeFile; // T14l (#341): what the bootstrap did with the starter (for the comment)
  const github = { exec, yes: true, canConfirm: false, ci: true, date, steps: CI_STEPS, initWith: (o) => { const x = stagedInit({ ...o, ...(parsed.aiMode ? { aiMode: parsed.aiMode } : {}), ...(parsed.aiMode === 'chat-task' && parsed.aiWindow ? { aiWindow: parsed.aiWindow } : {}), ...(parsed.timezone ? { timezone: parsed.timezone } : {}), ...(parsed.officeActions ? { officeActions: true } : {}), ...(app ? { app } : {}), ...(adopt.adopt ? { adopt } : {}), ...(advisor.empty ? {} : { appName: advisor.result.appName }) }); ({ starter, officeFile } = x); return x; }, confirm: async () => true, readSecret: async () => null /* never: secrets are not read in --ci */ };
  // the doctor gets the token only (no other variable of the job is passed on)
  const r = await runSetup({ raw, dir: root, skipRepoCheck: true, doctor, env: { GH_TOKEN: token }, github, ...(startOf(aiMode) || aiMode === NO_AI ? { aiMode } : {}) });
  const made = r.code === 0 || r.code === 3 ? createFirstWin({ api, repo, outcome: advisor, lang }) : { status: 'none' }; // T14c: the first task from `firstWin` (an idea issue; once)
  const idea = advisor.empty ? [] : firstWinLines(made, lang, personNote({ api, repo, made, aiMode, actors: settingsOf(root)?.trust?.actors, lang }));
  const it = [...starterLines(starter, lang), ...designLines(starter?.design, lang), ...(advisor.empty ? [] : ['', ...advisorSummaryLines(advisor, lang)]), ...(made.status === 'failed' ? idea : [])];
  const summary = redactToken(ciSummary({ r: { ...r, detail: r.lines?.filter((l) => /^setup:|conflict|refus/i.test(l)).at(-1) }, a, lang, repo, tasks: followUps({ made, starter }), it, after: made.status === 'failed' ? [] : idea, aiMode, kept, isPrivate: privateOf(root), office: parsed.officeActions, officeFile, desk: officeHere(root), approves: approvesHere(root), ...(aiMode === NO_AI ? { noAi: { environment: actionsValues(settingsOf(root) ?? {}).environment } } : {}) }), token);
  const isSaid = await say(summary);
  if (r.code === 0 && !isSaid) r.lines.push(`setup --ci: the summary could not be written into the issue #${issue}, so it stays open; what is left to do is in the summary of this run`);
  else if (r.code === 0) { try { api('PATCH', `/repos/${repo}/issues/${issue}`, { state: 'closed', state_reason: 'completed' }); } catch (e) { r.lines.push(`setup --ci: the issue #${issue} was not closed (${String(e.message).split('\n')[0].slice(0, 120)})`); } }
  return done(r.code, r.lines, summary);
}
