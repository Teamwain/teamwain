// Ported from <upstream> scripts/github/ruleset-master.mjs (main) @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
//
//   node core/github/bin/ruleset.mjs --dry-run   # default: prints the target JSON and what would change (read only)
//   node core/github/bin/ruleset.mjs --apply     # creates / updates (POST / PUT) - only after requireApproval('ruleset-apply')
//                                                 # approval: run --dry-run first, copy `/schvaluji ruleset-apply ...` from its output (#1254)
//   node core/github/bin/ruleset.mjs --remove    # rollback: deletes the rulesets by name (also approval-gated)
//   node core/github/bin/ruleset.mjs --json      # JSON only, no network, no token
//   options: --only branch|tags, --repo owner/repo (default: config.project.repo)
// Exit codes: 0 ok, 2 usage, 3 a required check would block PRs forever, 4 reading failed, 5 writing failed, else the approval code.
import { loadProjectConfig, projectRoot } from '#core/config/index.mjs';
import { loadAdapters } from '#core/adapters/load.mjs';
import { requireApproval as realRequireApproval } from '#core/approval/require.mjs';
import { ghClient } from './gh.mjs';
import { ghToken } from './token.mjs';
import { CHANGING_ACTIONS, RULESET_SCOPES, approvalTarget, desiredRulesets, fetchExisting, loadRulesetSettings, planRulesets, readWorkflows, requiredChecksProblems } from './ruleset.mjs';

const MODES = ['--dry-run', '--apply', '--remove', '--json'];
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;

/**
 * @param opts.api            (method, path, body) => data - injected in tests, so nothing touches GitHub
 * @param opts.adapters       {approve} - loaded from config.adapters when missing
 * @param opts.requireApproval injected in tests
 */
export async function main(argv = process.argv.slice(2), { root = projectRoot(), log = console.log, err = console.error, api: injectedApi = null, adapters = null, requireApproval = realRequireApproval, workflows = null } = {}) {
  const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] ?? '' : null; };
  const modes = MODES.filter((m) => argv.includes(m));
  if (modes.length > 1) { err(`Only one of ${MODES.join(' | ')}`); return 2; }
  const mode = modes[0] ?? '--dry-run';
  const only = opt('--only') ?? '';
  if (only !== '' && !RULESET_SCOPES.includes(only)) { err(`--only must be ${RULESET_SCOPES.join(' or ')}`); return 2; }
  let settings;
  try { settings = loadRulesetSettings(root); } catch (e) { err(`Cannot load project ruleset settings: ${e.message}`); return 2; }
  const repo = opt('--repo') || settings.repo;
  if (!REPO_RE.test(repo)) { err('--repo must look like owner/repo'); return 2; }
  const desired = desiredRulesets(settings, only);
  if (!desired.length) { err('Nothing to do: the project defines no tagPattern'); return 2; }

  if (mode !== '--remove') {
    const problems = requiredChecksProblems(settings.requiredChecks, workflows ?? readWorkflows(root));
    if (problems.length) { err(`Required checks would block PRs forever:\n${problems.map((p) => `   - ${p}`).join('\n')}`); return 3; }
  }
  if (mode === '--json') { log(JSON.stringify(desired, null, 2)); return 0; }

  // Before the approval only reading (GET): the owner has to see the plan and the target before the approval is spent (#1254).
  let api = injectedApi;
  if (!api) {
    try { const gh = ghClient({ token: ghToken(), repo }); api = (m, p, b) => gh.call(m, p, b); } catch (e) { err(e.message); return 4; }
  }
  let existing;
  try { existing = await fetchExisting(api, desired.map((d) => d.name)); } catch (e) { err(`Reading rulesets failed: ${e.message}`); return 4; }
  const remove = mode === '--remove';
  const plan = planRulesets({ desired, existing, remove });
  const label = { create: 'CREATE', update: 'CHANGE', same: 'no change', delete: 'DELETE', absent: 'absent (nothing)' };
  log(`Repo ${repo} - ${mode.slice(2)}`);
  for (const p of plan) log(`  - ${p.name}: ${label[p.action]}${p.changes.length && p.action !== 'create' ? ` (${p.changes.join(', ')})` : ''}`);
  const changing = plan.some((p) => CHANGING_ACTIONS.includes(p.action));
  const target = approvalTarget({ repo, only, action: remove ? 'remove' : 'apply', desired, plan });
  log(changing ? `Approval: /schvaluji ruleset-apply ${target}` : 'Nothing to change - no approval needed.');
  if (mode === '--dry-run') {
    const rollback = planRulesets({ desired, existing, remove: true });
    if (rollback.some((p) => p.action === 'delete')) log(`Rollback (--remove): /schvaluji ruleset-apply ${approvalTarget({ repo, only, action: 'remove', desired, plan: rollback })}`);
    log('\nTarget state (JSON):');
    log(JSON.stringify(desired, null, 2));
    log('\nNothing changed (dry-run). Enable: --apply - rollback: --remove');
    return 0;
  }
  if (!changing) return 0;
  // --apply and --remove change rulesets = approval level B; the target binds repo, scope, action and content (approvalTarget).
  let ad = adapters;
  try { ad ??= await loadAdapters(loadProjectConfig(root)); } catch (e) { err(`Cannot load adapters: ${e.message}`); return 1; }
  const gate = await requireApproval('ruleset-apply', target, { adapters: ad, root, usedBy: 'ruleset' });
  if (!gate.ok) { err(gate.message); return gate.code || 1; }
  for (const p of plan) {
    const d = desired.find((x) => x.name === p.name);
    try {
      if (p.action === 'create') { const r = await api('POST', '/rulesets', d); log(`  created ${p.name} (id ${r?.id})`); }
      else if (p.action === 'update') { await api('PUT', `/rulesets/${p.id}`, d); log(`  updated ${p.name} (id ${p.id})`); }
      else if (p.action === 'delete') { await api('DELETE', `/rulesets/${p.id}`); log(`  deleted ${p.name} (id ${p.id})`); }
    } catch (e) {
      err(`  ${p.name}: ${e.message}`);
      return 5;
    }
  }
  return 0;
}
