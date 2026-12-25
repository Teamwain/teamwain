// Ported from <upstream> deploy/server/rollback/iam-pm-{deployer}.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the CHECKING half only (RELEASE-ROLLBACK-1 upstream).
// T4g (#171, decision of the owner 10 Dec): the factory NEVER writes IAM. Upstream's `--apply` (add-iam-policy-binding) is NOT ported; the writing half is replaced by the documented
// commands in docs/adaptery.md (placeholders, a human runs them). What stays: "check what the rollback needs, report what is missing, with a way out".
//
// What the deployer account needs for a rollback in the deploy window (rollback-run):
//   - roles/run.developer on the project        (run.services.get / update, run.revisions.list, run.operations.get)
//   - roles/iam.serviceAccountUser (actAs) on EVERY runtime account of the services the server deploys (changing the traffic of a service = actAs on its account)
// The list of accounts comes from `files.runtimeSa`: status "exists" + deployerActAs true. An account with deployerActAs false (wide rights) is left out ON PURPOSE:
// functions with wide rights are deployed by a human only, the server neither deploys nor rolls them back.
//
// PURE functions + an injected `api` ({ getProjectPolicy(project), getServiceAccountPolicy(email) }) - tests need no network. The real api (bin/iam-rollback-check.mjs) READS only
// (`:getIamPolicy` through lib/gcp-read-post.mjs). Fail closed: a policy that cannot be read is an error, never "ok".
export const PROJECT_ROLE = 'roles/run.developer';
export const SA_ROLE = 'roles/iam.serviceAccountUser';

/** Runtime accounts of the map split into targets (actAs needed) and accounts left out on purpose (with the reason). @returns `{ targets: [{ id, email }], skipped: [{ id, reason }] }` */
export function plannedAccounts(runtimeSa) {
  const targets = [];
  const skipped = [];
  for (const [id, a] of Object.entries(runtimeSa?.accounts ?? {})) {
    if (a.deployerActAs !== true) skipped.push({ id, reason: 'deployerActAs: false - the server does not deploy these functions (wide rights) and a rollback does not return them; on purpose' });
    else if (a.status !== 'exists') skipped.push({ id, reason: `status "${a.status}" - the account does not exist yet` });
    else targets.push({ id, email: a.email });
  }
  return { targets, skipped };
}

/** All required bindings: the project role + actAs on every target account. */
export function plannedBindings({ project, targets }) {
  return [
    { label: `project ${project}`, scope: 'project', role: PROJECT_ROLE },
    ...targets.map((t) => ({ label: t.id, scope: t.email, role: SA_ROLE })),
  ];
}

/** The deployer holds `role` in `policy` as an UNCONDITIONAL binding (a conditional binding does not count: it may not apply to a rollback). */
export function hasBinding(policy, role, deployerEmail) {
  const member = `serviceAccount:${deployerEmail}`;
  return (policy?.bindings ?? []).some((b) => b.role === role && !b.condition && (b.members ?? []).includes(member));
}

/**
 * The command a HUMAN runs to add the missing binding. It is printed in a message only - nothing in this repository runs it.
 * `gcloud` is the owner's tool in a cloud shell; the placeholders are filled from the project's own config.
 */
export function fixCommand({ project, scope, role, deployerEmail }) {
  const member = `--member=serviceAccount:${deployerEmail}`;
  return scope === 'project'
    ? `gcloud projects add-iam-policy-binding ${project} ${member} --role=${role} --condition=None`
    : `gcloud iam service-accounts add-iam-policy-binding ${scope} --project=${project} ${member} --role=${role}`;
}

/**
 * Check every required binding by READING the policies. A project policy is read once, a service-account policy once per account.
 * @param deployerEmail e-mail of the deployer account (`workflows.deployerSa`)
 * @returns `{ ok, rows: [{ label, role, status: 'ok' | 'MISSING' | 'ERROR', detail?, fix? }], skipped }`
 */
export async function checkRollbackIam({ project, deployerEmail, runtimeSa, api }) {
  if (!runtimeSa) return { ok: false, rows: [{ label: 'files.runtimeSa', role: '-', status: 'ERROR', detail: 'the runtime-account map is not configured - the accounts are unknown (fail closed)' }], skipped: [] };
  if (!deployerEmail) return { ok: false, rows: [{ label: 'workflows.deployerSa', role: '-', status: 'ERROR', detail: 'the deployer account is not configured (fail closed)' }], skipped: [] };
  const { targets, skipped } = plannedAccounts(runtimeSa);
  const rows = [];
  for (const b of plannedBindings({ project, targets })) {
    try {
      const policy = b.scope === 'project' ? await api.getProjectPolicy(project) : await api.getServiceAccountPolicy(b.scope);
      if (hasBinding(policy, b.role, deployerEmail)) rows.push({ label: b.label, role: b.role, status: 'ok' });
      else rows.push({ label: b.label, role: b.role, status: 'MISSING', detail: `${deployerEmail} does not hold ${b.role} (unconditionally) - a rollback in the window would fail`, fix: fixCommand({ project, scope: b.scope, role: b.role, deployerEmail }) });
    } catch (e) {
      rows.push({ label: b.label, role: b.role, status: 'ERROR', detail: `the policy could not be read: ${String(e?.message ?? e).split('\n')[0].slice(0, 200)} - not verified (fail closed)` });
    }
  }
  return { ok: rows.every((r) => r.status === 'ok'), rows, skipped };
}

/** The real reader over an injected `readPost(url, body)` (lib/gcp-read-post.mjs: only the allowlisted read endpoints pass). */
export function policyApi(readPost) {
  return {
    getProjectPolicy: (project) => readPost(`https://cloudresourcemanager.googleapis.com/v1/projects/${project}:getIamPolicy`, {}),
    getServiceAccountPolicy: (email) => readPost(`https://iam.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(email)}:getIamPolicy`, {}),
  };
}

/** Result table (text). */
export function resultTable(rows) {
  return ['| account / scope | role | state |', '|---|---|---|', ...rows.map((r) => `| ${r.label} | ${r.role} | ${r.status}${r.detail ? ` - ${r.detail}` : ''} |`)].join('\n');
}
