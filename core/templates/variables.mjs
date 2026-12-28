// core/templates/variables.mjs — the single list of template variables (templates/**), where each value comes from and its default.
// `source`: config = teamwain.config.json, data = the release-train / pr-repair data files of the project, derived = computed here, vars = the project's
// own template variables (`teamwain.templates.json`, written by `teamwain init`, #13). T2i: `commands`, `docs`, `names.gateJob`, `prSections`, `ignore` moved to config. A variable WITHOUT `default` is required: a missing value is an error.
// docs/sablony.md is generated from this list (and a test keeps the two in sync).

const GENERIC_LABELS = {
  'labels.ready': 'ready-to-ship', 'labels.blocked': 'ship-blocked',
  'labels.needsRebase': 'needs-rebase', 'labels.needsHuman': 'needs-human', 'labels.needsChat': 'needs-chat',
  'labels.opravar1': 'opravar-1', 'labels.opravar2': 'opravar-2', 'labels.dorovnani1': 'dorovnani-1', 'labels.dorovnani2': 'dorovnani-2',
};
const NONE = '(nenastaveno)';

/**
 * T7r: the defaults above are the `cs` texts (today's output, parity). For another language the cs SENTINEL text (a default, or the schema default of the config) is replaced by this table:
 * `cs default -> { <language>: text }`. A language not listed here keeps the `cs` text. docs/sablony.md still shows the `cs` default.
 */
export const LOCALIZED_DEFAULTS = Object.freeze({
  [NONE]: { en: '(not set)', de: '(nicht gesetzt)' },
  '(žádná další)': { en: '(none)', de: '(keine weiteren)' },
  '(žádný příkaz)': { en: '(no command)', de: '(kein Befehl)' },
});

