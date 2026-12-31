// core/setup/checklist.mjs — T9g (#246): ONE definition of the installation items (who does it, why, where, how long, how to VERIFY it).
// The overview (`overview.mjs`), the checklist issue in the target project and `teamwain overview --status` all read `installItems()`, so they cannot drift apart.
// Every item has a `verify(ctx)` -> 'done' | 'todo' | 'unknown' (or `{ state, variant, notes }`: the item is then worded by what was found). 'unknown' (e.g. behind a proxy, no right to read) is shown as ⚠️ "verify by hand", NEVER as a false ✅.
// `ctx` = `{ api(method, path, body), repo, root, config, releaseTrain, profile }`; `api` is injected (gh exec in the wizard, the token client in doctor, a fake in tests).
import { wantedLabels } from './steps/labels.mjs';
import { wantedEnvironments } from './steps/environments.mjs';
import { wantedSecrets } from './steps/secret-names.mjs';
import { trialTitle } from './steps/issue.mjs';
import { protectionState } from './steps/secret-protection.mjs';
import { STEPS } from './steps/index.mjs';
import { loadRulesetSettings } from '#core/github/ruleset.mjs';
import { approversProof, environmentsProof, rulesetProof } from './checklist-proof.mjs';
import { switchOf } from '#core/config/takeover.mjs';
import { oldFileNotes, readLockState } from '#core/github/main-lock.mjs';
import { UPSTREAM_REPO } from '#core/update/constants.mjs';
import { ACTIONS_SECRETS } from '#core/dispatch/actions-config.mjs';
import { loadProjectFile } from '#core/config/index.mjs';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { BEGINNER } from '#core/template/profile.mjs';
import { pagesState } from '#adapters/deploy-pages/lib/enable.mjs';
import { routinesPackageUrl } from './routines-run.mjs';
import { AI_FIRST_RUN_STATES, isChatTaskMode, startOf } from '#core/dispatch/ai-mode.mjs';
import { CONNECT_AI, NO_AI, startItem } from './start-mode.mjs';
import { accountsOf } from '#core/dispatch/accounts.mjs';
import { oldWhats } from './old-items.mjs';
import { AUTH_SECRET_NAME } from '#adapters/sessions-codex/lib/constants.mjs';

export const SETUP_LABEL = 'teamwain:setup';
export const MARKER = '<!-- teamwain-setup-checklist v1 -->';
export const WHO = Object.freeze(['auto', 'ai', 'user']);
/** `optional` = the group of the optional items ("security for advanced"): listed, verified, never counted in done X/Y. */
export const OPTIONAL_GROUP = 'optional';
export const GROUP_ICON = Object.freeze({ auto: '🤖', ai: '🧠', user: '👤', [OPTIONAL_GROUP]: '⚪' });
const enc = encodeURIComponent;

/** Who performs the step with this id (`STEPS` of the wizard); anything not listed is done by the wizard. A person types the secret values, so that step is theirs. */
export const STEP_WHO = Object.freeze({ secrets: 'user' });
/** Items that need more than the token of a workflow (`GITHUB_TOKEN`: issues + contents): environments, secrets, rulesets, admin rights. In `ctx.limited` mode they are NOT asked (a 404 / 403 of the token is no answer) and stay 'unknown'. */
export const NEEDS_ADMIN = Object.freeze(new Set(['finish-with-codex', 'step-environments', 'step-ruleset', 'step-secrets', 'step-secret-protection', 'github-admin', 'approvers', 'routines', 'github-token']));
/** Rough minutes per item (ours, like `minutes` of accounts.json: an estimate for a first-timer, not a promise). */
export const STEP_MINUTES = Object.freeze({ labels: 1, environments: 2, ruleset: 2, 'secret-protection': 1, secrets: 10, team: 1, pages: 1, files: 3, issue: 1 });

/**
 * T10c (#258): the BEGINNER profile = the installation the template repository starts (T10b, `setup --ci`): its config says `workflows.repoRef: github.repository` (the callers name no repository).
 * Its manual work is capped (below); what needs admin pages (environments, approvers) is optional, except the lock of the main branch (T88d), and the one secret is a repository secret.
 * Only an explicit `profile.beginner === true` switches it on: the same choices made by hand in the terminal wizard keep the classic checklist (no existing project changes).
 */
