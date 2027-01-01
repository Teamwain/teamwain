// core/setup/run.mjs — `teamwain setup`: answers -> plan -> existing `runInit` -> docs/instalace.md -> offline `doctor` -> "what remains by hand" (T6a, issue #178).
// A wrapper over `init` / `doctor`: no new factory logic. T6b (#182): with `github` the steps of core/setup/steps/ then configure the repository through `gh` (labels, environments, ruleset,
// secrets, files as a draft PR, online doctor, trial issue); without `github` (`--no-github`) nothing is written to GitHub (the only call is the read-only `gh repo view`, injectable).
// Exit codes: 0 ok (doctor findings are reported, not an exit code: a fresh project has placeholders), 1 init conflict, 2 bad input / repo not found / `gh` not logged in, 3 a GitHub step failed (the rest ran) or some answers were not used.
import { runInit } from '#core/init/init.mjs';
import { runDoctor } from '#core/doctor/run.mjs';
import { readText, realRoot, stateOf, writeSafe } from '#core/init/fs-safe.mjs';
import { lacksPackageJson, missingScripts } from '#core/init/node-project.mjs';
import { CONFIG_FILE } from '#core/config/index.mjs';
import { PART_SWITCHES, TAKEOVER_PARTS, isTakenOver } from '#core/config/takeover.mjs';
import { MANIFEST_FILE } from '#core/init/manifest.mjs';
import { loadProject } from '#core/init/project.mjs';
import { takeoverLost, takeoverLostText } from '#core/init/takeover-state.mjs';
import { recordExtra } from '#core/init/record.mjs';
import { recordVisibility } from './visibility.mjs';
import { adoptLines, adoptPlan, applyAdopt } from './adopt.mjs';
import { writeFault } from './as-planned.mjs';
import { detectState, stateSentence } from './detect.mjs';
import { isUnfinished } from './setup-git.mjs';
import { unusedAnswers, unusedText } from './unused-answers.mjs';
import { accountsLines } from './accounts.mjs';
import { approverList, initOptions, normalizeAnswers } from './answers.mjs';
import { GUIDE_FILE, costLines, manualLines, planLines, projectGuide } from './guide.mjs';
import { authProblem, brief, realExec, repoProblem } from './steps/exec.mjs';
import { privateActionsWarning, repoIsPrivate } from './steps/preflight.mjs';
import { STEPS, runSteps } from './steps/index.mjs';
import { overviewLines } from './overview.mjs';
import { installItems, isBeginnerConfig, profileOfConfig, statusLines, syncChecklistIssue, verifyItems } from './checklist.mjs';
import { ghApi } from './steps/exec.mjs';
import { NO_AI, answersFor } from './start-mode.mjs';
import { pickLanguage, t } from '#core/i18n/index.mjs';

/** Default repo check (T9c): REST `GET /repos/{repo}` (existence + admin right), read-only; `gh repo view` (GraphQL) is blocked behind proxies. Name kept for the CLI. @returns {string|null} an error text or null */
export function ghRepoView(repo, exec = realExec) { return repoProblem(exec, repo); }

/** T9e: what the questions may depend on in the target directory: `noPackageJson` = it has no package.json (an unreadable / missing directory = false: nothing is asked, `init` reports the problem). */
export function setupContext(dir) {
  try { return { noPackageJson: lacksPackageJson(realRoot(dir)) }; } catch { return { noPackageJson: false }; }
}

/**
 * T94j: `setup` installs everything, so a taken-over project refuses it (also its `--plan` and `--ci`) and gets the right way instead. Reads the raw settings: ones that are not valid count as well.
 * @returns {string[]|null} the refusal, or null = `setup` may go on
 */
