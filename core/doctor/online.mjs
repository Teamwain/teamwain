// core/doctor/online.mjs — `teamwain doctor --online`: GitHub API READ-ONLY (GET). The client is injected (tests pass a fake, nothing here opens a socket).
// Only NAMES and settings are read; a secret value is not even available from these endpoints. A check that cannot read (no right, no network) says so as a warning,
// never as a pass. A write is impossible by construction: `readOnly` refuses every method but GET (STOP condition of the task).
import { checkApprovalEnvironment } from '#core/approval/environment.mjs';
import { trainNames } from '#core/train/names.mjs';
import { compareTags } from '#core/update/version.mjs';
import { error, warn } from './finding.mjs';
import { trOf } from './msg.mjs';
import { T4F_ENVIRONMENTS, deployFile } from './checks-deploy.mjs';
import { isSelfHosted, teamwainPins } from './checks-gate.mjs';
import { checkDispatchActionsOnline } from './checks-dispatch.mjs';
import { checkCodexAuthOnline, checkCopilotEnabled, checkPublicRepo } from './checks-sessions.mjs';
import { checkSetupSecretsOnline } from './checks-setup-secrets.mjs';
import { checkTeamOnline } from './checks-team.mjs';
import { checkSecretProtectionOnline } from './checks-secret-protection.mjs';
import { checkUndoSettingOnline } from './checks-undo.mjs';
import { checkAppProfileOnline } from './checks-app-profile.mjs';
import { checkBackendMigrateOnline } from './checks-backend-migrate.mjs';
import { checkAiStartOnline } from './checks-ai-start.mjs';
import { checkHourlyRoutineOnline } from './checks-hourly.mjs';
import { checkInactivityOnline } from './checks-inactivity.mjs';
import { checkMainLockOnline } from './checks-main-lock.mjs';
import { checkAddedBlocksOnline } from './checks-added-blocks.mjs';
import { checkApplies, checkTakeoverOnline } from './checks-takeover.mjs';
import { checkTokenBreadthOnline, checkTokenEnvironmentsOnline } from './checks-tokens.mjs';

const enc = encodeURIComponent;
/** T94q: the approval environments only the online doctor judges (the offline warnings `T4F_ENVIRONMENTS` stay as they were). */
const MORE_ENVIRONMENTS = Object.freeze([
  Object.freeze({ file: 'deploy-rules.yml', key: 'rulesApprovalEnvironment', labelKey: 'doctor.approvalEnv.rulesDeploy' }),
  Object.freeze({ file: 'deploy-new-fn.yml', key: 'newFnApprovalEnvironment', labelKey: 'doctor.approvalEnv.newFunction' }),
]);
const TAG_PATTERN = /^refs\/tags\/v(\*|\d+(\.\*)?)$/;
const SEMVER_TAG = /^v\d+\.\d+\.\d+$/;
/** T88a (#820): from this release on, teamwain calls itself by the exact release tag, so its pin does not depend on the moving `v<major>` (which stays at 0.3.2). */
const SELF_PINNED_SINCE = 'v0.4.0';

/** Wraps a client so that only GET goes through. */
export function readOnly(gh) {
  const only = (method, path) => { if (method !== 'GET') throw new Error(`doctor is read-only: ${method} ${path} refused`); };
  // `raw` (T24d) = the same GET with the response headers (the scopes / expiry header of a token); a client without `raw` simply has none
  return { call: async (method, path) => { only(method, path); return gh.call('GET', path); }, ...(typeof gh.raw === 'function' ? { raw: async (method, path) => { only(method, path); return gh.raw('GET', path); } } : {}) };
}

/** Result of a GET as `{ data }` or `{ unreadable }` (status text only). */
async function get(gh, path) {
  try { return { data: await gh.call('GET', path) }; } catch (e) { return { unreadable: e?.status ?? String(e?.message ?? e).slice(0, 60), notFound: e?.status === 404 }; }
}
const cannot = (t, id, what, r, extra) => warn(id, t('doctor.online.cannotRead', { what, status: r.unreadable }), extra);