export const isBeginnerProfile = (p) => p?.beginner === true;
/** The beginner flag of an installed project: its config carries the repo-less workflows marker of the template (`BEGINNER.repoRef`). */
export const isBeginnerConfig = (config) => config?.workflows?.repoRef === BEGINNER.repoRef;
/** What a beginner does BEFORE the checklist exists (the checklist itself appears only after the form): 1. create the repository from the template, 2. fill in the form. */
export const BEGINNER_PRE_STEPS = Object.freeze(['template', 'form']);
/** Upper limit of the manual steps of a beginner, the two above included (the third connects the AI, the fourth locks the main branch, T88d). A test keeps `manualStepCount` at or under it. */
export const BEGINNER_MAX_MANUAL = 4;
/** Items of the beginner profile that are optional ("security for advanced"): without them the factory runs; each one has a one-sentence risk (`overview.optional.<id>`). */
export const BEGINNER_OPTIONAL = Object.freeze(['step-environments', 'step-secret-protection', 'github-admin', 'approvers', 'merge-pr', 'github-token']);
/** T88d (#823): the ready-made rule a beginner imports on GitHub (the page has a download button). It names no project, so one file fits all; a test compares it with `branchRuleset`. */
export const LOCK_FILE_URL = `https://github.com/${UPSTREAM_REPO}/blob/HEAD/templates/setup/main-lock.json`;

const settings = (repo, page) => `https://github.com/${repo}/settings/${page}`;
const get = async (ctx, path) => ctx.api('GET', path);
const status404 = (e) => e?.status === 404;
/** Runs a verifier; any failure other than the answers it understands is 'unknown'. */
async function safe(fn) { try { return await fn(); } catch { return 'unknown'; } }
const allOf = (flags) => (flags.length === 0 || flags.every(Boolean) ? 'done' : 'todo');

/** The first real run of the AI: an issue / PR that already carries a state label the AI sets (AI_FIRST_RUN_STATES, the same signal as the doctor). No run yet = 'todo', never a false ✅. */
const firstAiRun = (ctx) => safe(async () => {
  const q = loadProjectFile('workQueue', ctx.root).labels;
  for (const key of AI_FIRST_RUN_STATES) {
    const name = q.state?.[key];
    if (!name) continue;
    const list = await get(ctx, `/repos/${ctx.repo}/issues?state=all&labels=${enc(name)}&per_page=1`);
    if (Array.isArray(list) && list.length > 0) return 'done';
  }
  return 'todo';
});

