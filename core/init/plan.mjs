// core/init/plan.mjs — the list of files `init` / `sync` install into a project: pure (reads only the template directory, never the project).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildContext } from '#core/templates/context.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';
import { TOKEN_IDS, emit } from '#core/protocol/tokens.mjs';
import { render } from '#core/templates/render.mjs';
import { isChatTaskMode, isPersonMode } from '#core/dispatch/ai-mode.mjs';
import { isWorkerTrigger } from '#core/dispatch/actions-config.mjs';
import { answersByReply, isReleaseOn } from '#core/mobile/settings.mjs';
import { prepareSched } from './sched-trigger.mjs';
import { AFTER_PUSH_PATH, AFTER_PUSH_WORKFLOW, hasAfterPushFile, prepareOwnPush } from './after-push.mjs';
import { OVERVIEW_APPROVAL_WORKFLOWS, approvalAppId } from '#core/approval/overview-app.mjs'; import { hasOfficeFile } from '#core/office/has-file.mjs';
import { AGENT_CLI_WORKFLOWS, agentCliFileName, isOtherAgentTemplate, AUTOMERGE_WORKFLOWS, CHAT_TASK_WORKFLOWS, PERSON_WORKFLOWS, CODEX_WORKFLOWS, COMMAND_WORKFLOWS, DISPATCH_ACTIONS_WORKFLOWS, DISPATCH_WORKFLOWS, FIREBASE_WORKFLOWS, MOBILE_RELEASE_WORKFLOWS, MOBILE_REPLY_WORKFLOWS, MOBILE_TRIAL_WORKFLOWS, OFFICE_WORKFLOWS, PAGES_WORKFLOWS, PROFILE_WORKFLOWS, TAKEOVER_COMPARE_WORKFLOWS, TAKEOVER_INSPECT_WORKFLOWS, TIMER_CRON_WORKFLOWS, TRIAL_WORKFLOWS, stripOidcRelay, stripTickCron, hasCopilotRelay, TRAIN_FILE_NAMES, fillWorkflow, stripTimerCrons, workflowValues } from './workflows.mjs';
import { leavingAiWorkflows, runsByWorkflow } from './ai-workflows.mjs';
import { WALK_WORKFLOWS, textForWalk, walkIsInstalled } from './app-walk.mjs';
import { trainNames } from '#core/train/names.mjs';
import { AGENTS_FILE, agentsMd } from './agents-md.mjs';
import { CLAUDE, aiOfAgentsFile, aiOfProject, textForAi } from './ai-text.mjs';
import { textForPerson } from './person-text.mjs';
import { renderServerTemplates } from './server-render.mjs';
import { renderRunnerTemplates } from './server-runners.mjs';
import { renderTimerTemplates } from './server-timer.mjs';
import { renderCodeRules, renderStarter } from './starter.mjs';
import { reviewChecklistFile } from './review-file.mjs';
import { withSites } from '#core/sites/sites.mjs';
import { renderPulseTemplates } from './server-pulse.mjs';
import { isTakenOver } from '#core/config/takeover.mjs';
import { onlySwitchedOn, partOf, templateIsOn, forTakenOver } from './takeover-parts.mjs';
import { blockFiles, foreignBlockPaths } from '#core/blocks/blocks.mjs';

