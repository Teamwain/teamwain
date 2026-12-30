// core/setup/checklist-proof.mjs - #78 / #91 of the outside check (29. 12. 2026): an item about a protection is done only when the protection really holds, not when something of the right name is there.
// Every function gets `api(method, path, body)` and answers 'done' | 'todo' | 'unknown'; an answer GitHub does not give is 'unknown', never 'done'. A throw is made 'unknown' by the caller.
import { desiredRulesets, fetchExisting, needsCaptain, withoutGateStamp } from '#core/github/ruleset.mjs';
import { captainOn } from '#core/github/main-lock.mjs';

const enc = encodeURIComponent;
const all = (states) => (states.includes('todo') ? 'todo' : states.includes('unknown') ? 'unknown' : 'done');

const PATTERN = /[*?[\]\\]/;
/** Does the condition of a rule reach the ref we protect? A pattern we cannot read for sure is 'unknown'. */
function covers({ include = [], exclude = [] } = {}, own, all) {
  if (exclude.some((x) => own.includes(x) || x === '~ALL')) return 'todo';
  if (!include.some((x) => own.includes(x) || x === all)) return include.some((x) => PATTERN.test(x)) ? 'unknown' : 'todo';
  const isWide = own.some((x) => PATTERN.test(x)); // we protect many refs (tags): every exception may be one of them
  return exclude.some((x) => isWide || PATTERN.test(x) || x.startsWith('~')) ? 'unknown' : 'done';
}

/** Does a rule of GitHub ask for at least what ours asks for? More is fine: whoever made it stricter is not told to make it weaker. */
function ruleHolds(rule, want) {
  const got = rule.parameters ?? {}, ask = want.parameters ?? {};
  if (want.type === 'pull_request') return (got.required_approving_review_count ?? 0) >= ask.required_approving_review_count;
  if (want.type === 'required_status_checks') return got.do_not_enforce_on_create !== true && ask.required_status_checks.every((c) => (got.required_status_checks ?? []).some((x) => x.context === c.context && (c.integration_id === undefined || x.integration_id === c.integration_id)));
  if (want.type === 'update') return got.update_allows_fetch_and_merge !== true;
  return true;
}

/** PURE: does the ruleset `there` protect at least as much as `want`? `branch` = the default branch. */
export function atLeast(there, want, branch) {
  if ((there.target ?? 'branch') !== want.target || there.enforcement !== 'active' || there.bypass_actors?.length) return 'todo';
  if (!want.rules.every((w) => (there.rules ?? []).some((r) => r.type === w.type && ruleHolds(r, w)))) return 'todo';
  const reach = covers(there.conditions?.ref_name, want.target === 'branch' ? ['~DEFAULT_BRANCH', `refs/heads/${branch}`] : want.conditions.ref_name.include, '~ALL');
  return reach === 'done' && !Array.isArray(there.bypass_actors) ? 'unknown' : reach; // GitHub shows the exceptions only to whoever may change the rule
}

/** The rules as the setup makes them (the same way as the step), or stricter ones: a rule somebody made weaker, opened to somebody or switched off is not done. */
export async function rulesetProof({ api, repo, settings }) {
  let want = settings;
  if (needsCaptain(settings)) {
    const captain = await captainOn(api, repo);
    if (captain === null) return 'unknown';
    if (!captain) want = withoutGateStamp(settings);
  }
  const desired = desiredRulesets(want), existing = await fetchExisting((m, p, b) => api(m, `/repos/${repo}${p}`, b), desired.map((d) => d.name));
  return all(desired.map((d) => { const states = existing.filter((e) => e.name === d.name).map((e) => atLeast(e, d, want.branch)); return ['done', 'unknown'].find((x) => states.includes(x)) ?? 'todo'; }));
}

/** Each environment is there and only the default branch may use it, or a pull request could reach its secrets and its approval. */
export async function environmentsProof({ api, repo, wanted, branch }) {
  const states = [];
  for (const { name } of wanted) {
    const at = `/repos/${repo}/environments/${enc(name)}`;
    let env;
    try { env = await api('GET', at); } catch (e) { if (e?.status !== 404) throw e; states.push('todo'); continue; }
    if (env?.deployment_branch_policy?.custom_branch_policies !== true) { states.push('todo'); continue; }
    let got = null;
    try { got = (await api('GET', `${at}/deployment-branch-policies`))?.branch_policies; } catch { /* GitHub does not say it */ }
    states.push(!Array.isArray(got) ? 'unknown' : got.length === 1 && (got[0].type ?? 'branch') === 'branch' && got[0].name === branch ? 'done' : 'todo');
  }
  return all(states);
}

/** Everybody who may approve is somebody the project trusts: GitHub is content with any one of them. The people of a team are not looked up, so a team = it cannot be told, and so do unknown `actors`. */
export async function approversProof({ api, repo, wanted, actors }) {
  const trusted = new Set((actors ?? []).map((a) => String(a).toLowerCase())), states = [];
  for (const { name } of wanted.filter((x) => x.reviewers)) {
    const env = await api('GET', `/repos/${repo}/environments/${enc(name)}`), who = (env.protection_rules ?? []).find((r) => r.type === 'required_reviewers')?.reviewers ?? [];
    if (!who.length) states.push('todo');
    else if (!trusted.size || who.some((r) => r.type !== 'Team' && !r.reviewer?.login)) states.push('unknown');
    else if (who.some((r) => r.type !== 'Team' && !trusted.has(r.reviewer.login.toLowerCase()))) states.push('todo');
    else states.push(who.some((r) => r.type === 'Team') ? 'unknown' : 'done');
  }
  return all(states);
}