const VERIFY = {
  labels: (ctx) => safe(async () => {
    const want = wantedLabels(ctx.root).names.map((n) => n.toLowerCase());
    const have = new Set((await get(ctx, `/repos/${ctx.repo}/labels?per_page=100`)).map((l) => String(l.name).toLowerCase()));
    return allOf(want.map((n) => have.has(n)));
  }),
  environments: (ctx) => safe(() => environmentsProof({ api: ctx.api, repo: ctx.repo, wanted: wantedEnvironments(ctx.config), branch: ctx.config?.project?.defaultBranch ?? 'main' })),
  ruleset: (ctx) => safe(() => rulesetProof({ api: ctx.api, repo: ctx.repo, settings: loadRulesetSettings(ctx.root) })),
  // T88d: the beginner's lock counts by what applies to the main branch now, not by the name of a rule. A private project on free GitHub answers 403 = 'unknown'.
  // A rule that waits for the gate stamp of a captain who does not run lets nothing be merged: never 'done', and the item says what to do (`variant`); when the captain cannot be read, only to look, never to delete. `notes`: the old files.
  'main-lock': (ctx) => safe(async () => {
    const branch = ctx.config?.project?.defaultBranch ?? 'main';
    const lock = await readLockState({ call: ctx.api, repo: ctx.repo, branch, limited: ctx.limited, variable: switchOf(ctx.config, 'merge') });
    if (lock === 'locked') return 'done';
    return { state: lock === 'unsure' ? 'unknown' : 'todo', ...(lock === 'open' ? {} : { variant: lock }), notes: oldFileNotes(ctx.root, { branch, lock }) };
  }),
  secrets: (ctx) => safe(async () => {
    const wanted = wantedSecrets(ctx.profile?.aiMode === NO_AI ? { ...ctx.config, dispatch: undefined } : ctx.config, ctx.releaseTrain); // T246: without an AI the Dispatcher needs no value yet
    const flags = [];
    for (const env of [...new Set(wanted.map((w) => w.env))]) {
      const names = new Set(((await get(ctx, `/repos/${ctx.repo}/environments/${enc(env)}/secrets?per_page=100`))?.secrets ?? []).map((s) => s.name)); // names only, never a value
      for (const w of wanted.filter((x) => x.env === env)) flags.push(names.has(w.name));
    }
    return allOf(flags);
  }),
  // T12a (#265): secret scanning + push protection. GitHub shows the block only to admins, so an absent block is 'unknown' (never a false ✅ or ⬜); a private repository (paid feature) that is not on is 'unknown' as well.
  'secret-protection': (ctx) => safe(async () => {
    const data = await get(ctx, `/repos/${ctx.repo}`);
    const state = protectionState(data);
    return state === 'on' ? 'done' : state === 'off' && data?.private !== true && !ctx.limited ? 'todo' : 'unknown';
  }),
  // T10j (#284): GitHub Pages is on with the source "GitHub Actions". With the token of a workflow an unreadable / off answer is 'unknown' (never a false ⬜ or ✅); another source is the project's own choice = 'unknown'.
  pages: (ctx) => safe(async () => {
    const r = await pagesState({ call: (m, p) => ctx.api(m, p) }, ctx.repo);
    return r.state === 'on' ? 'done' : r.state === 'off' && !ctx.limited ? 'todo' : 'unknown';
  }),
  team: () => 'unknown', // a local edit committed with the installation PR: nothing on GitHub tells it apart
  files: (ctx) => safe(async () => { try { await get(ctx, `/repos/${ctx.repo}/contents/teamwain.config.json`); return 'done'; } catch (e) { if (status404(e)) return 'todo'; throw e; } }),
  issue: (ctx) => safe(async () => {
    const q = loadProjectFile('workQueue', ctx.root).labels;
    const titles = new Set(LANGUAGES.map((l) => trialTitle(l)));
    const list = await get(ctx, `/repos/${ctx.repo}/issues?state=all&labels=${enc(q.prompt)}&per_page=100`);
    return list.some((i) => titles.has(i.title)) ? 'done' : 'todo';
  }),
  'github-admin': (ctx) => safe(async () => ((await get(ctx, `/repos/${ctx.repo}`))?.permissions?.admin === true ? 'done' : 'todo')),
  approvers: (ctx) => safe(() => approversProof({ api: ctx.api, repo: ctx.repo, wanted: wantedEnvironments(ctx.config), actors: [ctx.config?.project?.owner, ...(ctx.config?.trust?.actors ?? [])].filter(Boolean) })),
  // The config holds only the NAMES of the variables; the ids live in the secret of the dispatch environment. What can be verified is that this secret exists (its content cannot be read);
  // a run mode without that secret has nothing to look at = ⚠️. The first real run (`first-run`) is the proof that the ids are right.
  // T10c: the beginner profile keeps the secret in the REPOSITORY secrets (no environment to create); either place counts as done. A page that cannot be read (no admin right) is 'unknown', never a false ✅.
  routines: (ctx) => safe(async () => {
    const w = wantedSecrets(ctx.config, ctx.releaseTrain, undefined, { beginner: isBeginnerProfile(ctx.profile) }).find((x) => x.name === ACTIONS_SECRETS.env);
    if (!w) return 'unknown';
    const namesAt = async (path) => new Set(((await get(ctx, path))?.secrets ?? []).map((x) => x.name));
    if (isBeginnerProfile(ctx.profile) && (await namesAt(`/repos/${ctx.repo}/actions/secrets?per_page=100`)).has(w.name)) return 'done';
    try { if ((await namesAt(`/repos/${ctx.repo}/environments/${enc(w.env)}/secrets?per_page=100`)).has(w.name)) return 'done'; } catch (e) { if (!status404(e)) throw e; } // no such environment = nothing stored there
    return 'todo';
  }),
  // T10j: the OPTIONAL read token of the Dispatcher (a repository secret; names only). Not found = ⚪, never a problem.
  'github-token': (ctx) => safe(async () => {
    const w = wantedSecrets(ctx.config, ctx.releaseTrain, undefined, { beginner: true }).find((x) => x.name === ACTIONS_SECRETS.githubToken);
    if (!w) return 'unknown';
    return new Set(((await get(ctx, `/repos/${ctx.repo}/actions/secrets?per_page=100`))?.secrets ?? []).map((x) => x.name)).has(w.name) ? 'done' : 'todo';
  }),
  // T50d (#529): `ai.mode: chat-task` - Claude finishes the setup from a chat ("Finish with Claude") and an hourly task does the work. Nothing to read about the task itself (it lives in the person's
  // Claude account), so the ONLY proof is its first run: an issue / PR that already carries a state label the task sets (AI_FIRST_RUN_STATES, the same signal as the doctor). No run yet = todo, never a false ✅.
  'finish-with-claude': (ctx) => firstAiRun(ctx),
  // T59a (#589): "Finish with ChatGPT" - the ChatGPT login of Codex (`codex-login.yml`) stores `CODEX_AUTH_JSON` in the environment secret of the project (names only, never a value; reading it needs admin rights, so a workflow token = 'unknown').
  // A project without `codexEnvironment` (a self-hosted runner with a persistent codex home) has nothing to look at = 'unknown', never a false ✅ or ⬜.
  'finish-with-codex': (ctx) => safe(async () => {
    const env = ctx.config?.adapterOptions?.['sessions-codex']?.codexEnvironment;
    if (typeof env !== 'string' || !env) return 'unknown';
    try { return new Set(((await get(ctx, `/repos/${ctx.repo}/environments/${enc(env)}/secrets?per_page=100`))?.secrets ?? []).map((x) => x.name)).has(AUTH_SECRET_NAME) ? 'done' : 'todo'; } catch (e) { if (status404(e)) return 'todo'; throw e; } // no such environment = no login stored
  }),
  // T59a: "Finish with Copilot" - nothing on GitHub tells whether the cloud agent is switched on for a repository (the settings page is not readable by API), so the ONLY proof is the first real run, as for Claude.
  'finish-with-copilot': (ctx) => firstAiRun(ctx),
  'merge-pr': (ctx) => VERIFY.files(ctx),
  'first-run': (ctx) => safe(async () => {
    const q = loadProjectFile('workQueue', ctx.root).labels;
    const titles = new Set(LANGUAGES.map((l) => trialTitle(l)));
    const list = await get(ctx, `/repos/${ctx.repo}/issues?state=all&labels=${enc(q.prompt)}&per_page=100`);
    const trial = list.find((i) => titles.has(i.title));
    if (!trial) return 'unknown';
    return (trial.state === 'closed' && trial.state_reason !== 'not_planned') || (trial.labels ?? []).some((l) => (l.name ?? l) === q.state?.slouceno) ? 'done' : 'todo';
  }),
};

