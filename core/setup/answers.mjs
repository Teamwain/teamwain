// core/setup/answers.mjs — the questions of `teamwain setup`, their defaults, validation and the mapping to the options of `runInit` (T6a, issue #178).
// No factory logic here: the wizard only collects choices and hands them to the existing `init`.
import { DEPLOY_CHOICES, SESSION_AGENTS, WEBHOOK_FORMATS } from '#core/init/init.mjs';
import { isLogin } from '#core/github/login.mjs';
import { NOTIFY_CHOICES } from './accounts.mjs';
import { buildAdapterKnown } from '#core/build/starter.mjs';
import { chatLanguageProblem, DEFAULT_CHAT_LANGUAGE } from '#core/init/chat.mjs';
import { DEFAULT_LANGUAGE, LANGUAGES, t } from '#core/i18n/index.mjs';
import { PACKAGE_MODES } from '#core/init/node-project.mjs';
import { DEFAULT_DESIGN, DESIGN_CHOICES, designDetailProblem } from '#core/design/brief.mjs';

export const RUN_CHOICES = ['server', 'actions', 'manual'];
export const SESSIONS = ['claude-routines', 'codex', 'github-copilot', 'agent-cli'];
export const NOTIFY = NOTIFY_CHOICES;
export const BUILD = ['none', 'codemagic', 'eas'];
export const PLACEHOLDER_REPO = 'OWNER/NAME';
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
/** T8d: a GitHub team `org/slug` (an approver entry that is not a login). */
export const TEAM_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9](?:[A-Za-z0-9_-]{0,99})$/;
const YES = (v) => v === true || /^(y|yes|a|ano|ja|true)$/i.test(String(v));
const NO = (v) => v === false || /^(n|no|ne|nein|false)$/i.test(String(v));

/** T9a: yes/no answers are accepted in both languages (`yes|no`, `ano|ne`, booleans) and stored as ONE internal value, `ano` | `ne` (unchanged stored values and behaviour). Anything else is returned as is (then rejected by the choices check). */
export const YES_NO = Object.freeze(['ano', 'ne']);
export const normalizeYesNo = (v) => (YES(v) ? 'ano' : NO(v) ? 'ne' : v);
/** The yes/no choice as offered to a person in a language: `yes/no` (en), `ano/ne` (cs, the legacy language and any other). */
export const yesNoHint = (lang = DEFAULT_LANGUAGE) => t('setup.prompt.yesNo', {}, lang);
/** A stored yes/no value shown in a language (`ano` -> `yes` in en). */
export const yesNoLabel = (v, lang = DEFAULT_LANGUAGE) => (v === 'ano' ? t('setup.prompt.yes', {}, lang) : v === 'ne' ? t('setup.prompt.no', {}, lang) : v);

/** Text of a question in a language (T7d): the catalog key is `setup.question.<name>` (`name` = the key of the question, except `projectLanguage` -> `language` and `language` -> `chatLanguage`). */
export const questionText = (q, lang = DEFAULT_LANGUAGE) => t(`setup.question.${QUESTION_NAMES[q.key] ?? q.key}`, {}, lang);
const QUESTION_NAMES = Object.freeze({ projectLanguage: 'language', language: 'chatLanguage' });

/** T9e: the four commands of a project with its own stack (`packageJson: own`); no default, the person must name them. Key `installCommand` -> `commands.install`, ... */
const COMMAND_QUESTIONS = ['install', 'build', 'check', 'checkFull'].map((k) => ({ key: `${k}Command`, text: t(`setup.question.${k}Command`), when: (a) => a.packageJson === 'own', def: () => undefined }));