export function takeoverRefusal(dir, { ci = false } = {}) {
  let raw;
  try {
    const root = realRoot(dir);
    raw = stateOf(root, CONFIG_FILE) === 'file' ? JSON.parse(readText(root, CONFIG_FILE)) : undefined;
    const lost = takeoverLost(root);
    if (lost && !(ci && lost === 'unknown')) return [takeoverLostText(pickLanguage({ config: raw }), lost)]; // `--ci`: a repository made from the template has our workflows before anything else
  } catch { return null; } // settings or a manifest that cannot be read: the steps below say so and write nothing
  if (!isTakenOver(raw)) return null;
  const T = (k, v) => t(`setup.run.${k}`, v, pickLanguage({ config: raw }));
  return [T('takenOver'), T('takenOverWay', { parts: TAKEOVER_PARTS.join(', '), switches: Object.values(PART_SWITCHES).join(', ') })];
}

/** Where the person finishes what the wizard could not do (Settings pages of the repository). */
export const settingsUrls = (repo) => ({ environments: `https://github.com/${repo}/settings/environments`, rules: `https://github.com/${repo}/settings/rules`, actions: `https://github.com/${repo}/settings/actions`, secrets: `https://github.com/${repo}/settings/secrets/actions`, pulls: `https://github.com/${repo}/pulls` });

/**
 * @param {{ raw: object, dir: string, plan?: boolean, skipRepoCheck?: boolean, checkRepo?: (repo: string) => string|null, doctor?: Function,
 *   aiMode?: string (T83b: only a start mode changes anything here),
 *   github?: { exec: Function, confirm: (text: string) => Promise<boolean>, readSecret: (name: string, env: string) => Promise<string|null>, yes?: boolean, canConfirm?: boolean, date?: string }|null }} o
 * @returns {Promise<{ code: number, lines: string[] }>}
 */
