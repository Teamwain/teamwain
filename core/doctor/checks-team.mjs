// core/doctor/checks-team.mjs — `teamwain doctor --online`: notes for a TEAM (T8c, issue #219; docs/rozhodnuti/T8-tym.md). READ-ONLY (GET); only warnings, no logic of approval.
// Runs only for a team (>= 2 actors in trust.actors). (a) an organization repo whose `nightShift.authorAssociations` is only OWNER: the issues of colleagues (MEMBER) would be refused;
// (b) >= 2 actors but a deploy approval environment with a single user as reviewer: risk B in a team is approved by a DIFFERENT person than the author (that rule is approval logic = PM, here a note);
// (c) a ruleset that requires human approvals / code owner review: the factory gate and the reviewer are the check, so this blocks the flow (team decision, 11. 12. 2026, point 4).
import { loadProjectFile } from '#core/config/index.mjs';
import { wantedEnvironments } from '#core/setup/steps/environments.mjs';
import { warn } from './finding.mjs';
import { trOf } from './msg.mjs';

const enc = encodeURIComponent;
async function get(gh, path) { try { return { data: await gh.call('GET', path) }; } catch (e) { return { unreadable: e?.status ?? String(e?.message ?? e).slice(0, 60) }; } }

/** The associations of the work queue, or null when it cannot be read (the check is then silent: another check reports an unreadable file). */
function associationsOf(facts) {
  try { const a = loadProjectFile('workQueue', facts.root)?.nightShift?.authorAssociations; return Array.isArray(a) ? a : null; } catch { return null; }
}

/** Reviewers of an environment: `{ users, teams }` counts from the `required_reviewers` rule. */
export const reviewerCounts = (env) => {
  const list = (env?.protection_rules ?? []).find((r) => r.type === 'required_reviewers')?.reviewers ?? [];
  return { users: list.filter((x) => x.type === 'User').length, teams: list.filter((x) => x.type === 'Team').length };
};

/** Does a detailed ruleset of the branch require human review? (`pull_request` rule with approvals >= 1 or code owner review) */
export const requiresHumanReview = (ruleset) => ruleset?.target === 'branch' && ruleset?.enforcement === 'active'
  && (ruleset.rules ?? []).some((r) => r.type === 'pull_request' && (Number(r.parameters?.required_approving_review_count) >= 1 || r.parameters?.require_code_owner_review === true));

export async function checkTeamOnline(gh, facts) {
  const t = trOf(facts);
  const repo = facts.config.project.repo;
  const actors = facts.config.trust?.actors ?? [];
  const out = [];
  if (actors.length < 2) return out; // a team = at least two trusted actors; a single person gets no extra request (and no note)
  const info = await get(gh, `/repos/${repo}`);
  if (info.data?.owner?.type === 'Organization') {
    const have = associationsOf(facts);
    if (have && have.length > 0 && have.every((x) => x === 'OWNER')) out.push(warn('team-author-associations', t('doctor.team.associations', { repo })));
  }
  for (const { name } of wantedEnvironments(facts.config).filter((w) => w.reviewers)) {
    const env = await get(gh, `/repos/${repo}/environments/${enc(name)}`);
    if (!env.data) continue; // missing / unreadable environments are reported by the approval-environment checks
    const c = reviewerCounts(env.data);
    if (c.teams === 0 && c.users === 1) out.push(warn('team-second-approver', t('doctor.team.secondApprover', { name, count: actors.length })));
  }
  const list = await get(gh, `/repos/${repo}/rulesets`);
  if (Array.isArray(list.data)) {
    for (const r of list.data.slice(0, 20)) {
      const d = await get(gh, `/repos/${repo}/rulesets/${r.id}`);
      if (requiresHumanReview(d.data)) out.push(warn('team-ruleset-review', t('doctor.team.rulesetReview', { name: d.data.name ?? r.id })));
    }
  }
  return out;
}