/** Questions in order. `text` = the text in the default language (en); `questionText(q, lang)` gives another one. `when` = asked only for matching earlier answers; `choices` = closed list; `def` = default (may depend on earlier answers). */
export const QUESTIONS = [
  // T7c: the first question; asked before the language is known, so its text is the default language (`en`). `projectLanguage` = project.language (the existing `language` answer is the name of the CHAT language).
  { key: 'projectLanguage', text: t('setup.question.language'), choices: LANGUAGES, def: () => DEFAULT_LANGUAGE },
  { key: 'repo', text: t('setup.question.repo'), def: () => undefined },
  { key: 'owner', text: t('setup.question.owner'), def: (a) => a.repo?.split('/')[0] },
  { key: 'approvers', text: t('setup.question.approvers'), def: () => '' },
  { key: 'sessions', text: t('setup.question.sessions'), choices: SESSIONS, def: () => 'claude-routines' },
  { key: 'agent', text: t('setup.question.agent'), choices: SESSION_AGENTS, when: (a) => a.sessions === 'agent-cli', def: () => 'codex' },
  { key: 'run', text: t('setup.question.run'), choices: RUN_CHOICES, def: () => 'actions' },
  { key: 'deploy', text: t('setup.question.deploy'), choices: DEPLOY_CHOICES, def: () => 'none' },
  { key: 'notify', text: t('setup.question.notify'), choices: NOTIFY, def: () => 'none' },
  { key: 'format', text: t('setup.question.format'), choices: WEBHOOK_FORMATS, when: (a) => a.notify === 'webhook', def: () => 'slack' },
  { key: 'build', text: t('setup.question.build'), choices: BUILD, def: () => 'none' },
  { key: 'trialIssue', text: t('setup.question.trialIssue'), yesNo: true, choices: ['ano', 'ne'], def: () => 'ano' },
  { key: 'chat', text: t('setup.question.chat'), yesNo: true, choices: ['ne', 'ano'], def: () => 'ne' },
  { key: 'language', text: t('setup.question.chatLanguage'), when: (a) => YES(a.chat), def: () => DEFAULT_CHAT_LANGUAGE },
  // T8c: asked last (the scripted interactive tests answer the earlier ones by position); only used for a repository of an organization.
  { key: 'collaborators', text: t('setup.question.collaborators'), yesNo: true, choices: ['ne', 'ano'], def: () => 'ne' },
  // T9e (#244): asked only when the project has no package.json (`ctx.noPackageJson`, the caller looks at the directory): `create` (default) = the minimal package.json + lockfile with placeholder
  // scripts, so the CI does not go red right after the install; `own` = another stack, the commands follow. A project WITH a package.json is never asked (the answer may still be given in an answers file).
  { key: 'packageJson', text: t('setup.question.packageJson'), choices: PACKAGE_MODES, optional: true, ask: (a, ctx) => ctx?.noPackageJson === true, def: (a, ctx) => (ctx?.noPackageJson ? 'create' : undefined) },
  ...COMMAND_QUESTIONS,
  // T19b (#398): the design input. Never asked by the terminal wizard (`ask` is false: the starter that reads it is written by the installation from an issue); the issue form and an answers file carry it.
  // `design` defaults to `none` (then the first task of the project is a design proposal a person approves); `designDetail` = the link / the brand line / the reference / a note (one line, validated in `designDetailProblem`).
  { key: 'design', text: t('setup.question.design'), choices: DESIGN_CHOICES, optional: true, ask: () => false, def: () => DEFAULT_DESIGN },
  { key: 'designDetail', text: t('setup.question.designDetail'), when: (a) => a.design !== undefined && a.design !== DEFAULT_DESIGN, optional: true, ask: () => false, def: () => undefined },
];

/** `approvers` answer (text with commas or a list) -> unique entries: GitHub logins and (T8d) teams `org/slug`. */
export const approverList = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean))];

export const approverLogins = (v) => approverList(v).filter((x) => !x.includes('/'));
export const approverTeams = (v) => approverList(v).filter((x) => x.includes('/'));
export const wantsCollaborators = (a) => YES(a?.collaborators);

