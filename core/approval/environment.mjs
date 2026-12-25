// core/approval/environment.mjs — T94q (#1008): may the GitHub environment that gates a REAL deploy be trusted as an approval?
// GitHub creates an environment that a workflow names but that does not exist WITHOUT any protection: the job would run at once and nobody would approve anything. An environment
// without reviewers does the same. So it must be read BEFORE the job that uses it, and everything that is not certain (404, no right, a broken answer) is a refusal (fail closed).
// One rule for the run (core/approval/bin/environment-check.mjs) and for `teamwain doctor --online`. The environment of the workflow approval path (core/train/workflows-path.mjs)
// has the OPPOSITE rule for reviewers (a tap approves there) and is not judged here. Reads only (GET, `actions: read`).

const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^(?!-)(?!.*\.\.)[A-Za-z0-9_./-]{1,200}$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * PURE: the answer of `GET /environments/<name>` and its list of branch rules → `{ ok, code, adminsBypass, selfApproval }`.
 * `code`: '' | 'unreadable' (not an answer about this environment) | 'noReviewers' | 'branch' (other branches than the default one may use it, or it cannot be told).
 * `selfApproval`: the person who started the run (`actor`) may also approve it - a reviewer team counts, its members are not read.
 */
export function judgeEnvironment(env, policies, { name, defaultBranch, actor = '' }) {
  // GitHub compares the names of environments without regard to case
  if (!isObject(env) || String(env.name).toLowerCase() !== String(name).toLowerCase()) return { ok: false, code: 'unreadable', adminsBypass: false, selfApproval: false };
  const adminsBypass = env.can_admins_bypass === true;
  const rules = Array.isArray(env.protection_rules) ? env.protection_rules : [];
  const rule = rules.find((r) => r?.type === 'required_reviewers' && Array.isArray(r.reviewers) && r.reviewers.length > 0);
  if (!rule) return { ok: false, code: 'noReviewers', adminsBypass, selfApproval: false };
  const same = (login) => !actor || String(login).toLowerCase() === String(actor).toLowerCase();
  const selfApproval = rule.prevent_self_review !== true && rule.reviewers.some((r) => r?.type !== 'User' || same(r.reviewer?.login));
  // "Protected branches only" is not enough: which branches are protected is another setting, any of them could ask for this approval.
  const onlyDefault = env.deployment_branch_policy?.custom_branch_policies === true && Array.isArray(policies) && policies.length === 1
    && (policies[0]?.type ?? 'branch') === 'branch' && policies[0]?.name === defaultBranch;
  return { ok: onlyDefault, code: onlyDefault ? '' : 'branch', adminsBypass, selfApproval };
}

/**
 * Reads the environment and judges it. `call(method, path)` = a GitHub client that throws an error with `status`; `base` = '' (the repository of the client) or `/repos/<owner>/<repo>`.
 * @returns {Promise<{ ok: boolean, code: string, status?: number|string, adminsBypass: boolean, selfApproval: boolean }>} never throws; `missing` = HTTP 404, `unreadable` = anything else that is not an answer
 */
export async function checkApprovalEnvironment(gh, { name, defaultBranch, actor = '', base = '' }) {
  const no = (code, status) => ({ ok: false, code, status, adminsBypass: false, selfApproval: false });
  if (typeof name !== 'string' || !NAME_RE.test(name) || typeof defaultBranch !== 'string' || !BRANCH_RE.test(defaultBranch)) return no('unreadable', 'invalid name');
  const path = `${base}/environments/${encodeURIComponent(name)}`;
  const statusOf = (e) => e?.status ?? String(e?.message ?? e).split('\n')[0].slice(0, 60);
  let env;
  try { env = await gh.call('GET', path); } catch (e) { return no(e?.status === 404 ? 'missing' : 'unreadable', statusOf(e)); }
  let policies = [];
  if (env?.deployment_branch_policy?.custom_branch_policies === true) {
    try { policies = (await gh.call('GET', `${path}/deployment-branch-policies?per_page=100`))?.branch_policies; } catch (e) { return no('unreadable', statusOf(e)); }
  }
  const r = judgeEnvironment(env, policies, { name, defaultBranch, actor });
  return r.code === 'unreadable' ? { ...r, status: 'unexpected answer' } : r;
}