export async function runSetup({ raw, dir, plan = false, skipRepoCheck = false, checkRepo = ghRepoView, doctor = runDoctor, env = process.env, github = null, aiMode }) {
  const refusal = takeoverRefusal(dir, { ci: github?.ci === true });
  if (refusal) return { code: 2, lines: refusal };
  const { answers, errors } = normalizeAnswers(raw, { lenient: plan, ctx: setupContext(dir) });
  if (errors.length) return { code: 2, lines: errors.map((e) => `setup: ${e}`) };
  const a = answersFor(answers, aiMode); // T83b: a mode without a starter needs no adapter, Dispatcher or key
  // T7q: the texts of the wizard and the config `init` writes share ONE language: the answer `projectLanguage` (its default is `en`, normalizeAnswers fills it), so an answers file without it is English everywhere.
  const lang = a.projectLanguage;
  const T = (k, v) => t(`setup.run.${k}`, v, lang);
  const profile = { repo: a.repo, sessions: a.sessions, deploy: a.deploy, notify: a.notify, run: a.run, trialIssue: a.trialIssue, beginner: github?.ci === true, ...(a.aiMode ? { aiMode: a.aiMode } : {}) }; // T10c: `--ci` = the template's beginner profile
  const overview = overviewLines(profile, lang);
  const existing = existingConfig(dir); // T69a: `project.private` and the runners of a configuration that is already there
  const lines = [...accountsLines(a, lang), '', ...planLines(a, { github: Boolean(github), lang, isPrivate: existing.private, config: existing.config })];
  if (plan) { const ad = adoptPreview(dir, a, lang); return { code: 0, lines: [...lines, ...(ad.length ? ['', ...ad] : []), '', ...overview] }; }
  if (!skipRepoCheck) { const err = checkRepo(a.repo); if (err) return { code: 2, lines: [...lines, `setup: ${err}`, 'nothing was written'] }; }
  const warnings = [];
  let priv = existing.private;
  if (github) {
    if (!github.yes && !github.canConfirm) return { code: 2, lines: [...lines, 'setup: GitHub is written only after your confirmation: run in a terminal, or pass --yes (or --no-github for the files only)', 'nothing was written'] };
    if (isUnfinished(github.exec, dir)) return { code: 2, lines: [...lines, T('unfinished'), 'nothing was written'] }; // whatever we wrote or advised would get mixed with it
    const auth = github.ci ? null : authProblem(github.exec); // T10a: the token of a workflow has no `GET /user` (an installation token); `--ci` reads the issue with it instead
    if (auth) return { code: 2, lines: [...lines, `setup: ${auth}`, 'nothing was written'] };
    // T69a: the visibility is read (GET, read only) when the config does not say it; `run: server` needs no estimate, so it asks GitHub only for the Actions warning
    priv = existing.private ?? (a.run === 'server' ? null : repoIsPrivate(github.exec, a.repo));
    if (a.run === 'actions' && priv === true) warnings.push(...privateActionsWarning(undefined, lang));
    if (existing.private === null) warnings.push(...costLines(a, priv, lang, existing.config)); // the config does not say, GitHub does
  }
  // T9g (#246): the overview comes BEFORE the first change, with a question (a person at the terminal); `say` prints at once, otherwise it is part of the result.
  if (github?.say) github.say(overview.join('\n')); else lines.push('', ...overview);
  if (github && !github.yes && !(await github.confirm(t('overview.proceed', {}, lang)))) return { code: 2, lines: [...lines, 'setup: stopped after the overview', 'nothing was written'] };
  let root;
  try { root = realRoot(dir); } catch (e) { return { code: 2, lines: [...lines, e.message] }; }
  const files = [];
  let unused = null; // the sentence about answers that differ from the settings the project already has
  const detected = detectedState(root, a, github);
  if (github?.ci && stateOf(root, CONFIG_FILE) === 'file') {
    // T6b: a second run of `--ci` (the files are already there): `init` would refuse to overwrite, so only the GitHub steps run (they are idempotent). Another repository = refused.
    let have;
    try { have = loadProject(root).config.project.repo; } catch (e) { return { code: 2, lines: [...lines, `setup: ${CONFIG_FILE} exists but cannot be read (${String(e.message).split('\n')[0]})`] }; }
    if (have.toLowerCase() !== a.repo.toLowerCase()) return { code: 2, lines: [...lines, `setup: ${CONFIG_FILE} in ${root} is for ${have}, not ${a.repo}`, 'nothing was written'] };
    lines.push('', `init: ${CONFIG_FILE} already exists (same repository): the files are not written again, only the GitHub steps run`);
    if (recordVisibility(root, priv)) { lines.push(`config: project.private = ${priv} recorded`); if (!files.includes(CONFIG_FILE)) files.push(CONFIG_FILE); } // T69a2: the second `--ci` run sends the changed config to the PR
  } else if (detected.state !== 'fresh') {
    // T67 (#616): the factory (or a part of it) is already there: fill in what is missing, never overwrite (core/setup/adopt.mjs).
    const ap = adoptPlan({ root, a });
    if (ap.error) return { code: 2, lines: [...lines, `setup: ${ap.error}`, 'nothing was written'] };
    try { files.push(...applyAdopt(root, ap)); } catch (e) { return { code: 2, lines: [...lines, `setup: ${writeFault(e, lang)}`] }; }
    lines.push('', stateSentence(detected, lang), ...adoptLines(ap, lang)); // after the write: a list of what was added must not stand above "nothing was written"
    if (recordVisibility(root, priv)) { lines.push(`config: project.private = ${priv} recorded`); if (!files.includes(CONFIG_FILE)) files.push(CONFIG_FILE); } // T69a2: into the installation PR
    guideStep(root, a, lang, lines, files);
    try { unused = unusedText(unusedAnswers({ raw, a, config: loadProject(root).config }), lang); } catch { /* settings that cannot be read: the doctor below says so */ }
  } else {
    const init = await (github?.initWith ?? runInit)({ ...initOptions(a, root), ...(typeof priv === 'boolean' ? { isPrivate: priv } : {}) }); // T10a: `--ci` stages the init and never writes workflows (core/setup/ci.mjs)
    lines.push('', ...init.lines);
    if (init.code !== 0) return { code: init.code, lines };
    files.push(...(init.files ?? []));
    guideStep(root, a, lang, lines, files);
  }
  const d = await doctor({ dir: root, online: false, env });
  lines.push('', T('doctorOffline'), ...d.lines.map((l) => `  ${l}`), `  ${T('placeholdersExpected')}`);
  if (warnings.length) lines.push('', ...warnings);
  const manual = [...(unused ? [unused] : []), ...manualLines(a, lang)];
  let code = 0;
  // T9e: an existing package.json without the scripts the factory commands call is reported (never changed): the CI would be red until the person adds them.
  const lacking = (() => { try { return missingScripts(root, loadProject(root).config.commands); } catch { return []; } })();
  if (lacking.length) manual.push(T('missingScripts', { scripts: lacking.join(', ') }));
  let prUrl;
  let extra = {};
  if (github) {
    const r = await githubSteps({ a, root, files, github, doctor, env, lines, lang });
    manual.push(...r.manual);
    prUrl = r.prUrl;
    extra = { results: r.results, checklist: r.checklist, stepManual: r.manual, stepOptional: r.optional }; // T10a: the structured result for the summary of `--ci`
    if (r.failed || unused) code = 3;
  }
  // T9e: the LAST line says what is the only mandatory click of a person (the captain does not run yet, so nothing merges the installation PR by itself).
  if (prUrl && !unused) manual.push(T('mergePr', { url: prUrl }));
  lines.push('', T('manualHeader'), ...manual.map((l, i) => `  ${i + 1}. ${l}`));
  if (github) lines.push('', T('linksHeader'), ...Object.entries(settingsUrls(a.repo)).map(([k, v]) => `  ${k}: ${v}`));
  return { code, lines, manual, prUrl, ...extra };
}