/** Does a tag ruleset protect `refs/tags/v*` (include list) against deletion and rewriting? `rulesets` = detailed rulesets of the repo. */
export function protectsVTags(rulesets) {
  return (rulesets ?? []).some((r) => {
    if (r.target !== 'tag' || r.enforcement !== 'active') return false;
    const includes = r.conditions?.ref_name?.include ?? [];
    const kinds = new Set((r.rules ?? []).map((x) => x.type));
    return includes.some((i) => TAG_PATTERN.test(i)) && kinds.has('deletion') && (kinds.has('update') || kinds.has('non_fast_forward'));
  });
}

async function tagRuleset(gh, facts) {
  const t = trOf(facts);
  const floating = teamwainPins(facts.workflows).filter((p) => /^v\d+$/.test(p.ref));
  const out = [];
  for (const slug of [...new Set(floating.map((p) => p.slug))]) {
    const list = await get(gh, `/repos/${slug}/rulesets`);
    if (list.unreadable) { out.push(cannot(t, 'online-tag-ruleset', t('doctor.online.what.rulesets', { slug }), list)); continue; }
    const detail = [];
    for (const r of (Array.isArray(list.data) ? list.data : []).filter((x) => x.target === 'tag').slice(0, 20)) { const d = await get(gh, `/repos/${slug}/rulesets/${r.id}`); if (d.data) detail.push(d.data); }
    if (!protectsVTags(detail)) out.push(error('online-tag-ruleset', t('doctor.online.tagRuleset', { slug, tags: [...new Set(floating.filter((p) => p.slug === slug).map((p) => p.ref))].join(', ') })));
  }
  return out;
}

/** The environments that gate a real run: `checkApprovalEnvironment` (core/approval/environment.mjs) is the same rule the run itself applies before the approval (T94q, #1008). `keys` = texts by its `code`. */
async function approvalEnvironment(gh, facts, { id, name, label = name, keys }) {
  const t = trOf(facts);
  const { repo, defaultBranch } = facts.config.project;
  const r = await checkApprovalEnvironment(gh, { name, defaultBranch, base: `/repos/${repo}` });
  if (r.ok) return [];
  if (r.code === 'unreadable') return [cannot(t, id, t('doctor.online.what.environment', { name }), { unreadable: r.status })];
  const noWay = keys[r.code] && facts.config.project.private === true ? t('doctor.online.approvalEnvPrivate') : ''; // the plans of GitHub: core/approval/bin/environment-check.mjs
  return [error(id, `${t(keys[r.code] ?? 'doctor.online.approvalEnvBranch', { name, label, branch: defaultBranch })}${noWay}`)];
}

async function rollbackEnvironment(gh, facts) {
  const name = facts.config.workflows?.hostingApprovalEnvironment;
  if (!name || facts.config.adapters?.deploy !== 'firebase') return [];
  return approvalEnvironment(gh, facts, { id: 'online-rollback-environment', name, label: trOf(facts)('doctor.approvalEnv.hostingRollback'), keys: { missing: 'doctor.online.rollbackEnvMissing', noReviewers: 'doctor.online.rollbackEnvNoReviewers' } });
}

/**
 * T4f (#155): the environments that gate the manual gate and a real admin deploy; T94q adds the other two of the `firebase` adapter and the one of `deploy-command`. GitHub creates an environment that a workflow
 * names but that does not exist WITHOUT any reviewers - the job would run at once, so "does not exist" and "no required reviewers" are both errors (an empty / missing environment must never mean "approved").
 * Only the callers that are installed are checked.
 */
