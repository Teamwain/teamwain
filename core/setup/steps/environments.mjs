// core/setup/steps/environments.mjs — step "environments": GitHub environments with required reviewers (T6b, issue #182).
// Names come from the project config: the deploy approval environments (`workflows.*ApprovalEnvironment`, `deploy-command` `environment`) get REVIEWERS (owner + the other approvers);
// the Dispatcher environment (`dispatch.actions.environment`, only for `run: actions`) is created WITHOUT reviewers: the tick runs every few minutes and a reviewer gate would hold each run.
// An existing environment is only ADDED to (reviewers are merged, wait timer / self-review / branch policy are carried over unchanged); nothing is removed or replaced.
import { actionsValues, isActionsMode } from '#core/dispatch/actions-config.mjs';
import { approverList } from '../answers.mjs';
import { ghApi, isForbidden, stepT, stepUrl } from './exec.mjs';

const PLACEHOLDER = /^SET[-_]/;
const enc = encodeURIComponent;

/** @returns {{ name: string, reviewers: boolean }[]} environments the config asks for (placeholders `SET-*` are left out: the person has not chosen yet) */
export function wantedEnvironments(config) {
  const out = new Map();
  const add = (name, reviewers) => { if (typeof name === 'string' && name.trim() && !PLACEHOLDER.test(name)) out.set(name, { name, reviewers: reviewers || out.get(name)?.reviewers === true }); };
  for (const [k, v] of Object.entries(config.workflows ?? {})) if (/ApprovalEnvironment$/.test(k)) add(v, true);
  add(config.adapterOptions?.['deploy-command']?.environment, true);
  if (isActionsMode(config)) add(actionsValues(config).environment, false);
  return [...out.values()];
}

/** The reviewer ids of an existing environment (required_reviewers rule) and the settings that must survive a PUT. */
function existingOf(env) {
  const rules = env.protection_rules ?? [];
  const rr = rules.find((r) => r.type === 'required_reviewers');
  return {
    reviewers: (rr?.reviewers ?? []).map((x) => ({ type: x.type, id: x.reviewer?.id })).filter((x) => x.id),
    waitTimer: rules.find((r) => r.type === 'wait_timer')?.wait_timer ?? 0,
    preventSelf: rr?.prevent_self_review ?? false,
    branchPolicy: env.deployment_branch_policy ?? null,
  };
}

/** T8d: reviewer teams `org/slug` -> `{ type: 'Team', id }` (looked up in the organization). A missing team is an error, never silently dropped. */
function teamIds(ctx, teams) {
  return teams.map((full) => {
    const [org, slug] = full.split('/');
    let t = null;
    try { t = ghApi(ctx.exec, 'GET', `/orgs/${enc(org)}/teams/${enc(slug)}`); } catch (e) { if (e.status !== 404) throw e; }
    if (!t?.id) throw new Error(`team ${full} does not exist or is not visible (an environment reviewer team must exist in the organization ${org} and have access to the repository)`);
    return { type: 'Team', id: t.id };
  });
}

function userIds(ctx, logins) {
  return logins.map((login) => {
    const u = ghApi(ctx.exec, 'GET', `/users/${enc(login)}`);
    if (u?.type !== 'User' || !u.id) throw new Error(`${login} is not a GitHub user account (an environment reviewer must be a user)`);
    return { type: 'User', id: u.id };
  });
}

/** Branches that may use the environment, or null when GitHub does not say it. */
function branchesOf(ctx, name) {
  try { const got = ghApi(ctx.exec, 'GET', `/repos/${ctx.repo}/environments/${enc(name)}/deployment-branch-policies`)?.branch_policies; return Array.isArray(got) ? got : null; } catch { return null; }
}