/** Fills defaults and validates. `lenient` (for --plan) allows a missing repo. @returns {{ answers: object, errors: string[] }} */
export function normalizeAnswers(raw, { lenient = false, ctx = {} } = {}) {
  const errors = [];
  const a = {};
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const known = new Set(QUESTIONS.map((q) => q.key));
  for (const k of Object.keys(src)) if (!known.has(k)) errors.push(`unknown answer: ${k}`);
  for (const q of QUESTIONS) {
    if (q.when && !q.when(a)) { if (src[q.key] !== undefined) errors.push(`answer "${q.key}" does not apply to the other answers`); continue; }
    let v = src[q.key] ?? q.def(a, ctx) ?? (lenient && q.key === 'repo' ? PLACEHOLDER_REPO : undefined);
    if (v === undefined) { if (!q.optional) errors.push(`missing answer: ${q.key}`); continue; }
    if (/Command$/.test(q.key) && !String(v).trim()) { errors.push(`${q.key} must not be empty`); continue; }
    if (q.yesNo) v = normalizeYesNo(v);
    if (q.choices && !q.choices.includes(v)) { errors.push(`${q.key} must be one of ${q.yesNo ? `${yesNoHint('en')} (${q.choices.join('|')})` : q.choices.join('|')}, got ${JSON.stringify(v)}`); continue; }
    a[q.key] = v;
  }
  if (a.repo && !REPO_RE.test(a.repo)) errors.push(`repo must look like owner/name, got ${JSON.stringify(a.repo)}`);
  if (a.approvers !== undefined && approverList(a.approvers).some((l) => !isLogin(l) && !TEAM_RE.test(l))) errors.push(`approvers must be GitHub logins or teams (org/team) separated by commas, got ${JSON.stringify(a.approvers)}`);
  // T8d: a team must belong to the organization that owns the repository (an environment reviewer team is looked up in that organization).
  if (a.repo && REPO_RE.test(a.repo)) for (const team of approverTeams(a.approvers)) if (team.split('/')[0].toLowerCase() !== a.repo.split('/')[0].toLowerCase()) errors.push(`approver team ${team} must belong to the organization ${a.repo.split('/')[0]} (the owner of the repository)`);
  if (a.owner && !isLogin(a.owner)) errors.push(`owner must be a GitHub login, got ${JSON.stringify(a.owner)}`);
  if (a.build && a.build !== 'none' && !buildAdapterKnown(a.build)) errors.push(`unknown build adapter: ${a.build}`);
  if (a.language && chatLanguageProblem(a.language)) errors.push(chatLanguageProblem(a.language));
  if (a.design) { const problem = designDetailProblem(a.design, a.designDetail); if (problem) errors.push(problem); }
  return { answers: a, errors };
}

/** Options of `runInit` for the answers (the same choices as the `init` flags; `none` means "flag not given"). */
export function initOptions(a, dir) {
  return {
    dir, repo: a.repo, owner: a.owner, language: a.projectLanguage,
    // T8d: teams are NOT trust.actors (an actor is a login: expanding a team would be approval logic); they only become environment reviewers.
    ...(approverLogins(a.approvers).length ? { actors: approverLogins(a.approvers) } : {}),
    deploy: a.deploy,
    sessions: a.sessions === 'github-copilot' ? 'copilot' : a.sessions,
    ...(a.aiMode ? { aiMode: a.aiMode } : {}), // T83b: set by `answersFor`, never a question
    ...(a.sessions === 'agent-cli' ? { agent: a.agent } : {}),
    ...(a.run === 'server' ? { server: true } : {}),
    ...(a.run === 'actions' ? { dispatch: 'actions' } : {}),
    ...(a.notify === 'webhook' ? { notify: 'webhook', format: a.format } : a.notify && a.notify !== 'none' ? { notify: a.notify } : {}),
    ...(a.build && a.build !== 'none' ? { build: a.build } : {}),
    ...(YES(a.chat) ? { chat: true, chatLanguage: a.language } : {}),
    ...(a.design ? { design: { choice: a.design, detail: a.designDetail ?? '', lang: a.projectLanguage } } : {}), // T19b: read by the bootstrap (`stagedInit`), ignored by `runInit`
    ...(a.packageJson ? { packageJson: a.packageJson } : {}),
    ...(a.packageJson === 'own' ? { commands: { install: a.installCommand, build: a.buildCommand, check: a.checkCommand, checkFull: a.checkFullCommand } } : {}),
  };
}

/** The `teamwain init …` command equal to `initOptions` (for the plan and the guide). */
export function initCommand(a) {
  const o = initOptions(a, '.');
  const parts = ['teamwain init', `--repo ${o.repo}`, `--owner ${o.owner}`, `--adapter-deploy ${o.deploy}`, `--sessions ${o.sessions}`];
  if (o.language && o.language !== DEFAULT_LANGUAGE) parts.push(`--language ${o.language}`); // `init` writes the default (en) itself
  if (o.agent) parts.push(`--agent ${o.agent}`);
  for (const l of o.actors ?? []) parts.push(`--approver ${l}`);
  if (o.server) parts.push('--server');
  if (o.dispatch) parts.push(`--dispatch ${o.dispatch}`);
  if (o.notify) parts.push(o.format ? `--notify ${o.notify} --format ${o.format}` : `--notify ${o.notify}`);
  if (o.build) parts.push(`--build ${o.build}`);
  if (o.chat) parts.push(`--chat --chat-language ${JSON.stringify(o.chatLanguage)}`);
  if (o.packageJson) parts.push(`--package-json ${o.packageJson}`);
  if (o.commands) parts.push(...[['install', 'install'], ['build', 'build'], ['check', 'check'], ['checkFull', 'check-full']].map(([k, f]) => `--${f}-command ${JSON.stringify(o.commands[k])}`));
  return parts.join(' ');
}
