// core/template/profile.mjs — the BEGINNER profile of the template repository "teamwain-start" (T10b, issue #252): one place for what the template fixes.
// The template carries only what is the same for every repository: the caller workflows (they name no repository: `workflows.repoRef`), the forms, the README.
// Everything that depends on the repository (config, routines, rules, data, package.json, manifest) is written by the bootstrap (`setup --ci`), because a staged `init` never overwrites a file.
import { ADVISOR_KEY, FORM_KEYS } from '#core/setup/issue-form.mjs';

/** Options of `runInit` for the beginner profile (the same choices as the defaults of the form questions that are NOT in the template form). */
export const BEGINNER = Object.freeze({ sessions: 'claude-routines', deploy: 'pages', dispatch: 'actions', packageJson: 'create', repoRef: 'github.repository' });

/** Label that starts the bootstrap, and the title prefix that does the same when GitHub does not apply the label (a new repository from a template has no labels of its own). */
export const START_LABEL = 'teamwain:start';
export const START_TITLE_PREFIX = '[teamwain:start]';
/** Label of the free-text idea form; the role "zadavatel" (T10h) turns the idea into tasks. One source: core/human/constants.mjs. */
export { IDEA_LABEL } from '#core/human/constants.mjs';

/**
 * The questions a beginner answers in the template form: three questions, (T19b, #398) the design input (`design`, `designDetail`: it only writes `design/*`, no workflow changes) and (T14c, #317) the optional field "advisor result" (the last one).
 * The rest keeps the BEGINNER profile (anything that changes which workflows exist would make `sync --check` report a drift): the advisor field does NOT, it only fills `app.*` of the config.
 */
export const TEMPLATE_FORM_KEYS = Object.freeze(['projectLanguage', 'approvers', 'trialIssue', 'design', 'designDetail', ADVISOR_KEY]);
for (const k of TEMPLATE_FORM_KEYS) if (k !== ADVISOR_KEY && !FORM_KEYS.includes(k)) throw new Error(`template form key ${k} is not a question of the setup form`);

/** Identities the workflows are rendered with to prove they do not depend on them (repository, owner, where teamwain lives). */
export const PROBES = Object.freeze([
  { repo: 'probe-owner-a/probe-one', owner: 'probe-owner-a', teamwainDir: '/probe/a/teamwain' },
  { repo: 'probe-owner-b/probe-two-x', owner: 'probe-owner-b', teamwainDir: '/probe/b/teamwain-2' },
]);
