// core/doctor/online-gcp.mjs - T4g (#171): the READ-ONLY Google Cloud half of `teamwain doctor --online` (adapter `firebase` only).
// It reads IAM policies and service state with a token the CALLER provides (the variable named by `doctor.gcpTokenEnv`, default GCP_ACCESS_TOKEN; never in the config) and an INJECTED client:
// nothing is written, no cloud CLI is run, no IAM or production changes (the factory has no write path to either). Without a token the checks are reported as "not verified" - never as a pass.
// Checks: (1) the deployer holds what a rollback in the window needs (run.developer + actAs on the runtime accounts), (2) the callers of event / schedule functions hold run.invoker,
// (3) no event / schedule function has a public invoker (allUsers / allAuthenticatedUsers).
import { checkInvokers, invokerContext } from '#adapters/deploy-firebase/lib/invoker-check.mjs';
import { auditPublicInvokers } from '#adapters/deploy-firebase/lib/invoker-public.mjs';
import { checkRollbackIam, policyApi } from '#adapters/deploy-firebase/lib/iam-rollback.mjs';
import { invokerApi } from '#adapters/deploy-firebase/lib/gcp-live.mjs';
import { makeLiveClient } from '#adapters/deploy-firebase/lib/cli-support.mjs';
import { readData } from '#adapters/deploy-firebase/lib/options.mjs';
import { error, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

export const DEFAULT_GCP_TOKEN_ENV = 'GCP_ACCESS_TOKEN';
const cut = (s) => String(s?.message ?? s).split('\n')[0].slice(0, 200);

/** The live client from the environment, or `null` + the reason. `fetchImpl` is injected (tests); the entry point passes the real `fetch`. */
export function gcpClient(facts, { env = {}, fetchImpl } = {}) {
  const tokenEnv = facts.config.doctor?.gcpTokenEnv ?? DEFAULT_GCP_TOKEN_ENV;
  if (!env[tokenEnv]) return { client: null, why: `${tokenEnv} is not set` };
  if (typeof fetchImpl !== 'function') return { client: null, why: 'no HTTP client' };
  try { return { client: makeLiveClient({ ctx: { root: facts.root, config: facts.config }, env, fetchImpl, tokenEnv }) }; } catch (e) { return { client: null, why: cut(e) }; }
}

const rollbackIam = async (facts, live) => {
  const ctx = { root: facts.root, config: facts.config };
  const project = live.project;
  const r = await checkRollbackIam({ project, deployerEmail: facts.config.workflows?.deployerSa, runtimeSa: readData(ctx, 'runtimeSa'), api: policyApi(live.readPost) });
  return r.rows.filter((x) => x.status !== 'ok').map((x) => (x.status === 'MISSING'
    ? error('online-gcp-rollback-iam', `${x.label}: ${x.detail}. For the owner (a human runs it, the factory never does): ${x.fix}`)
    : warn('online-gcp-rollback-iam', `${x.label}: ${x.detail}`)));
};

const invokers = async (facts, live) => {
  const ctx = { root: facts.root, config: facts.config };
  const api = invokerApi({ project: live.project, region: live.region, getJson: live.getJson });
  const { projectWide, frozen } = invokerContext({ runtimeSa: readData(ctx, 'runtimeSa'), registry: readData(ctx, 'functionsRegistry') });
  const res = await checkInvokers({ project: live.project, region: live.region, api, projectWide, frozen });
  const out = res.results.filter((x) => !x.ok).map((x) => error('online-gcp-invoker', `${x.name}: ${x.detail}${x.fix?.length ? `. For the owner: ${x.fix[0]}` : ''}`));
  const pub = await auditPublicInvokers({ api, region: live.region });
  for (const f of pub.findings) out.push(warn('online-gcp-public-invoker', trOf(facts)('doctor.gcp.publicInvoker', { name: f.name, kind: f.kind, service: f.service, members: f.members.join(', ') })));
  for (const u of pub.unreadable.slice(0, 5)) out.push(warn('online-gcp-public-invoker', trOf(facts)('doctor.gcp.iamUnreadable', { name: u.name, reason: u.reason })));
  return out;
};

/** @returns {Promise<Finding[]>} nothing for a project without the `firebase` adapter. */
export async function gcpOnlineChecks(facts, { env, fetchImpl, gcp } = {}) {
  if (facts.config.adapters?.deploy !== 'firebase') return [];
  let live = gcp ?? null;
  if (!live) {
    const made = gcpClient(facts, { env, fetchImpl });
    if (!made.client) return [warn('online-gcp', trOf(facts)('doctor.gcp.notRun', { why: made.why, name: facts.config.doctor?.gcpTokenEnv ?? DEFAULT_GCP_TOKEN_ENV }))];
    live = made.client;
  }
  const out = [];
  for (const [id, part] of [['online-gcp-rollback-iam', rollbackIam], ['online-gcp-invoker', invokers]]) {
    try { out.push(...await part(facts, live)); } catch (e) { out.push(error(id, trOf(facts)('doctor.gcp.partFailed', { reason: cut(e) }))); }
  }
  return out;
}