/** T69a: `{ private, config }` of an existing configuration in `dir` (`private`: true / false, else null); a new project or an unreadable config = nulls. `--plan` reads no network. */
function existingConfig(dir) {
  try { const config = loadProject(realRoot(dir)).config; const v = config.project?.private; return { private: typeof v === 'boolean' ? v : null, config }; } catch { return { private: null, config: null }; }
}

/** The user guide docs/instalace.md next to the config: written once, an existing one is left as it is. T94h1: recorded in the manifest (which then goes to the PR too), so `takeover remove` can delete it. */
function guideStep(root, a, lang, lines, files) {
  const text = projectGuide(a, lang);
  try {
    if (stateOf(root, GUIDE_FILE) === 'file') { lines.push(`guide: ${GUIDE_FILE} already exists, left as it is`); return; }
    writeSafe(root, GUIDE_FILE, text); lines.push(`create ${GUIDE_FILE}`); files.push(GUIDE_FILE);
  } catch (e) { lines.push(`guide: not written (${e.message})`); return; }
  try { if (recordExtra(root, GUIDE_FILE, null, text) && !files.includes(MANIFEST_FILE)) files.push(MANIFEST_FILE); } catch (e) { lines.push(`guide: ${MANIFEST_FILE} could not be updated (${String(e.message).split('\n')[0]}); \`takeover remove\` will keep ${GUIDE_FILE}`); }
}

/** T67: the state of the target. `--ci` keeps its own flow (a template repository is always new); otherwise a dry run of `init` tells whether it would hit existing files. */
function detectedState(root, a, github) {
  if (github?.ci || github?.initWith) return { state: 'fresh', reason: 'fresh' };
  try { return detectState(root, { conflicts: runInit({ ...initOptions(a, root), dryRun: true }).code === 1 }); } catch { return { state: 'fresh', reason: 'fresh' }; }
}

/** T67: the part of `--plan` for a project that already has the factory ([] for a new or unreadable one): the state and what the wizard would add. Writes nothing. */
function adoptPreview(dir, a, lang) {
  try {
    const root = realRoot(dir);
    const detected = detectedState(root, a, null);
    if (detected.state === 'fresh') return [];
    const ap = adoptPlan({ root, a });
    return ap.error ? [stateSentence(detected, lang), `setup: ${ap.error}`] : [stateSentence(detected, lang), ...adoptLines(ap, lang, { dry: true })];
  } catch { return []; }
}