export const TEAMWAIN_ROOT = resolve(import.meta.dirname, '..', '..');
export const TEMPLATES_DIR = join(TEAMWAIN_ROOT, 'templates');
/** template directory -> directory in the project */
const TARGETS = { routines: '.claude/routines', rules: '.claude/rules', hooks: '.claude/hooks', connect: '.claude' };
/** Template directory of the issue forms (T10g2). */
const FORMS_DIR = 'issue-forms';
/** T74a: Dependabot config of the project (the pin of Teamwain moves by a pull request, no token): template file -> path in the project. */
export const DEPENDABOT_TEMPLATE = 'dependabot.yml';
export const DEPENDABOT_PATH = '.github/dependabot.yml';
/** T91: the project's root CLAUDE.md (only with Claude): template file -> path in the project. */
export const PROJECT_CLAUDE_TEMPLATE = 'project-claude.md';
export const PROJECT_CLAUDE_PATH = 'CLAUDE.md';
const FIREBASE_RULE = 'deploy-firebase.md', SITES_RULE = 'proverene-weby.md'; // T104: only for a project that has some
/** Template directories that exist once per language (`templates/<lang>/<dir>/`); `hooks`, `workflows`, `server`, `starter` are language-neutral. */
export const LOCALIZED_DIRS = Object.freeze(['routines', 'rules', 'chat', 'connect']);
/** The language every template exists in: a file missing in `templates/<lang>/` falls back to it (T7g; the missing ones are listed in docs/sablony.md). */
export const TEMPLATE_FALLBACK_LANGUAGE = 'cs';

/**
 * Files of a localized template directory for a language: `{ name -> absolute path }`. A file of `templates/<lang>/<dir>/` wins, any other name comes from the fallback language.
 * @returns {Map<string, string>} sorted by name
 */