/**
 * T88d: the beginner locks the main branch by hand (our App gets no admin right), after the AI is connected. Required, unless the project is known to be private: free GitHub has no rules there.
 * Reading the rules of a branch needs no admin right, so the workflow can tick it.
 */
const lockItem = (item, profile) => ({ ...item, who: 'user', minutes: 2, url: settings(profile.repo, 'rules'), extraUrl: LOCK_FILE_URL, variant: 'beginner', verify: VERIFY['main-lock'], needsAdmin: false, ...(profile.private === true ? { optional: true, risk: 'step-ruleset.private' } : {}) });

/** T223 (#1472): no AI is connected and nothing runs the Dispatcher (`dispatch.accounts` may name an AI of their own there), so no item may ask for its token. */
const withoutAi = (p) => p.sessions === 'none' && !isChatTaskMode({ ai: { mode: p.aiMode } }) && !startOf(p.aiMode) && (p.aiMode === NO_AI || !['actions', 'server'].includes(p.run));
/** The items that are only about tokens then: a channel or a deployment that stores a value keeps them. The environments of a classic project are also the ones of its approvals. */
const tokenOnly = (p) => (withoutAi(p) && ['none', 'pages', undefined].includes(p.deploy) && ['none', 'console', undefined].includes(p.notify) ? ['step-secrets', ...(isBeginnerProfile(p) ? ['step-environments'] : [])] : []);

/**
 * The items for a profile `{ repo, sessions, trialIssue }` (from the wizard answers or from `teamwain.config.json`).
 * `ongoing` items are duties without an end (the AI roles, the risk B approval): the overview lists them, the checklist does not (it could never be ticked).
 * @returns {{ id: string, who: string, minutes: number, url: string|null, ongoing?: boolean, step?: string, verify: Function }[]}
 */