/** The GitHub part: steps -> online doctor (read only) -> trial issue. Appends to `lines`; returns the manual items and whether a step failed. */
async function githubSteps({ a, root, files, github, doctor, env, lines, lang }) {
  const T = (k, v) => t(`setup.run.${k}`, v, lang);
  const { config, releaseTrain } = loadProject(root);
  const pinManual = [];
  const ctx = { answers: { ...a, approvers: approverList(a.approvers) }, root, repo: a.repo, config, releaseTrain, files, exec: github.exec, confirm: github.confirm, readSecret: github.readSecret, lang, date: github.date ?? new Date().toISOString().slice(0, 10) };
  lines.push('', 'GitHub:');
  const steps = github.steps ?? STEPS; // T10a: `--ci` passes its own list (same order, three differences)
  const main = await runSteps(ctx, { steps: steps.filter((s) => s.id !== 'issue') });
  lines.push(...main.lines.map((l) => `  ${l}`));
  const tok = github.exec('gh', ['auth', 'token']);
  const token = tok.status === 0 ? String(tok.stdout).trim() : '';
  if (token) {
    const online = await doctor({ dir: root, online: true, env: { ...env, [config.doctor?.tokenEnv ?? 'GH_TOKEN']: token } });
    lines.push('', T('doctorOnline'), ...online.lines.map((l) => `  ${l}`));
    // T9c (#239 A9): a missing / unreadable tag of the teamwain repository is a manual item with the exact next step (the online doctor reports it as `online-pin`).
    for (const f of (online.findings ?? []).filter((x) => x.id === 'online-pin' && x.slug && x.ref)) pinManual.push(T(f.level === 'error' ? 'pinMissing' : 'pinUnreadable', { slug: f.slug, ref: f.ref }));
  } else lines.push('', `doctor (online): skipped (no \`gh\` token: ${brief(tok.stderr)})`);
  const trial = await runSteps(ctx, { steps: steps.filter((s) => s.id === 'issue'), skip: a.trialIssue === 'ne' ? ['issue'] : [] });
  lines.push(...trial.lines.map((l) => `  ${l}`));
  const all = [...main.results, ...trial.results];
  const ids = (status) => all.filter((r) => r.status === status).map((r) => r.id).join(', ');
  lines.push('', T('summary', { done: ids('done') || T('nothingNew'), nochange: ids('nochange') || '-', skipped: ids('skipped') || '-', manual: ids('manual') || '-', failed: ids('failed') || '-' }));
  if (ctx.prUrl) lines.push(T('prLine', { url: ctx.prUrl }));
  const state = await checklistState({ a, root, config, releaseTrain, github, lang, limited: Boolean(github.ci) });
  lines.push('', ...state.lines);
  return { prUrl: ctx.prUrl, manual: [...main.manual, ...trial.manual, ...pinManual], optional: [...main.optional, ...trial.optional], failed: all.some((r) => r.status === 'failed'), results: all, checklist: state.url };
}

/** T9g: the closing state (✅ / ⬜ / ⚠️ per item) and the checklist issue in the target project; an issue the GitHub / proxy refuses is a line, never a failed setup. */
async function checklistState({ a, root, config, releaseTrain, github, lang, limited = false }) {
  const aiMode = a.aiMode ?? profileOfConfig(config, root).aiMode; // T159: `chat-task` stands only in the config; without it the first list asked for a key nobody needs
  const profile = { repo: a.repo, sessions: a.sessions, deploy: a.deploy, notify: a.notify, run: aiMode === NO_AI ? config.dispatch?.mode ?? 'manual' : a.run, trialIssue: a.trialIssue, beginner: github?.ci === true || isBeginnerConfig(config), ...(aiMode ? { aiMode } : {}) };
  const api = (m, p, b) => ghApi(github.exec, m, p, b);
  try {
    const rows = await verifyItems(installItems(profile), { api, repo: a.repo, root, config, releaseTrain, profile, limited });
    const lines = statusLines(rows, lang);
    let url;
    try { const r = await syncChecklistIssue({ api, repo: a.repo, rows, lang }); lines.push(`checklist: ${r.url}`); url = r.url; } catch (e) { lines.push(`checklist: issue not written (${String(e.message).split('\n')[0].slice(0, 160)}) — \`teamwain overview --status\` shows the state`); }
    return { lines, url };
  } catch (e) { return { lines: [`checklist: not verified (${String(e.message).split('\n')[0].slice(0, 160)})`] }; }
}