export function localizedFiles(templatesDir, dir, lang) {
  const out = new Map();
  for (const l of [...new Set([TEMPLATE_FALLBACK_LANGUAGE, lang])]) {
    let names = [];
    try { names = readdirSync(join(templatesDir, l, dir)); } catch { /* no such language folder yet */ }
    for (const f of names) out.set(f, join(templatesDir, l, dir, f)); // the later language overrides the fallback
  }
  return new Map([...out].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** `{{tokens.<id>}}` for templates: the protocol token ids of the registry as a nested object in a language (`tokens.review.fix` -> `## REVIEW — changes requested`). */
export function tokenContext(lang) {
  const root = {};
  for (const id of TOKEN_IDS) {
    const keys = id.split('.');
    let cur = root;
    for (const k of keys.slice(0, -1)) cur = cur[k] ??= {};
    cur[keys.at(-1)] = emit(id, lang);
  }
  return root;
}

const modeOf = (file) => (statSync(file).mode & 0o111 ? 0o755 : 0o644);

/**
 * @param {object} config validated config (defaults applied)
 * @param {{ vars?: object, ref: string, releaseTrain?: object, workQueue?: object, dispatch?: object, templatesDir?: string }} input `workQueue` = the queue data (its time zone decides the cron of the night summary); `dispatch` = the Dispatcher data (T6e): the canary workflow is rendered only when it names a canary (`label.canary`); undefined = unknown, as before; `afterPush: false` (T281) = the file with the one small job after a push will not stand in the project (afterPushStands), so every small task keeps its own trigger
 * @returns {{ files: { path: string, text: string, mode: number, template: string, starter?: true, keepExisting?: true, handover?: true }[], foreign: string[], missing: string[], errors: string[], off?: { path: string, part: string }[] }}
 *   `off` (T94j) = only in a taken-over project: what was left out because its part is not switched on (core/init/takeover-parts.mjs).
 *   `foreign` = building blocks made only for other app profiles and workflows of AIs nobody names any more (`sync` removes them when unchanged); `missing` = template variables without a value; `errors` = other render problems. Both empty = the plan is complete.
 */
export function buildPlan(config, { vars = {}, ref, releaseTrain, workQueue, dispatch, afterPush = true, templatesDir = TEMPLATES_DIR }) {
  const withFirebase = config.adapters?.deploy === 'firebase';
  const lang = pickLanguage({ config });
  const built = buildContext(config, { vars, releaseTrain });
  const context = { ...built.context, tokens: tokenContext(lang) };
  const { missing } = built;
  const agent = config.agent ?? 'claude';
  const withClaude = agent !== 'agents-md';
  const files = [];
  const errors = [];
  const takenOver = isTakenOver(config);
  const off = [];
  const rendered = []; // rules + routines for AGENTS.md
  const ai = aiOfProject(config, dispatch); // T83c: the same template, without the tools, links and signature of an AI that does not work here
  const agentsAi = aiOfAgentsFile(config, ai);
  const add = (path, template, produce, file, { keep = true, kind } = {}) => {
    if (!templateIsOn(config, template)) { if (keep) off.push({ path, part: partOf(template) }); return; } // T94j: a part that is off is not rendered, so it needs no values
    try {
      const source = readFileSync(file, 'utf8');
      const textFor = (who) => produce(kind ? textForAi(textForWalk(source, config), who, template) : source);
      const text = textFor(ai);
      if (kind) rendered.push({ kind, name: template.split('/')[1], text: agentsAi === ai ? text : textFor(agentsAi) });
      if (keep) files.push({ path, text, mode: modeOf(file), template });
    } catch (e) { errors.push(e.message); }
  };
  for (const [dir, target] of Object.entries(TARGETS)) {
    const sources = LOCALIZED_DIRS.includes(dir) ? localizedFiles(templatesDir, dir, lang) : new Map(readdirSync(join(templatesDir, dir)).sort().map((f) => [f, join(templatesDir, dir, f)]));
    for (const [f, file] of sources) {
      if ((f === FIREBASE_RULE && !withFirebase) || (f === SITES_RULE && !config.trust?.sites?.length)) continue;
      if (dir === 'connect' && ai !== CLAUDE) continue; // CH5: how Claude connects a project; no other AI makes its hourly task this way
      const kind = { rules: 'rule', routines: 'routine' }[dir];
      if (!withClaude && !kind) continue; // hooks belong to `.claude` only
      const person = kind === 'routine' && isPersonMode(config); // T212: ChatGPT has no hook of Claude and no anonymous way into a private project
      const forPerson = (text) => (person ? textForPerson(text, { name: f, repo: config.project.repo, branch: context.defaultBranch, teamwainDir: vars.teamwainDir, lang }) : text);
      add(`${target}/${f}`, `${dir}/${f}`, (text) => forPerson(render(text, context, `${dir}/${f}`)), file, { keep: withClaude, kind });
    }
  }
  if (withClaude) {
    add('.claude/settings.json', 'settings.json', (text) => withSites(render(text, context, 'settings.json'), config.trust?.sites), join(templatesDir, 'settings.json'));
    // T91: a CLAUDE.md the project already has is its own (`keepExisting`, as the Dependabot file below), and one the factory created becomes its own with the first edit (`handover`).
    add(PROJECT_CLAUDE_PATH, PROJECT_CLAUDE_TEMPLATE, (text) => text, join(templatesDir, PROJECT_CLAUDE_TEMPLATE));
    Object.assign(files.at(-1), { keepExisting: true, handover: true });
  }
  if (agent !== 'claude' && errors.length === 0) files.push({ path: AGENTS_FILE, text: agentsMd(rendered), mode: 0o644, template: 'AGENTS.md' });
  // T10g2 (#264): issue forms (templates/<lang>/issue-forms/*.yml) -> .github/ISSUE_TEMPLATE/; one file per language (T10k #288: the en install gets an English form, cs keeps the bilingual one), no placeholders, installed for every agent.
  for (const [f, file] of localizedFiles(templatesDir, FORMS_DIR, lang)) {
    if (!f.endsWith('.yml')) continue;
    add(`.github/ISSUE_TEMPLATE/${f}`, `${FORMS_DIR}/${f}`, (text) => render(text, context, `${FORMS_DIR}/${f}`), file);
  }
  // T74a: installed for every agent; a Dependabot file the project already has is its own (`keepExisting`: `init` / `sync` never overwrite or report it).
  add(DEPENDABOT_PATH, DEPENDABOT_TEMPLATE, (text) => text, join(templatesDir, DEPENDABOT_TEMPLATE));
  if (files.at(-1)?.path === DEPENDABOT_PATH) files.at(-1).keepExisting = true;
  // T89a: building blocks, installed for every agent; `sync` handles them like any template file (an edited one is only reported). T89d2: only those made for `app.profile`.
  const foreign = [];
  try { files.push(...blockFiles(templatesDir, lang, config.app?.profile)); foreign.push(...foreignBlockPaths(templatesDir, config.app?.profile)); } catch (e) { errors.push(e.message); }
  let values = null;
  try { values = workflowValues(config, { ref, releaseTrain, workQueue, dispatch }); } catch (e) { errors.push(e.message); }
  const trainKeys = trainNames(releaseTrain);
  for (const f of readdirSync(join(templatesDir, 'workflows')).filter((x) => x.endsWith('.yml')).sort()) {
    if (!withFirebase && FIREBASE_WORKFLOWS.includes(f)) continue;
    if (config.adapters?.deploy !== 'command' && COMMAND_WORKFLOWS.includes(f)) continue;
    if (!hasAfterPushFile(config) && f === AFTER_PUSH_WORKFLOW) continue; // T281: the same job stands behind the build in deploy-pages.yml
    if (config.adapters?.deploy !== 'pages' && PAGES_WORKFLOWS.includes(f)) continue; // T10d: an existing project never gets the Pages workflow
    if (config.adapters?.deploy !== 'pages' && Object.hasOwn(PROFILE_WORKFLOWS, f)) continue; // T14e: the profile superset belongs to the BEGINNER template only (never a new file for an existing project)
    if (!runsByWorkflow(config, dispatch, 'codex') && CODEX_WORKFLOWS.includes(f)) continue;
    if (!runsByWorkflow(config, dispatch, 'agent-cli') ? AGENT_CLI_WORKFLOWS.includes(f) : isOtherAgentTemplate(config, f)) continue; // T45j: one of the two, by the login
    if (config.updates?.autoMerge !== 'on' && AUTOMERGE_WORKFLOWS.includes(f)) continue; // T74e: the auto-merge of the update pull request exists only when switched on
    if (TAKEOVER_INSPECT_WORKFLOWS.includes(f)) continue; // T94e1: added by a person, before there is anything to install
    if (config.takeover?.compare !== 'on' && TAKEOVER_COMPARE_WORKFLOWS.includes(f)) continue; // T94g2: the comparison exists only when switched on
    if (!hasOfficeFile(config) && OFFICE_WORKFLOWS.includes(f)) continue; // T132, CH22: a project of the wizard, or one that asks for it
    if (config.office?.trial !== true && TRIAL_WORKFLOWS.includes(f)) continue; // T202: only a project that has switched its place for trials on
    if (!walkIsInstalled(config) && WALK_WORKFLOWS.includes(f)) continue; // T196: the weekly walk through the live app exists only when switched on
    if (approvalAppId(config.trust) === null && OVERVIEW_APPROVAL_WORKFLOWS.includes(f)) continue; // T86b3: approving from the overview exists only when switched on
    if (!(isReleaseOn(config) && !answersByReply(config)) && MOBILE_RELEASE_WORKFLOWS.includes(f)) continue; // T95c2: the release of a mobile version exists only when switched on
    if (!isReleaseOn(config) && MOBILE_TRIAL_WORKFLOWS.includes(f)) continue; // T95d1: the same switch
    if (!answersByReply(config) && MOBILE_REPLY_WORKFLOWS.includes(f)) continue; // T95c4: exactly one way to answer is installed
    if (!config.files?.dispatch && DISPATCH_WORKFLOWS.includes(f)) continue;
    if (dispatch !== undefined && !dispatch?.label?.canary && DISPATCH_WORKFLOWS.includes(f)) continue; // T6e: the canary producer throws without `dispatch.label.canary` - a fresh project has none, so it gets no daily failing run
    if ((config.dispatch?.mode !== 'actions' || !config.files?.dispatch) && DISPATCH_ACTIONS_WORKFLOWS.includes(f)) continue; // T6c
    if (!isChatTaskMode(config) && CHAT_TASK_WORKFLOWS.includes(f) && !(isPersonMode(config) && PERSON_WORKFLOWS.includes(f))) continue; // T50d: the instant ack exists only for the hourly chat task; T83b: and for a person who starts the AI
    if (!values) break;
    const installedAs = TRAIN_FILE_NAMES[f] && trainKeys.ok ? trainKeys.names[TRAIN_FILE_NAMES[f]] : agentCliFileName(f);
    if (!templateIsOn(config, `workflows/${f}`)) { off.push({ path: `.github/workflows/${installedAs}`, part: partOf(`workflows/${f}`) }); continue; }
    const noCron = config.servers?.releaseTimer?.enabled === true && TIMER_CRON_WORKFLOWS.includes(f); // T4b: the server timer replaces the cron
    const noTick = (isChatTaskMode(config) || isWorkerTrigger(config)) && DISPATCH_ACTIONS_WORKFLOWS.includes(f); // T50d: no scheduled tick for the chat task; T69g2: nor when the Worker starts it
    const noOidc = DISPATCH_ACTIONS_WORKFLOWS.includes(f) && !hasCopilotRelay(config); // T71e2: `id-token: write` only with the Copilot relay
    const shape = (text) => { const n = `workflows/${f}`; let t = noCron ? stripTimerCrons(text, n) : noTick ? stripTickCron(text, n) : text; if (noOidc) t = stripOidcRelay(t, n); if (takenOver) t = forTakenOver(t, f, n); return prepareSched(prepareOwnPush(t, f, { takenOver, afterPush }, n), f, config, n); };
    add(`.github/workflows/${installedAs}`, `workflows/${f}`, (text) => fillWorkflow(shape(text), values, `workflows/${f}`), join(templatesDir, 'workflows', f));
  }
  const paths = files.map((f) => f.path.toLowerCase());
  for (const p of new Set(paths.filter((x, i) => paths.indexOf(x) !== i))) errors.push(`${p}: two files of Teamwain would have this name (names.* of the release-train data)`);
  // T6e: the starter data files (deploy/*.json): part of the plan so the manifest fingerprints them; `sync` treats them as the project's own data (starter: true).
  try { files.push(...renderStarter(config, { templatesDir, vars }), ...renderCodeRules(config, { templatesDir })); } catch (e) { errors.push(e.message); }
  // T37 (#492): the reviewer's checklist (REVIEW.md) when the project names it (`files.reviewChecklist`); the starter list is the project's own file afterwards.
  const review = reviewChecklistFile(context, lang, templatesDir);
  if (review.file) files.push(review.file);
  if (review.error) errors.push(review.error);
  // The server templates of the Dispatcher: only when the project asks for them (`server` in the config, even `{}`); otherwise nothing changes.
  if (config.server !== undefined) {
    const server = renderServerTemplates(config, { templatesDir });
    files.push(...server.files);
    errors.push(...server.errors);
  }
  // The server templates of the self-hosted runners (T4a): only with `servers` in the config.
  if (config.servers !== undefined) {
    const runners = renderRunnerTemplates(config, { templatesDir, releaseTrain });
    files.push(...runners.files);
    errors.push(...runners.errors);
    // The release-train timer and the pulse probe (T4b): each only with its own section; both run the code of the Dispatcher snapshot.
    for (const part of [renderTimerTemplates(config, { templatesDir }), renderPulseTemplates(config, { templatesDir })]) { files.push(...part.files); errors.push(...part.errors); }
  }
  // T94j: a variable only a switched-off part uses is not missing; one that a rendered template really needs is in `errors`
  if (withClaude && !config.trust?.sites?.length) foreign.push(`.claude/rules/${SITES_RULE}`); // T104: the last website is gone, so is the permission to read it
  foreign.push(...leavingAiWorkflows(config, dispatch)); // T258: the AI is no longer in the settings, so is its workflow
  if (!hasAfterPushFile(config)) foreign.push(AFTER_PUSH_PATH); // T281: the project switched to `pages`, never two small jobs after one push
  if (takenOver) return { ...onlySwitchedOn(config, files, off), foreign: templateIsOn(config, 'blocks/') ? foreign : [], missing: [], errors };
  return { files, foreign, missing, errors };
}