async function approvalEnvironments(gh, facts) {
  const t = trOf(facts);
  const { adapters, workflows: w = {}, adapterOptions } = facts.config;
  const wanted = adapters?.deploy === 'firebase' ? [...T4F_ENVIRONMENTS, ...MORE_ENVIRONMENTS].map(({ file, key, labelKey }) => ({ file, name: w[key], labelKey })) : [];
  if (adapters?.deploy === 'command') wanted.push({ file: 'deploy-command.yml', name: adapterOptions?.['deploy-command']?.environment, labelKey: 'doctor.approvalEnv.command' });
  const out = [];
  for (const { file, name, labelKey } of wanted) {
    if (!name || !(deployFile(facts, file) in (facts.workflows ?? {}))) continue;
    out.push(...await approvalEnvironment(gh, facts, { id: 'online-approval-environment', name, label: t(labelKey), keys: { missing: 'doctor.online.approvalEnvMissing', noReviewers: 'doctor.online.approvalEnvNoReviewers' } }));
  }
  return out;
}

async function secretsPlacement(gh, facts) {
  const t = trOf(facts);
  const tn = trainNames(facts.releaseTrain);
  if (!tn.ok) return [];
  const repo = facts.config.project.repo;
  const { environment, secret, hmacSecret } = tn.names;
  const out = [];
  const repoList = await get(gh, `/repos/${repo}/actions/secrets?per_page=100`);
  if (repoList.unreadable) return [cannot(t, 'online-secrets', t('doctor.online.what.repoSecrets'), repoList)];
  const repoNames = new Set((repoList.data?.secrets ?? []).map((s) => s.name));
  for (const n of [secret, hmacSecret]) if (repoNames.has(n)) out.push(error('online-secrets', t('doctor.online.secretInRepo', { name: n, environment })));
  const envList = await get(gh, `/repos/${repo}/environments/${enc(environment)}/secrets?per_page=100`);
  if (envList.unreadable) { out.push(cannot(t, 'online-secrets', t('doctor.online.what.envSecrets', { environment }), envList)); return out; }
  const envNames = new Set((envList.data?.secrets ?? []).map((s) => s.name));
  for (const n of [secret, hmacSecret]) if (!envNames.has(n)) out.push(warn('online-secrets', t('doctor.online.secretNotInEnv', { name: n, environment })));
  return out;
}

/** Moving major tag (`v0`) derived from a full tag (`v0.1.0`). */
export const movingTagOf = (ref) => `v${/^v(\d+)\./.exec(ref)[1]}`;

/** Commit a tag points at: a lightweight tag gives it directly, an annotated one is peeled via its tag object. `undefined` = not determinable. */
async function tagCommit(gh, slug, data) {
  const obj = data?.object;
  if (!obj?.sha) return undefined;
  if (obj.type !== 'tag') return obj.sha;
  const peeled = await get(gh, `/repos/${slug}/git/tags/${enc(obj.sha)}`);
  return peeled.data?.object?.sha;
}

/** T9d: the pinned full tag must exist. A release before SELF_PINNED_SINCE calls `@v<major>` inside, so for such a pin the moving tag must exist too; `v<major>` elsewhere than the full tag = warning. */
async function pinExists(gh, facts) {
  const t = trOf(facts);
  const out = [];
  const pins = teamwainPins(facts.workflows);
  for (const p of [...new Map(pins.filter((x) => SEMVER_TAG.test(x.ref)).map((x) => [`${x.slug}@${x.ref}`, x])).values()]) {
    const full = await get(gh, `/repos/${p.slug}/git/ref/tags/${enc(p.ref)}`);
    if (full.notFound) out.push(error('online-pin', t('doctor.online.pinMissing', { slug: p.slug, ref: p.ref, file: p.file }), { slug: p.slug, ref: p.ref }));
    else if (full.unreadable) out.push(cannot(t, 'online-pin', t('doctor.online.what.tag', { ref: p.ref, slug: p.slug }), full, { slug: p.slug, ref: p.ref }));
    if (compareTags(p.ref, SELF_PINNED_SINCE) !== -1) continue;
    const moving = movingTagOf(p.ref);
    const mv = await get(gh, `/repos/${p.slug}/git/ref/tags/${enc(moving)}`);
    if (mv.notFound) { out.push(error('online-pin', t('doctor.online.pinMovingMissing', { slug: p.slug, ref: moving, full: p.ref, file: p.file }), { slug: p.slug, ref: moving })); continue; }
    if (mv.unreadable) { out.push(cannot(t, 'online-pin', t('doctor.online.what.tagMoving', { ref: moving, slug: p.slug }), mv, { slug: p.slug, ref: moving })); continue; }
    if (!full.data) continue;
    const [a, b] = [await tagCommit(gh, p.slug, full.data), await tagCommit(gh, p.slug, mv.data)];
    if (a && b && a !== b) out.push(warn('online-pin-moving', t('doctor.online.pinMovingElsewhere', { slug: p.slug, moving, full: p.ref, movingSha: b.slice(0, 7), fullSha: a.slice(0, 7) }), { slug: p.slug, ref: moving }));
  }
  return out;
}