/** @type {{ name: string, source: 'config'|'data'|'derived'|'vars', default?: string, doc: string }[]} */
export const VARIABLES = [
  { name: 'repo', source: 'config', doc: '`project.repo` (owner/name)' },
  { name: 'defaultBranch', source: 'config', doc: '`project.defaultBranch`' },
  { name: 'timezone', source: 'config', doc: '`project.timezone`' },
  { name: 'owner', source: 'config', doc: 'first of `trust.actors` (login of the owner; empty list = error)' },
  { name: 'teamwainDir', source: 'vars', doc: 'ABSOLUTE path of the pinned teamwain checkout the agent runs scripts from (never from the PR / working copy)' },
  { name: 'teamwainBin', source: 'derived', doc: 'command that runs the teamwain CLI from the pinned checkout: `node <teamwainDir>/bin/teamwain.mjs` (`chat-ok`, `approval require`, `touches-scope`, …)' },
  { name: 'trustedSites', source: 'config', default: '', doc: 'T104: `trust.sites`, the websites the AI reads without asking (comma separated); the rule `proverene-weby.md` exists only when there are some' },
  { name: 'dataPaths', source: 'derived', doc: '`teamwain.config.json` + every set `files.*` path (what `git archive origin/<branch>` unpacks for `TEAMWAIN_PROJECT_ROOT`)' },
  ...Object.entries(GENERIC_LABELS).map(([name, def]) => ({ name, source: 'data', default: def, doc: `label (release-train / pr-repair data \`labels\`), default \`${def}\`` })),
  { name: 'names.shipWorkflows', source: 'data', default: 'teamwain-ship-workflows.yml', doc: 'release-train data `names.shipWorkflows`' },
  { name: 'names.environment', source: 'data', default: 'teamwain-workflows', doc: 'release-train data `names.environment`' },
  { name: 'names.gateJob', source: 'config', default: 'gate', doc: 'name of the gate job / runner as it appears in the captain comment and job names' },
  ...['workQueue', 'risk', 'releaseTrain', 'prRepair', 'approvalTiers', 'gateRisk', 'runtimeSa', 'publicEndpoints', 'conflictAllowlist', 'selfCheck'].map((k) => ({ name: `files.${k}`, source: 'config', default: NONE, doc: `\`files.${k}\` (path; \`${NONE}\` when not set)` })),
  { name: 'files.dispatch', source: 'vars', default: NONE, doc: 'dispatcher configuration file (→ #54)' },
  { name: 'files.credentials', source: 'vars', default: NONE, doc: 'file with the project credentials map (never opened by an agent)' },
  { name: 'files.semgrepBaseline', source: 'vars', default: NONE, doc: 'tolerated-findings baseline of the project scanner' },
  { name: 'files.reviewChecklist', source: 'vars', default: '', doc: 'optional review checklist (shadow mode); empty = the point is skipped' },
  { name: 'commands.install', source: 'config', default: 'npm ci --ignore-scripts', doc: 'install command (lockfile binding, no lifecycle scripts)' },
  { name: 'commands.build', source: 'config', default: 'npm run build', doc: 'build command' },
  { name: 'commands.check', source: 'config', default: 'npm run check', doc: 'fast check (what a push runs)' },
  { name: 'commands.checkFull', source: 'config', default: 'npm run check:full', doc: 'full gate (what a merge needs)' },
  { name: 'commands.regenerate', source: 'config', default: '(žádný příkaz)', doc: 'command that regenerates generated files locally' },
  { name: 'installTrees', source: 'vars', default: '.', doc: 'directories that have their own install (comma separated)' },
  { name: 'docs.routines', source: 'config', default: NONE, doc: 'project doc: how to set the routines up' },
  { name: 'docs.routinesBackground', source: 'config', default: NONE, doc: 'project doc: routine rationale and history' },
  { name: 'docs.workflow', source: 'config', default: NONE, doc: 'project doc: way of working incl. the REPORT format' },
  { name: 'docs.security', source: 'config', default: NONE, doc: 'project doc: security checklist (Bezpečnostní hlídka)' },
  { name: 'docs.codeIndex', source: 'config', default: NONE, doc: 'where names of functions / files can be verified (entry point or index)' },
  { name: 'docs.gate', source: 'config', default: '', doc: 'documentation gate before a push; empty = none' },
  { name: 'prSections', source: 'config', default: '', doc: 'PR description sections the project requires (e.g. `## Wiring`); empty = none' },
  { name: 'ignore.titleTags', source: 'config', default: '`[PRACTICE]`', doc: 'title tag of practice PRs the routines never touch' },
  { name: 'ignore.numbers', source: 'config', default: '#0', doc: 'number(s) of practice PRs the routines never touch' },
  { name: 'protectedRepos', source: 'vars', default: '(žádná další)', doc: 'other repositories the routines must never touch' },
  { name: 'sensitiveFiles', source: 'vars', default: NONE, doc: 'access-rule files nobody may change in a repair (e.g. rules, indexes)' },
  { name: 'iamPaths', source: 'vars', default: NONE, doc: 'permission / account scripts and data nobody may change in a repair' },
  { name: 'endpointPaths', source: 'vars', default: NONE, doc: 'directories with public endpoints (risk `contentScope`)' },
  { name: 'endpointMarkers', source: 'vars', default: NONE, doc: 'code markers of an endpoint (e.g. `onCall` / `onRequest`)' },
  { name: 'trainPaths', source: 'vars', default: NONE, doc: 'code of the release train in the project (a night shift never touches it)' },
  { name: 'trainTestsPaths', source: 'vars', default: NONE, doc: 'tests of the release train a workflow repair may touch' },
  { name: 'serverPaths', source: 'vars', default: NONE, doc: 'server configuration paths (deny list of the Hlídka)' },
  { name: 'guidePaths', source: 'vars', default: NONE, doc: 'guides an agent may adjust when they only reference a changed thing' },
  { name: 'codeownersPath', source: 'vars', default: 'CODEOWNERS', doc: 'CODEOWNERS file' },
  { name: 'hooksPaths', source: 'vars', default: '.husky/**', doc: 'git hook paths (factory guard paths besides `.claude/**` and `CLAUDE.md`)' },
  { name: 'hooksGlobsJs', source: 'derived', doc: 'JS array literal of the globs of `hooksPaths` (for the risk snippet of the Recenzent); an entry that cannot be compared becomes `**` = every change is B' },
  { name: 'hooksPathsJs', source: 'derived', doc: '`hooksPaths` as a JS string literal that is safe inside `node -e "…"` (for the risk snippet of the Recenzent)' },
  { name: 'generatedPaths', source: 'vars', default: NONE, doc: 'generated files with the `generated` conflict strategy' },
  { name: 'securityScanPaths', source: 'vars', default: NONE, doc: 'paths unpacked for the endpoint scanner (source roots + registry)' },
  { name: 'securityModules', source: 'vars', default: NONE, doc: 'rotation of modules for the weekly deep pass, in order (`**0** a → **1** b …`)' },
  { name: 'securityModuleCount', source: 'vars', default: '1', doc: 'number of modules in the rotation' },
  { name: 'approveChannel', source: 'derived', doc: '`adapters.approve` (the approval channel, `none` or a channel adapter)' },
  { name: 'train.windows', source: 'vars', default: NONE, doc: 'deploy windows (times)' },
  { name: 'train.captainSchedule', source: 'vars', default: NONE, doc: 'when the captain runs' },
  { name: 'train.hotfixWorkflow', source: 'vars', default: NONE, doc: 'hotfix workflow file' },
  { name: 'train.sharedModules', source: 'vars', default: NONE, doc: 'shared modules (a PR changing them is titled `[shared]`)' },
  { name: 'rulePaths.git', source: 'vars', default: '["**"]', doc: 'JSON list: `paths:` of the rule `brana-git.md`' },
  { name: 'rulePaths.train', source: 'vars', default: '[".github/workflows/**"]', doc: 'JSON list: `paths:` of `release-vlak.md`' },
  { name: 'rulePaths.tests', source: 'vars', default: '["**/__tests__/**", "**/*.test.*"]', doc: 'JSON list: `paths:` of `testy-skenery.md`' },
  { name: 'rulePaths.approval', source: 'vars', default: '[".claude/routines/**"]', doc: 'JSON list: `paths:` of `automatizace-schvalovani.md`' },
  { name: 'rulePaths.deployFirebase', source: 'vars', default: '["functions/**"]', doc: 'JSON list: `paths:` of `deploy-firebase.md` (adapter `firebase` only)' },
  { name: 'firebase.projectId', source: 'config', doc: '`adapterOptions.deploy-firebase.projectId` (adapter `firebase` only)' },
  { name: 'firebase.region', source: 'config', doc: '`adapterOptions.deploy-firebase.region` (adapter `firebase` only)' },
  { name: 'firebase.discoveryTimeout', source: 'config', doc: '`adapterOptions.deploy-firebase.discoveryTimeout` (adapter `firebase` only)' },
];

