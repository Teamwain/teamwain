// Ported from <upstream> scripts/github/ruleset-master.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Generalised: default branch, required checks, tag pattern and names come from the project (teamwain.config.json + files.ruleset), nothing is hardcoded.
//
// Pure functions: ruleset documents, the guard "a required check must run on EVERY PR", comparison with the repo and the plan.
// The default-branch ruleset: PR only (0 approvals - a PR author cannot approve their own), no force-push or deletion, required status checks
// (the gate stamp `brana/check-full` is written by core/gate, never by a workflow) and EMPTY bypass_actors: no exception for anyone.
// The tag ruleset (optional): tags matching `tagPattern` cannot be deleted or rewritten (creating a new one still works).
//
// Required checks are NOT pinned to the GitHub Actions integration: the stamp is also written by the manual path (merge-pr) with a user token,
// so a pinned check would never be satisfied. Cost: anyone with write access can write the status.
// Never required: workflows with a `paths:` / `branches:` / `types:` filter on pull_request - a PR outside the filter would wait forever
// (`requiredChecksProblems` guards this in dry-run and apply).

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GATE_CONTEXT } from '#core/gate/gate-status.mjs';
import { loadProjectConfig, loadProjectFile, projectRoot } from '#core/config/index.mjs';

/** Checks that only the stamp writes (no workflow job of this name exists or has to). */
export const STAMP_ONLY_CONTEXTS = Object.freeze([GATE_CONTEXT]);
export const RULESET_SCOPES = Object.freeze(['branch', 'tags']);
export const RULESET_FILE_VERSION = 1;
const TAG_PATTERN_RE = /^refs\/tags\/[A-Za-z0-9._/*-]+$/;

/** Project ruleset data: `{ schemaVersion: 1, requiredChecks: string[], tagPattern?: 'refs/tags/x/**', names?: { branch?, tags? } }`. Fail closed. */
export function validateRulesetData(d) {
  const bad = [];
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('ruleset file must be an object');
  if (d.schemaVersion !== RULESET_FILE_VERSION) bad.push(`schemaVersion must be ${RULESET_FILE_VERSION}`);
  if (!Array.isArray(d.requiredChecks) || d.requiredChecks.length === 0 || d.requiredChecks.some((c) => typeof c !== 'string' || !c.trim())) bad.push('requiredChecks must be a non-empty list of names');
  else if (new Set(d.requiredChecks).size !== d.requiredChecks.length) bad.push('requiredChecks has duplicates');
  // Review of PR #34: upstream required the gate stamp always (hardcoded). A data file without it would silently drop the gate from the ruleset.
  else if (!d.requiredChecks.includes(GATE_CONTEXT)) bad.push(`requiredChecks must contain the gate stamp "${GATE_CONTEXT}"`);
  if (d.tagPattern !== undefined && (typeof d.tagPattern !== 'string' || !TAG_PATTERN_RE.test(d.tagPattern) || d.tagPattern.includes('..'))) bad.push('tagPattern must look like refs/tags/<prefix>/**');
  for (const k of Object.keys(d.names ?? {})) if (!RULESET_SCOPES.includes(k) || typeof d.names[k] !== 'string' || !d.names[k].trim()) bad.push(`names.${k} is not a valid name`);
  const known = ['schemaVersion', 'requiredChecks', 'tagPattern', 'names'];
  for (const k of Object.keys(d)) if (!known.includes(k)) bad.push(`unknown field "${k}"`);
  if (bad.length) throw new Error(`Invalid ruleset file:\n  ${bad.join('\n  ')}`);
  return d;
}

/** Loads config + ruleset data of the project in one step (the data file path is `files.ruleset`). */
export function loadRulesetSettings(root = projectRoot()) {
  const config = loadProjectConfig(root);
  const data = validateRulesetData(loadProjectFile('ruleset', root));
  return {
    repo: config.project.repo,
    branch: config.project.defaultBranch,
    requiredChecks: [...data.requiredChecks],
    tagPattern: data.tagPattern ?? '',
    names: {
      branch: data.names?.branch ?? `${config.project.defaultBranch} - PR only + gate stamp`,
      tags: data.names?.tags ?? `${data.tagPattern ?? 'tags'} - immutable`,
    },
  };
}

export function branchRuleset(s) {
  return {
    name: s.names.branch,
    target: 'branch',
    enforcement: 'active',
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
    bypass_actors: [],
    rules: [
      { type: 'deletion' },
      { type: 'non_fast_forward' },
      {
        type: 'pull_request',
        parameters: {
          required_approving_review_count: 0,
          dismiss_stale_reviews_on_push: false,
          require_code_owner_review: false,
          require_last_push_approval: false,
          required_review_thread_resolution: false,
        },
      },
      {
        type: 'required_status_checks',
        parameters: {
          // false: the captain updates the branch itself (update-branch) and merges with `sha`; "strict" would only add a round of waiting.
          strict_required_status_checks_policy: false,
          do_not_enforce_on_create: false,
          required_status_checks: s.requiredChecks.map((context) => ({ context })),
        },
      },
    ],
  };
}

export function tagRuleset(s) {
  return {
    name: s.names.tags,
    target: 'tag',
    enforcement: 'active',
    conditions: { ref_name: { include: [s.tagPattern], exclude: [] } },
    bypass_actors: [],
    rules: [
      { type: 'deletion' },
      { type: 'non_fast_forward' },
      { type: 'update', parameters: { update_allows_fetch_and_merge: false } },
    ],
  };
}

/** `only`: '' (all) | 'branch' | 'tags'. Tags are skipped when the project defines no tagPattern. */
export const desiredRulesets = (s, only = '') => [
  ...(only === '' || only === 'branch' ? [branchRuleset(s)] : []),
  ...((only === '' || only === 'tags') && s.tagPattern ? [tagRuleset(s)] : []),
];

// -- Guard: a required check must run on EVERY PR (or be written by the stamp) --------------------------------------------------------

/** The `on:` block of a workflow (text, no YAML parser - same approach as upstream ci-parity). */
function onBlock(text) {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => /^(on|"on"|'on'):/.test(l));
  if (i < 0) return [];
  const out = [lines[i]];
  for (const l of lines.slice(i + 1)) { if (/^\S/.test(l) && !l.startsWith('#')) break; out.push(l); }
  return out;
}