export const environmentsStep = {
  id: 'environments',
  // approverList: the plan gets the raw answer (a string) from `--plan`, the apply the list; both must show the entries (logins and teams), not letters.
  plan: (ctx) => [stepT(ctx)('setup.environments.plan') + (approverList(ctx?.answers?.approvers).length ? stepT(ctx)('setup.environments.planApprovers', { names: [ctx.answers.owner, ...approverList(ctx.answers.approvers)].join(', ') }) : '')],
  async apply(ctx) {
    const tr = stepT(ctx);
    const wanted = wantedEnvironments(ctx.config);
    if (!wanted.length) return { status: 'nochange', lines: ['environments: the config names none (nothing to create)'] };
    const entries = [ctx.answers.owner, ...(ctx.answers.approvers ?? [])].filter(Boolean);
    const logins = [...new Set(entries.filter((x) => !x.includes('/')))];
    const teams = [...new Set(entries.filter((x) => x.includes('/')))]; // T8d
    const names = [...logins, ...teams];
    const lines = [];
    const manual = [];
    let changed = false;
    let refused = false;
    for (const w of wanted) {
      try {
        let cur = null;
        try { cur = ghApi(ctx.exec, 'GET', `/repos/${ctx.repo}/environments/${enc(w.name)}`); } catch (e) { if (e.status !== 404) throw e; }
        const old = cur ? existingOf(cur) : { reviewers: [], waitTimer: 0, preventSelf: false, branchPolicy: null };
        const add = w.reviewers ? [...userIds(ctx, logins), ...teamIds(ctx, teams)].filter((u) => !old.reviewers.some((r) => r.id === u.id && r.type === u.type)) : [];
        if (cur && !w.reviewers && old.branchPolicy?.custom_branch_policies !== true) { manual.push(tr(old.branchPolicy ? 'setup.environments.manualBranchProtected' : 'setup.environments.manualBranch', { name: w.name, branch: ctx.config.project.defaultBranch })); }
        if (cur && w.reviewers && old.branchPolicy?.custom_branch_policies !== true) manual.push(tr('setup.environments.manualBranchReviewed', { name: w.name, branch: ctx.config.project.defaultBranch }));
        const isClosed = Boolean(cur) && old.branchPolicy?.custom_branch_policies === true && branchesOf(ctx, w.name)?.length === 0;
        if (isClosed) manual.push(tr('setup.environments.manualNoBranch', { name: w.name, branch: ctx.config.project.defaultBranch })); // an earlier run stopped between its two calls, or somebody closed it on purpose: said, never opened
        if (cur && !add.length) { lines.push(`environments: ${w.name} ${isClosed ? 'exists, but no branch may use it' : 'already complete'}`); continue; }
        const ask = cur ? tr('setup.environments.confirmUpdate', { name: w.name, logins: names.join(', '), repo: ctx.repo }) : tr(w.reviewers ? 'setup.environments.confirmCreate' : 'setup.environments.confirmCreatePlain', { name: w.name, logins: names.join(', '), repo: ctx.repo });
        if (!(await ctx.confirm(ask))) { lines.push(`environments: ${w.name} declined`); continue; }
        const body = { ...(w.reviewers ? { reviewers: [...old.reviewers, ...add] } : {}), ...(cur ? { wait_timer: old.waitTimer, prevent_self_review: old.preventSelf, deployment_branch_policy: old.branchPolicy } : {}) };
        // A NEW environment is limited to the default branch: without reviewers it holds a write token that a workflow pushed on another branch could read; with reviewers it is the approval of a real deploy,
        // which refuses an environment that other branches may use (T94q #1008, core/approval/environment.mjs).
        const lockBranch = !cur;
        if (lockBranch) body.deployment_branch_policy = { protected_branches: false, custom_branch_policies: true };
        ghApi(ctx.exec, 'PUT', `/repos/${ctx.repo}/environments/${enc(w.name)}`, body);
        if (lockBranch) ghApi(ctx.exec, 'POST', `/repos/${ctx.repo}/environments/${enc(w.name)}/deployment-branch-policies`, { name: ctx.config.project.defaultBranch, type: 'branch' });
        lines.push(`environments: ${cur ? 'updated' : 'created'} ${w.name}${lockBranch ? ` (only branch ${ctx.config.project.defaultBranch})` : ''}`);
        changed = true;
      } catch (e) {
        if (isForbidden(e)) { // T9c: a limit of the session / proxy, not a failure: this environment is a manual step, the others go on
          refused = true;
          lines.push(`environments: ${w.name}: refused by GitHub (${e.message}) — by hand`);
          manual.push(tr(w.reviewers ? 'setup.environments.manualForbidden' : 'setup.environments.manualForbiddenPlain', { name: w.name, url: stepUrl(ctx.repo, 'environments'), logins: names.join(', '), branch: ctx.config.project.defaultBranch }));
          continue;
        }
        return { status: 'failed', lines: [...lines, `environments: ${w.name}: ${e.message}`], manual: [...manual, tr('setup.environments.manualFailed', { name: w.name })] };
      }
    }
    return { status: refused ? 'manual' : changed ? 'done' : 'nochange', lines, manual };
  },
};