export function installItems(profile) {
  const unused = tokenOnly(profile);
  const items = STEPS.filter((s) => !unused.includes(`step-${s.id}`) && !(s.id === 'issue' && profile.trialIssue === 'ne') && !(s.id === 'pages' && profile.deploy !== 'pages')).map((s) => ({ id: `step-${s.id}`, step: s.id, who: STEP_WHO[s.id] ?? 'auto', minutes: STEP_MINUTES[s.id] ?? 1, url: s.id === 'secrets' ? settings(profile.repo, 'secrets/actions') : s.id === 'pages' ? settings(profile.repo, 'pages') : null, verify: VERIFY[s.id] }));
  items.push({ id: 'github-admin', who: 'user', minutes: 5, url: settings(profile.repo, 'actions'), verify: VERIFY['github-admin'] });
  const beginner = isBeginnerProfile(profile);
  // beginner: the repository secrets page (the secret is a repository secret); the item carries the secret too, so the step "secrets" is not a second manual step
  // T83b (#1147): nothing of ours starts the AI (`ai.mode` person-start / github-automation): one step without a key, ticked by the first run
  const start = startItem(profile);
  if (start) items[start.id === CONNECT_AI ? 'unshift' : 'push']({ verify: firstAiRun, ...start }); // T246: an AI comes before everything else
  // T50d (#529): the hourly chat task (`ai.mode: chat-task`) has no Routine, no id and no token to paste: the manual item is "Finish with Claude", ticked by the first run. Without the flag the item stays as it was.
  if (profile.sessions === 'claude-routines' && profile.aiMode === 'chat-task') items.push({ id: 'finish-with-claude', who: 'user', minutes: 3, url: 'https://claude.ai/new', verify: VERIFY['finish-with-claude'] });
  // T59a (#589): the same one-step finish for the other two providers; a person never copies a token here (the GitHub page of the provider is the step). Codex: run "Codex login"; Copilot: switch the cloud agent on.
  else if (profile.sessions === 'codex') items.push({ id: 'finish-with-codex', who: 'user', minutes: 3, url: `https://github.com/${profile.repo}/actions/workflows/codex-login.yml`, verify: VERIFY['finish-with-codex'] });
  else if (profile.sessions === 'github-copilot') items.push({ id: 'finish-with-copilot', who: 'user', minutes: 3, url: settings(profile.repo, 'copilot/coding_agent'), verify: VERIFY['finish-with-copilot'] });
  if (profile.sessions === 'claude-routines' && profile.aiMode !== 'chat-task') items.push({ id: 'routines', who: 'user', minutes: 15, url: beginner ? settings(profile.repo, 'secrets/actions') : 'https://claude.ai', verify: VERIFY.routines, ...(beginner ? { variant: 'beginner', extraUrl: routinesPackageUrl(profile.repo) } : {}) });
  if (beginner && profile.run === 'actions' && !withoutAi(profile)) items.push({ id: 'github-token', who: 'user', minutes: 2, url: settings(profile.repo, 'secrets/actions'), verify: VERIFY['github-token'] });
  if (beginner) { const at = items.findIndex((i) => i.id === 'step-ruleset'); items.push(lockItem(items.splice(at, 1)[0], profile)); }
  items.push({ id: 'approvers', who: 'user', minutes: 2, url: settings(profile.repo, 'environments'), verify: VERIFY.approvers });
  items.push({ id: 'merge-pr', who: 'user', minutes: 1, url: `https://github.com/${profile.repo}/pulls`, verify: VERIFY['merge-pr'], ...(beginner ? { variant: 'beginner' } : {}) });
  if (profile.trialIssue !== 'ne') items.push({ id: 'first-run', who: 'ai', minutes: 0, url: `https://github.com/${profile.repo}/issues`, verify: VERIFY['first-run'] });
  items.push({ id: 'risk-b', who: 'user', ongoing: true, minutes: 0, url: `https://github.com/${profile.repo}/pulls`, verify: () => 'unknown' });
  const marked = items.map((i) => ({ ...i, aiProvider: providerOf(profile), ...(NEEDS_ADMIN.has(i.id) && i.needsAdmin !== false ? { needsAdmin: true } : {}) })); // aiProvider: the heading of the AI group names it (T50d)
  if (!beginner) return marked;
  // T10c: step-secrets is folded into `routines` (one token, one place); the admin-page items are optional and are not counted
  return marked.filter((i) => !(i.id === 'step-secrets' && marked.some((x) => x.id === 'routines' || x.id === 'finish-with-claude' || x.id === start?.id))).map((i) => (BEGINNER_OPTIONAL.includes(i.id) ? { ...i, optional: true } : i));
}