/** How a workflow reacts to pull_request: 'none', 'all' (every PR) or 'filtered' (paths / branches / types ...). */
export function pullRequestTrigger(text) {
  const block = onBlock(text).filter((l) => !/^\s*#/.test(l) && l.trim() !== '');
  if (!block.length) return { trigger: 'none', filters: [] };
  const head = block[0].replace(/\s+#.*$/, '');
  const inline = head.replace(/^["']?on["']?:\s*/, '');
  if (inline) return /\bpull_request\b(?!_)/.test(inline) ? { trigger: 'all', filters: [] } : { trigger: 'none', filters: [] };
  const idx = block.findIndex((l) => /^\s+pull_request:\s*(#.*)?$/.test(l) || /^\s+pull_request:\s*\{\s*\}\s*$/.test(l));
  if (idx < 0) return { trigger: 'none', filters: [] };
  const indent = block[idx].match(/^\s*/)[0].length;
  const filters = [];
  let child = -1;
  for (const l of block.slice(idx + 1)) {
    const ind = l.match(/^\s*/)[0].length;
    if (ind <= indent) break;
    if (child < 0) child = ind;
    const m = /^\s*([\w-]+):/.exec(l);
    if (m && ind === child) filters.push(m[1]);
  }
  return { trigger: filters.length ? 'filtered' : 'all', filters };
}

/** Workflows with a job whose `name:` matches exactly. */
function workflowsWithJob(workflows, context) {
  return workflows.filter(({ text }) => text.split('\n').some((l) => {
    const m = /^\s{4}name:\s*(.+?)\s*$/.exec(l);
    return m && m[1].replace(/^(['"])(.*)\1$/, '$2') === context;
  }));
}

/** Required checks must be stamp-only or jobs of workflows that run on every PR without a filter. @returns {string[]} problems (empty = fine) */
export function requiredChecksProblems(contexts, workflows, stampOnly = STAMP_ONLY_CONTEXTS) {
  const problems = [];
  for (const ctx of contexts) {
    if (stampOnly.includes(ctx)) continue;
    const hits = workflowsWithJob(workflows, ctx);
    if (!hits.length) { problems.push(`"${ctx}": no workflow has a job of this name (and the stamp does not write it) - a PR would wait forever`); continue; }
    for (const { file, text } of hits) {
      const t = pullRequestTrigger(text);
      if (t.trigger === 'none') problems.push(`"${ctx}" (${file}): the workflow does not run on pull_request - a PR would wait forever`);
      else if (t.trigger === 'filtered') problems.push(`"${ctx}" (${file}): pull_request has a filter ${t.filters.join(', ')} - a PR outside the filter would wait forever`);
    }
  }
  return problems;
}

export function readWorkflows(root = projectRoot()) {
  const dir = join(root, '.github', 'workflows');
  let names;
  try { names = readdirSync(dir); } catch { return []; }
  return names.filter((f) => /\.ya?ml$/.test(f)).sort().map((f) => ({ file: f, text: readFileSync(join(dir, f), 'utf8') }));
}

// -- Comparison with the repo ---------------------------------------------------------------------------------------------------------------

/** Only the keys we set (GitHub adds id, source, _links ...; rule parameters get extended too). */
export function normalize(rs, wanted = []) {
  const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj?.[k] !== undefined).map((k) => [k, obj[k]]));
  const want = Object.fromEntries(wanted.flatMap((d) => d.rules).map((r) => [r.type, Object.keys(r.parameters ?? {})]));
  const rules = (rs?.rules ?? []).map((r) => {
    const out = { type: r.type };
    if (r.parameters) {
      const p = pick(r.parameters, want[r.type] ?? Object.keys(r.parameters));
      if (Array.isArray(p.required_status_checks)) p.required_status_checks = p.required_status_checks.map((c) => pick(c, ['context', 'integration_id'])).sort((a, b) => a.context.localeCompare(b.context));
      out.parameters = p;
    }
    return out;
  }).sort((a, b) => a.type.localeCompare(b.type));
  return {
    name: rs?.name, target: rs?.target, enforcement: rs?.enforcement,
    conditions: { ref_name: { include: [...(rs?.conditions?.ref_name?.include ?? [])].sort(), exclude: [...(rs?.conditions?.ref_name?.exclude ?? [])].sort() } },
    bypass_actors: (rs?.bypass_actors ?? []).map((b) => pick(b, ['actor_id', 'actor_type', 'bypass_mode'])),
    rules,
  };
}

/** Plan: [{ name, action: 'create' | 'update' | 'same' | 'delete' | 'absent', id?, changes: string[] }] */
export function planRulesets({ desired, existing, remove = false }) {
  return desired.map((d) => {
    const cur = existing.find((e) => e.name === d.name);
    if (remove) return cur ? { name: d.name, action: 'delete', id: cur.id, changes: [] } : { name: d.name, action: 'absent', changes: [] };
    if (!cur) return { name: d.name, action: 'create', changes: ['new ruleset'] };
    const a = normalize(cur, desired);
    const b = normalize(d, desired);
    const changes = Object.keys(b).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    return { name: d.name, action: changes.length ? 'update' : 'same', id: cur.id, changes };
  });
}

/** Existing rulesets of the repo with detail (the list returns only a summary). `api(method, path, body)`. */
export async function fetchExisting(api, names) {
  const list = (await api('GET', '/rulesets?includes_parents=false&per_page=100')) ?? [];
  const out = [];
  for (const r of list) if (names.includes(r.name)) out.push(await api('GET', `/rulesets/${r.id}`));
  return out;
}

/** Plan actions that change something (they need approval; "nothing to change" does not). */
export const CHANGING_ACTIONS = Object.freeze(['create', 'update', 'delete']);

/**
 * SEC-RULESET-SCHVALENI (#1254): the approval target of `ruleset-apply` = `<owner>/<repo>/<branch|tags|all>/<apply|remove>/<sha8>`, lower case
 * (no colon, slash allowed). sha8 = SHA-256 of the content: for apply `JSON.stringify(desired)`, for remove the sorted list `{ name, id }` of the
 * rulesets to delete. Another repo / scope / action / content = another target = an old approval does not apply.
 */
export function approvalTarget({ repo, only = '', action, desired, plan }) {
  if (action !== 'apply' && action !== 'remove') throw new Error(`unknown action ${action}`);
  const content = action === 'apply'
    ? JSON.stringify(desired)
    : JSON.stringify(plan.filter((p) => p.action === 'delete').map((p) => ({ name: p.name, id: p.id })).sort((a, b) => a.name.localeCompare(b.name) || String(a.id).localeCompare(String(b.id))));
  const sha8 = createHash('sha256').update(content).digest('hex').slice(0, 8);
  return `${repo}/${only || 'all'}/${action}/${sha8}`.toLowerCase();
}