/**
 * T7p: language-dependent protocol tokens for the STARTER data files (templates/starter/*.json) — `{{tokens.<name>}}`. Deliberately NOT in VARIABLES: those
 * are the variables of the agent templates (a test keeps them 1:1 with docs/sablony.md); these are filled from the registry core/protocol/tokens.mjs for the project language.
 * name -> token id of the registry (`label.<state>` ids are the keys of `labels.state` in work-queue.json).
 */
export const STARTER_TOKENS = Object.freeze({
  'tokens.state.navrh': 'label.navrh', 'tokens.state.pripraveno': 'label.pripraveno', 'tokens.state.bezi': 'label.bezi',
  'tokens.state.review': 'label.review', 'tokens.state.slouceno': 'label.slouceno', 'tokens.state.blokovano': 'label.blokovano',
  'tokens.reportMark': 'heading.report', 'tokens.fixMark': 'review.fix', 'tokens.needsChatMark': 'review.needsChat',
  // T7q: the remaining marks of pr-repair.json and the required sections of a task (work-queue.json `sections.required`, `repoCheck.security.criteriaHeading`)
  'tokens.approvedMark': 'review.approvedA', 'tokens.approvedNoLabelMark': 'review.approvedANoLabel', 'tokens.riskBMark': 'review.riskB',
  'tokens.section.context': 'section.context', 'tokens.section.step0': 'section.step0', 'tokens.section.criteria': 'section.criteria',
  'tokens.section.production': 'section.production', 'tokens.section.stop': 'section.stop', 'tokens.section.doNot': 'section.doNot', 'tokens.section.report': 'section.report',
  // T7r: headings of the night shift data (`nightShift.reviewHeading` / `reservationHeading` / `noteHeading`)
  'tokens.heading.taskReview': 'heading.taskReview', 'tokens.heading.nightReservation': 'heading.nightReservation', 'tokens.heading.night': 'heading.night',
  // texts of work-queue.json that depend on the language (registry ids `text.*`): descriptions of the priority classes, the `shared` note, the pattern of the security criterion
  'tokens.text.metaShared': 'text.metaShared', 'tokens.text.criteriaPattern': 'text.criteriaPattern',
  'tokens.text.class.opravaProdukce': 'text.class.opravaProdukce', 'tokens.text.class.deadline': 'text.class.deadline', 'tokens.text.class.c8': 'text.class.c8', 'tokens.text.class.ostatni': 'text.class.ostatni',
});

/** Names that only exist for the `firebase` deploy adapter (the others are always defined). */
export const FIREBASE_ONLY = VARIABLES.filter((v) => v.name.startsWith('firebase.') || v.name === 'rulePaths.deployFirebase').map((v) => v.name);

/** Flat `{ 'a.b': value }` -> nested `{ a: { b: value } }`. */
export function nest(flat) {
  const root = {};
  for (const [path, value] of Object.entries(flat)) {
    const keys = path.split('.');
    let cur = root;
    for (const k of keys.slice(0, -1)) cur = cur[k] ??= {};
    cur[keys.at(-1)] = value;
  }
  return root;
}