/** The sessions adapter that names the AI for people: with a start mode of T83b the config has none, the mode knows it. */
export const providerOf = (profile) => startOf(profile.aiMode)?.sessions ?? profile.sessions ?? 'none';

/** The manual steps a person does under this profile: the items of `who: 'user'` that are neither optional nor ongoing, plus (beginner) the steps before the checklist. */
export const manualStepCount = (profile) => installItems(profile).filter((i) => i.who === 'user' && !i.optional && !i.ongoing).length + (isBeginnerProfile(profile) ? BEGINNER_PRE_STEPS.length : 0);

/** T246 (#1542): the Dispatcher runs in Actions, but no AI is connected and it has no account of its own. Without `root`, or when the accounts cannot be read, nobody knows = false (the items stay as they were). */
const dispatcherWithoutAi = (config, root) => { try { return Boolean(root) && config.dispatch?.mode === 'actions' && (config.adapters?.sessions ?? 'none') === 'none' && accountsOf(loadProjectFile('dispatch', root)).length === 0; } catch { return false; } };
/** Profile of an installed project (from `teamwain.config.json`), for `overview --status` and `doctor --checklist`. */
export const profileOfConfig = (config, root) => ({ repo: config.project.repo, sessions: config.adapters?.sessions ?? 'none', deploy: config.adapters?.deploy ?? 'none', notify: config.adapters?.notify ?? 'none', run: config.dispatch?.mode ?? 'manual', trialIssue: 'ano', beginner: isBeginnerConfig(config), ...(typeof config.project.private === 'boolean' ? { private: config.project.private } : {}), ...(isChatTaskMode(config) || startOf(config.ai?.mode) ? { aiMode: config.ai.mode } : dispatcherWithoutAi(config, root) ? { aiMode: NO_AI } : {}) });

/** Verifies the checklist items. `ctx.limited` (the token of a workflow) skips the items that need admin rights: they are 'unknown', never asked, never a false ✅. @returns {Promise<{ item: object, state: 'done'|'todo'|'unknown' }[]>} */
export async function verifyItems(items, ctx) {
  const out = [];
  for (const item of items.filter((i) => !i.ongoing)) {
    const r = ctx.api && !(ctx.limited && item.needsAdmin) ? await item.verify(ctx) : 'unknown';
    const { state, ...found } = typeof r === 'string' ? { state: r } : r;
    out.push({ item: { ...item, ...found }, state });
  }
  return out;
}
/** 'manual' = a person ticked an item the machine cannot verify (kept by the workflow); it counts as done, but is shown as a human's word, not as a verified ✅. */
/** Optional rows are shown and verified, but never counted (done X/Y and "all done" ignore them). */
export const progress = (rows) => { const c = rows.filter((r) => !r.item.optional); return { done: c.filter((r) => r.state === 'done' || r.state === 'manual').length, total: c.length }; };
const MARK = { done: '✅', todo: '⬜', unknown: '⚠️', manual: '☑️' };
/** Optional rows that are not done are ⚪ (not ⬜ / ⚠️: nothing is waiting for them). */
const markOf = (r) => (r.item.optional && r.state !== 'done' ? GROUP_ICON[OPTIONAL_GROUP] : MARK[r.state]);