async function batchVariable(gh, facts) {
  const t = trOf(facts);
  if (isSelfHosted(facts.config.runners?.gate)) return [];
  const r = await get(gh, `/repos/${facts.config.project.repo}/actions/variables/CAPTAIN_BATCH`);
  if (r.notFound) return [];
  if (r.unreadable) return [cannot(t, 'online-batch', t('doctor.online.what.captainBatch'), r)];
  return r.data?.value === 'true' ? [error('online-batch', t('doctor.online.batchHosted'))] : [];
}

/** T69a2: `project.private` of the config vs. the visibility GitHub reports now (a repository that changed visibility makes the stored value, and so the cost estimate, stale). No key / unreadable = nothing; nothing is written. */
async function visibilityMatches(gh, facts) {
  const stored = facts.config.project?.private;
  if (typeof stored !== 'boolean') return [];
  const r = await get(gh, `/repos/${facts.config.project.repo}`);
  const now = r.data?.private;
  if (typeof now !== 'boolean' || now === stored) return [];
  return [warn('runners-cost-visibility', trOf(facts)('doctor.runnersCost.mismatch', { config: String(stored), github: String(now) }))];
}

/** All online checks over a read-only client. @returns {Promise<Finding[]>} */
export async function onlineChecks(facts, client) {
  const gh = readOnly(client);
  const all = [
    ['online-tag-ruleset', tagRuleset], ['online-deploy', rollbackEnvironment], ['online-deploy', approvalEnvironments], ['online-merge-secrets', secretsPlacement], ['online-pin', pinExists], ['online-batch', batchVariable],
    ['online-visibility', visibilityMatches], ['online-public-repo', checkPublicRepo], ['online-codex', checkCodexAuthOnline], ['online-copilot', checkCopilotEnabled], ['online-dispatch', checkDispatchActionsOnline],
    ['online-setup-secrets', checkSetupSecretsOnline], ['online-team', checkTeamOnline], ['online-secret-protection', checkSecretProtectionOnline], ['online-main-lock', checkMainLockOnline], ['online-undo', checkUndoSettingOnline],
    ['online-deploy', checkAppProfileOnline], ['online-deploy', checkBackendMigrateOnline], ['online-hourly', checkHourlyRoutineOnline], ['online-ai-start', checkAiStartOnline], ['online-inactivity', checkInactivityOnline], ['online-tokens', checkTokenEnvironmentsOnline],
    ['online-tokens', checkTokenBreadthOnline], ['online-takeover', checkTakeoverOnline], ['online-added-blocks', checkAddedBlocksOnline],
  ];
  const parts = all.filter(([id]) => checkApplies(facts.config, id)).map(([, part]) => part); // T94j: a taken-over project is asked only about the parts that are on
  const out = [];
  for (const part of parts) {
    try { out.push(...await part(gh, facts)); } catch (e) { out.push(error('online', trOf(facts)('doctor.online.partFailed', { reason: String(e?.message ?? e).split('\n')[0].slice(0, 160) }))); }
  }
  return out;
}