/** The key of an item in the `overview` catalog. T10c: the beginner profile words some items differently (`overview.item.<id>.<variant>.what`). */
const itemKey = (item) => (item.variant ? `${item.id}.${item.variant}` : item.id);
/** Title / what / why of an item in a language (`overview` catalog); a step item takes its text from the step's own `plan`. */
export const itemText = (item, lang) => {
  if (item.textKey) return { what: t(`${item.textKey}.what`, {}, lang), why: t(`${item.textKey}.why`, {}, lang) }; // T83b
  const key = itemKey(item);
  return { what: t(`overview.item.${key}.what`, {}, lang), why: [`overview.item.${key}.why`, ...(item.notes ?? [])].map((k) => t(k, {}, lang)).join(' ') };
};
/** T10e (#259): what / why (and, for an optional item, the risk) of an item in EVERY language, for the dashboard (`core/ui/status.mjs`): the page picks the language, the catalogs stay the only source. */
export const itemTexts = (item) => Object.fromEntries(LANGUAGES.map((l) => [l, { ...itemText(item, l), ...(item.optional ? { risk: optionalRisk(item, l) } : {}) }]));
/** The one-sentence risk of skipping an optional item. */
export const optionalRisk = (item, lang) => [`overview.optional.${item.risk ?? item.id}`, ...(item.notes ?? [])].map((k) => t(k, {}, lang)).join(' ');
const detail = (item, lang) => [item.url, item.extraUrl, item.minutes ? t('overview.minutes', { n: item.minutes }, lang) : null].filter(Boolean).join(' · ');

/** Terminal form of `overview --status`. */
export function statusLines(rows, lang) {
  const p = progress(rows);
  const lines = [t('overview.progress', { done: p.done, total: p.total }, lang)];
  for (const r of rows) lines.push(`${markOf(r)} ${GROUP_ICON[r.item.optional ? OPTIONAL_GROUP : r.item.who]} ${itemText(r.item, lang).what}${r.state === 'unknown' && !r.item.optional ? ` (${t('overview.verifyByHand', {}, lang)})` : ''}${r.state === 'todo' && detail(r.item, lang) ? ` — ${detail(r.item, lang)}` : ''}`);
  return lines;
}

/** Markdown body of the checklist issue: progress on top, a GitHub task list per group. */
export function checklistBody(rows, lang) {
  const ai = rows.find((r) => r.item.aiProvider)?.item.aiProvider ?? 'none';
  const provider = t(ai === 'none' ? 'setup.ci.noAiProvider' : `overview.provider.${ai}`, {}, lang); // T50d: the heading `AI ({provider})` was printed with the placeholder
  const p = progress(rows);
  const out = [MARKER, `# ${t('overview.issue.title', {}, lang)}`, '', `**${t('overview.progress', { done: p.done, total: p.total }, lang)}**`, '', t('overview.issue.note', {}, lang), ''];
  for (const who of WHO) {
    const group = rows.filter((r) => r.item.who === who && !r.item.optional);
    if (!group.length) continue;
    out.push(`## ${GROUP_ICON[who]} ${t(`overview.group.${who}`, { provider }, lang)}`, '');
    for (const r of group) {
      const x = itemText(r.item, lang);
      const tick = r.state === 'done' || r.state === 'manual' ? 'x' : ' ';
      const note = r.state === 'unknown' ? ` _(${t('overview.verifyByHand', {}, lang)})_` : r.state === 'manual' ? ` _(${t('overview.confirmedByHand', {}, lang)})_` : '';
      out.push(`- [${tick}] ${r.state === 'unknown' ? '⚠️ ' : ''}**${x.what}**${note}`, `  ${x.why}${detail(r.item, lang) ? ` ${detail(r.item, lang)}` : ''}`);
      if (r.item.steps) out.push(...r.item.steps(lang).map((s, i) => `  ${i + 1}. ${s}`)); // T212: the exact steps, only here (the overview has one line per item)
    }
    out.push('');
  }
  const optional = rows.filter((r) => r.item.optional);
  if (optional.length) { // T10c: plain bullets, no checkbox (the issue's own "x of y tasks" counter must not count them)
    out.push(`## ${GROUP_ICON[OPTIONAL_GROUP]} ${t(`overview.group.${OPTIONAL_GROUP}`, {}, lang)}`, '');
    for (const r of optional) out.push(`- ${markOf(r)} **${itemText(r.item, lang).what}**`, `  ${optionalRisk(r.item, lang)}${detail(r.item, lang) ? ` ${detail(r.item, lang)}` : ''}`);
    out.push('');
  }
  return out.join('\n');
}

/** THE checklist issue of a repository (label `teamwain:setup`, then the marker), open or closed; null when there is none. */
export async function findChecklistIssue(api, repo) {
  const list = await api('GET', `/repos/${repo}/issues?state=all&labels=${enc(SETUP_LABEL)}&per_page=100`);
  return (Array.isArray(list) ? list : []).find((i) => !i.pull_request && String(i.body ?? '').includes(MARKER)) ?? null;
}

/** Items a person ticked by hand in `body` (`- [x] ... **what** ...`) among the rows the machine could not verify; those rows become 'manual'. An issue of an older version has the earlier wording (T224: `old-items.mjs`). */
export function keepManualTicks(rows, body, lang) {
  const lines = String(body ?? '').split('\n').filter((l) => /^- \[x\] /i.test(l));
  const ticked = (item) => [itemText(item, lang).what, ...oldWhats(item.textKey ?? itemKey(item), lang)].some((what) => lines.some((l) => l.includes(`**${what}**`)));
  return rows.map((r) => (r.state === 'unknown' && ticked(r.item) ? { ...r, state: 'manual' } : r));
}

/**
 * Creates or updates THE checklist issue (found by the label `teamwain:setup`, then by the marker). The body is regenerated from the real state, so a hand-made tick is overwritten
 * (`keepManual`: not for an item the machine cannot verify - the workflow of T9h keeps a person's tick there, shown as 'confirmed by hand').
 * All done -> comment + close; a closed issue with something undone again -> reopened. `found` = the issue the caller already looked up (null = none, undefined = look it up).
 * @returns {Promise<{ url: string, closed: boolean, done: number, total: number, created: boolean }>}
 */
export async function syncChecklistIssue({ api, repo, rows, lang, keepManual = false, found }) {
  const have = found === undefined ? await findChecklistIssue(api, repo) : found;
  const kept = keepManual && have ? keepManualTicks(rows, have.body, lang) : rows;
  const body = checklistBody(kept, lang);
  const p = progress(kept);
  const finished = p.total > 0 && p.done === p.total;
  try { await api('GET', `/repos/${repo}/labels/${enc(SETUP_LABEL)}`); } catch (e) { if (e?.status === 404) await api('POST', `/repos/${repo}/labels`, { name: SETUP_LABEL, color: '0e8a16' }); else throw e; }
  if (!have) {
    const made = await api('POST', `/repos/${repo}/issues`, { title: t('overview.issue.title', {}, lang), body, labels: [SETUP_LABEL] });
    if (finished) { await api('POST', `/repos/${repo}/issues/${made.number}/comments`, { body: t('overview.issue.ready', {}, lang) }); await api('PATCH', `/repos/${repo}/issues/${made.number}`, { state: 'closed' }); }
    return { url: made.html_url ?? '', closed: finished, created: true, ...p };
  }
  const patch = { body, ...(finished && have.state === 'open' ? { state: 'closed' } : {}), ...(!finished && have.state === 'closed' ? { state: 'open' } : {}) };
  if (patch.body !== have.body || patch.state) await api('PATCH', `/repos/${repo}/issues/${have.number}`, patch);
  if (finished && have.state === 'open') await api('POST', `/repos/${repo}/issues/${have.number}/comments`, { body: t('overview.issue.ready', {}, lang) });
  return { url: have.html_url ?? '', closed: finished, created: false, ...p };
}

/**
 * T9h (#250): one pass of the workflow `teamwain-setup-check` (the token of a workflow = `limited`). A closed checklist issue = the check is finished: nothing is read or written.
 * A missing issue is created; the items that need admin rights stay ⚠️ "verify by hand" (a person's tick there is kept), never a false ✅.
 * @returns {Promise<{ action: 'finished'|'created'|'updated', url: string, lines: string[] }>}
 */
export async function runSetupCheck({ api, config, releaseTrain, root, lang }) {
  const profile = profileOfConfig(config, root);
  const have = await findChecklistIssue(api, profile.repo);
  if (have?.state === 'closed') return { action: 'finished', url: have.html_url ?? '', lines: [t('overview.check.finished', {}, lang)] };
  const rows = await verifyItems(installItems(profile), { api, repo: profile.repo, root, config, releaseTrain, profile, limited: true });
  const issue = await syncChecklistIssue({ api, repo: profile.repo, rows, lang, keepManual: true, found: have });
  return { action: issue.created ? 'created' : 'updated', url: issue.url, lines: [...statusLines(keepManualTicks(rows, have?.body, lang), lang), `checklist: ${issue.url}${issue.closed ? ' (closed: ready)' : ''}`] };
}
