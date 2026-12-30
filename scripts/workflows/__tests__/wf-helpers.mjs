// Text-based helpers for workflow YAML tests (no YAML parser dependency, like the upstream workflow tests).
import { strict as assert } from 'node:assert';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PROFILE_WORKFLOWS } from '#core/init/workflows.mjs';
import { unpinText } from '../../release/pin.mjs';

export const REPO = join(import.meta.dirname, '..', '..', '..');
// T9b (#236): there is no copy of the upstream repo in this repo. The parity tests against the upstream workflows run only when TEAMWAIN_UPSTREAM_DIR points to a
// read-only clone of the upstream (`npm run parity:tests -- --upstream-dir <clone>`, docs/dorovnani.md); in plain `npm test` they are skipped and the rest runs.
export const UPSTREAM_DIR = process.env.TEAMWAIN_UPSTREAM_DIR ? resolve(process.env.TEAMWAIN_UPSTREAM_DIR) : null;
export const UPSTREAM_WF = join(UPSTREAM_DIR ?? join(REPO, '.upstream-not-set'), '.github', 'workflows');
export const HAS_UPSTREAM = existsSync(UPSTREAM_WF);
export const SKIP_NO_UPSTREAM = HAS_UPSTREAM ? false : 'parity with the upstream: needs a clone of the upstream repo (TEAMWAIN_UPSTREAM_DIR, npm run parity:tests)';
/** `read` of an upstream file; '' without a clone (the tests that use it are skipped by SKIP_NO_UPSTREAM). */
export const readUp = (p) => (HAS_UPSTREAM ? readFileSync(p, 'utf8') : '');
export const upFind = (re, not) => (HAS_UPSTREAM ? readdirSync(UPSTREAM_WF).find((f) => re.test(f) && !(not && not.test(f))) : '.upstream-not-set.yml');
export const WF_DIR = join(REPO, '.github', 'workflows');
export const TEMPLATE_DIR = join(REPO, 'templates', 'workflows');
export const ACTIONS_DIR = join(REPO, 'actions');

// T24a (#565): in the public snapshot the self references are pinned to `@v<version>` (scripts/release/pin.mjs); the tests read them as the development tree does.
const VERSION = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).version;
export const read = (p) => unpinText(readFileSync(p, 'utf8'), VERSION);
export const stripComments = (t) => t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
// teamwain's OWN workflows (not ports, not workflow_call): their rules are in their own tests (scripts/sync/__tests__/workflow.test.mjs)
const OWN_LISTED = ['teamwain-upstream-sync.yml', 'teamwain-lib-codex-session.yml', 'teamwain-lib-codex-login.yml', 'teamwain-lib-agent-session.yml', 'teamwain-lib-agent-session-google.yml', 'teamwain-lib-deploy-command.yml', 'teamwain-lib-dispatch-tick.yml', 'teamwain-lib-setup-check.yml', 'teamwain-lib-help.yml', 'teamwain-lib-update.yml', 'teamwain-lib-update-automerge.yml', 'teamwain-lib-undo.yml', 'teamwain-lib-ack.yml', 'teamwain-lib-ai-stall.yml']; // T53: teamwain-ai-stall.yml (own, rules in ai-stall.test.mjs); T50d: teamwain-ack.yml (own, rules in ack.test.mjs); T12b: teamwain-undo.yml (own, rules in undo.test.mjs); T12c: teamwain-update.yml (own, rules in update.test.mjs); T10g2: teamwain-help.yml (own, rules in help.test.mjs); T9h: teamwain-setup-check.yml (own, rules in setup-check.test.mjs); T6c: teamwain-dispatch-tick.yml (own generalisation, no upstream; rules in dispatch-tick.test.mjs); T3a: own generalisation (no upstream), rules in codex-session.test.mjs; T5d: teamwain-deploy-command.yml, rules in deploy-command.test.mjs
// T11b (#312): the upstream-sync workflow is left out of the public snapshot (scripts/release/publish-exclude.txt), so only the files that exist count.
export const OWN_WORKFLOWS = OWN_LISTED.filter((f) => existsSync(join(WF_DIR, f)));
export const reusableFiles = () => readdirSync(WF_DIR).filter((f) => /^teamwain-.*\.ya?ml$/.test(f) && !OWN_WORKFLOWS.includes(f)).sort();
// T10d (#256): STANDALONE callers have no reusable workflow behind them (only the official Pages actions and the GITHUB_TOKEN); their own rules are in deploy-pages.test.mjs.
// T23d: `repomap.yml` (the generated repo map) is standalone as well; its rules are in repomap-workflow.test.mjs.
export const STANDALONE_TEMPLATES = Object.freeze(['deploy-pages.yml', 'pr-preview.yml', 'pr-preview-cleanup.yml', 'repomap.yml', 'app-walk.yml', 'trial-place.yml']);
// T14e (#319): the PROFILE workflows (app-preview, app-build, backend-migrate, backend-keepalive) are standalone skeletons with the profile gate; their rules are in profile-workflows.test.mjs.
export const PROFILE_TEMPLATES = Object.freeze(Object.keys(PROFILE_WORKFLOWS).sort());
export const templateFiles = () => readdirSync(TEMPLATE_DIR).filter((f) => /\.ya?ml$/.test(f) && !STANDALONE_TEMPLATES.includes(f) && !PROFILE_TEMPLATES.includes(f)).sort();
// T10a (#251): `actions/README.md` is a file next to the actions: only directories are actions
export const actionNames = () => readdirSync(ACTIONS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();

/** `{ id: blockText }` of the jobs (children of top-level `jobs:` at indent 2). */
export function jobsOf(text) {
  const lines = stripComments(text).split('\n');
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  if (start < 0) return {};
  const out = {};
  let id = null;
  for (const l of lines.slice(start + 1)) {
    if (/^\S/.test(l)) break;
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(l);
    if (m) { id = m[1]; out[id] = []; } else if (id) out[id].push(l);
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('\n')]));
}

const LEVEL = { none: 0, read: 1, write: 2 };
export const levelOf = (v) => LEVEL[v] ?? 99;

/** Parses a `permissions:` block found at `indent` in `text` -> object | null (absent). `permissions: {}` -> {}. */
export function permissionsAt(text, indent) {
  const lines = text.split('\n');
  const pad = ' '.repeat(indent);
  const i = lines.findIndex((l) => l.startsWith(`${pad}permissions:`) && !l.startsWith(`${pad} `));
  if (i < 0) return null;
  const rest = lines[i].slice(indent + 'permissions:'.length).trim();
  if (rest === '{}') return {};
  if (rest) return { '*': rest };
  const out = {};
  for (const l of lines.slice(i + 1)) {
    const m = new RegExp(`^${pad} {2}([a-z-]+):\\s*(\\w+)\\s*$`).exec(l);
    if (!m) break;
    out[m[1]] = m[2];
  }
  return out;
}

export const topPermissions = (text) => permissionsAt(stripComments(text).split('\n').filter((l) => !/^ /.test(l) || /^ {2}permissions/.test(l)).join('\n'), 0);

/** Effective permissions of every job: the job's own block, else the workflow's top level. */
export function effectivePermissions(text) {
  const top = permissionsAt(stripComments(text), 0) ?? {};
  return Object.fromEntries(Object.entries(jobsOf(text)).map(([id, block]) => [id, permissionsAt(block, 4) ?? top]));
}

/** T94q (#1008): the job our deploy workflows have and the upstream ones do not; the parity tests compare the rest. */
export const ENV_CHECK_JOB = 'environment-check';
export const withoutEnvCheck = (o) => (Array.isArray(o) ? o.filter((x) => x !== ENV_CHECK_JOB) : Object.fromEntries(Object.entries(o).filter(([k]) => k !== ENV_CHECK_JOB)));

/**
 * Problems of the check of the approval environment (empty = fine): it runs before every job that names `inputs.approval-environment`, for the same real runs, from the control runner, without a checkout,
 * a login or a secret. Its rights: an own block with `actions: read` where every caller file has always granted it; otherwise NO block and no workflow-level one (it takes what the caller grants, an old
 * caller must still start), and then every other job must have its own block.
 */
export function environmentCheckProblems(text, gatedJob) {
  const v = [];
  const code = stripComments(text);
  const jobs = jobsOf(code);
  const job = jobs[ENV_CHECK_JOB];
  if (!job) return ['environment-check: the job is missing'];
  const gated = jobs[gatedJob] ?? '';
  for (const [id, block] of Object.entries(jobs)) if (/^ {4}environment: \$\{\{ inputs\.approval-environment \}\}$/m.test(block) && id !== gatedJob) v.push(`${id}: names the approval environment too`);
  const needs = /^ {4}needs: (.+)$/m.exec(gated)?.[1] ?? '';
  if (!needs.replace(/[[\]\s]/g, '').split(',').includes(ENV_CHECK_JOB)) v.push(`${gatedJob}: does not wait for environment-check`);
  // without a status function in `if:` GitHub adds success(): a failed or skipped check stops the gated job
  if (/always\(\)|cancelled\(\)|failure\(\)/.test(ifOf(gated, 4))) v.push(`${gatedJob}: a status function would run it after a failed check`);
  const flat = (id) => ifOf(jobs[id], 4).replace(/\s+/g, ' ').replace(' github.run_attempt == 1 &&', '');
  if (flat(ENV_CHECK_JOB) !== flat(gatedJob)) v.push('environment-check: another condition than the gated job');
  if (/^ {4}environment:|actions\/checkout|google-github-actions|secrets\.|continue-on-error|allow-failure/m.test(job)) v.push('environment-check: no environment, checkout, login, secret or tolerated failure');
  if (!/^ {4}runs-on: \$\{\{ fromJSON\(inputs\.runs-on\) \}\}$/m.test(job)) v.push('environment-check: the control runner');
  // the job may hold every right of the caller: exactly the guard, Node and the one task, nothing else
  if (JSON.stringify(usesOf(job)) !== '["teamwain/teamwain/actions/setup@v0","teamwain/teamwain/actions/run-task@v0"]') v.push('environment-check: uses something else than Node and the task');
  const runs = runBlocks(job).map((b) => b.trim().replace(/\s+/g, ' '));
  if (runs.length !== 1 || !/^if \[ "\$GITHUB_REPOSITORY" != "\$GUARD_REPO" \] \|\| \[ "\$GITHUB_REF" != "\$GUARD_REF" \]; then echo "[^"`]*" exit 1 fi$/.test(runs[0])) v.push('environment-check: runs something else than the guard');
  if (!/task: environment-check\n {10}args: --for [a-z-]+$/m.test(job.trimEnd()) || !/APPROVAL_ENVIRONMENT: \$\{\{ inputs\.approval-environment \}\}/.test(job) || !/DEFAULT_BRANCH: \$\{\{ inputs\.default-branch \}\}/.test(job) || !/GH_TOKEN: \$\{\{ github\.token \}\}/.test(job)) v.push('environment-check: the task with the environment, the branch and the token of the run');
  const own = permissionsAt(job, 4);
  const top = permissionsAt(code, 0);
  if (own) {
    if (JSON.stringify(own) !== '{"contents":"read","actions":"read"}') v.push('environment-check: contents and actions read only');
    if (JSON.stringify(top) !== '{}') v.push('workflow-level permissions must be {}');
  } else {
    if (top) v.push('a workflow-level block would take the rights of the caller away from environment-check');
    for (const [id, block] of Object.entries(jobs)) if (id !== ENV_CHECK_JOB && !permissionsAt(block, 4)) v.push(`${id}: no own permissions block (it would inherit the rights of the caller)`);
  }
  return v;
}

/** every `uses:` value of the (comment-free) text */
export const usesOf = (text) => [...stripComments(text).matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm)].map((m) => m[1]);

/** bodies of the `run:` scalars (single line or block) */
export function runBlocks(text) {
  const lines = stripComments(text).split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(lines[i]);
    if (!m || m[2] === '') continue; // `defaults: run:` mapping has no body
    if (m[2] && !/^[|>][-+]?$/.test(m[2])) { out.push(m[2]); continue; }
    const indent = m[1].length;
    const body = [];
    for (const l of lines.slice(i + 1)) {
      if (l.trim() !== '' && l.match(/^\s*/)[0].length <= indent + (lines[i].trimStart().startsWith('-') ? 2 : 0)) break;
      body.push(l);
    }
    out.push(body.join('\n'));
  }
  return out;
}

/** Child keys of the top-level `on:` block (or the inline form). */
export function triggersOf(text) {
  const lines = stripComments(text).split('\n');
  const i = lines.findIndex((l) => /^on:/.test(l));
  if (i < 0) return [];
  const inline = lines[i].replace(/^on:\s*/, '').trim();
  if (inline) return inline.replace(/[[\]]/g, '').split(',').map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const l of lines.slice(i + 1)) {
    if (/^\S/.test(l)) break;
    const m = /^ {2}([a-z_]+):/.exec(l);
    if (m) out.push(m[1]);
  }
  return out;
}

export const jobName = (block) => /^ {4}name:\s*(.+?)\s*$/m.exec(block)?.[1]?.replace(/^(['"])(.*)\1$/, '$2') ?? null;

/** T2g2a: reusable workflows of the captain -> the upstream workflow each one ports (job ids are kept, except the jobs listed in `omitted`). */
export const CAPTAIN_PORTS = {
  'teamwain-lib-captain.yml': 'release-captain.yml',
  'teamwain-captain-after.yml': 'release-captain-after.yml',
  'teamwain-ship-one.yml': 'release-ship-one.yml',
  'teamwain-b-request.yml': 'release-b-request.yml',
  // T2g3a: the batch gate (job `batch` of the captain-after); all generic captain tests apply to them too.
  'teamwain-batch.yml': 'release-batch.yml',
  'teamwain-batch-gate.yml': 'release-batch-gate.yml',
};
/** Upstream jobs that are deliberately NOT in the port (each belongs to a later step, see the header of the file). */
export const CAPTAIN_OMITTED = { 'teamwain-captain-after.yml': [], 'teamwain-b-request.yml': [], 'teamwain-batch.yml': [], 'teamwain-batch-gate.yml': [] };
/** job id of the b-request port: upstream `release-b-request.yml` job is `request` (same id) */

/** T2g2b: reusable workflows of the approval path -> the upstream workflow each one ports (job ids are kept 1:1, nothing omitted). */
export const APPROVAL_PORTS = {
  'teamwain-lib-ship-workflows.yml': 'release-ship-workflows.yml',
  'teamwain-lib-b-tap.yml': 'release-b-tap.yml',
  'teamwain-lib-review-record.yml': 'review-record.yml',
  'teamwain-lib-unblock-on-push.yml': 'release-unblock-on-push.yml',
  'teamwain-lib-brake-train.yml': 'brake-train.yml',
};
/** The only two reusable workflows triggered by `pull_request_target` (upstream has the same two); their rules are in ship.test.mjs. */
export const PULL_REQUEST_TARGET = ['teamwain-lib-review-record.yml', 'teamwain-lib-unblock-on-push.yml'];

/** T2g3b: reusable workflows of the deploy window, the hotfix, the health watchers, the summaries and the flake hunt -> the upstream workflow each one ports (job ids are kept 1:1, nothing omitted). Rules: health.test.mjs. */
export const HEALTH_PORTS = {
  'teamwain-lib-window.yml': 'release-window.yml',
  'teamwain-lib-hotfix.yml': 'hotfix-deploy.yml',
  'teamwain-lib-master-health.yml': 'master-health.yml',
  'teamwain-lib-pr-health.yml': 'pr-health.yml',
  'teamwain-lib-night-summary.yml': 'night-summary.yml',
  'teamwain-lib-day-summary.yml': 'day-summary.yml',
  'teamwain-lib-flake-hunt.yml': 'nightly-flake-hunt.yml',
};

/** T2g4b1: the deploy workflow -> the upstream workflow it ports (job ids kept 1:1 except the approval jobs listed in DEPLOY_OMITTED). Rules: deploy-functions.test.mjs. */
export const DEPLOY_PORTS = {
  'teamwain-lib-deploy-functions.yml': upFind(/^deploy-functions-.+\.ya?ml$/),
  // T2g4b2: the hosting deploy and its rollback (rules: deploy-hosting.test.mjs)
  'teamwain-lib-deploy-hosting.yml': upFind(/^deploy-.+-arm64\.ya?ml$/, /functions/),
  'teamwain-lib-deploy-hosting-rollback.yml': 'deploy-hosting-rollback.yml',
  // T2g4b3w: the new-function deploy, the request for the tap and the tap (rules: deploy-new-fn.test.mjs, newfn-train.test.mjs)
  'teamwain-lib-deploy-new-fn.yml': 'deploy-new-fn.yml',
  'teamwain-lib-newfn-request.yml': 'release-newfn-request.yml',
  'teamwain-lib-newfn-tap.yml': 'release-newfn-tap.yml',
  // T2g4b4: the rules deploy and the rules tests (rules: deploy-rules.test.mjs)
  'teamwain-lib-deploy-rules.yml': 'deploy-rules.yml',
  'teamwain-lib-rules-tests.yml': 'rules-tests.yml',
  // T4f (#155): the manual gate, the production read and the admin deploy (rules: deploy-manual-gate.test.mjs, deploy-prod-read.test.mjs, deploy-admin-fn.test.mjs)
  'teamwain-lib-deploy-manual-gate.yml': 'deploy-manual-gate.yml',
  'teamwain-lib-deploy-prod-read.yml': 'deploy-prod-read.yml',
  'teamwain-lib-deploy-admin-fn.yml': 'deploy-admin-pm-fn.yml',
};
/** Upstream jobs that are deliberately NOT in the port (the approval adapter is #10, the approval of steps #54; docs/archiv/T2g4b1-deploy-functions.md). */
export const DEPLOY_OMITTED = { 'teamwain-lib-deploy-functions.yml': ['frozen-gate', 'approval-check', 'approval-consume'], 'teamwain-lib-deploy-hosting.yml': [], 'teamwain-lib-deploy-hosting-rollback.yml': ['approval'],
  // T2g4b3w: the two Telegram approval jobs are replaced by the ONE job `approval` of the environment (added, see DEPLOY_ADDED)
  'teamwain-lib-deploy-new-fn.yml': ['approval-check', 'approval-consume'], 'teamwain-lib-newfn-request.yml': [], 'teamwain-lib-newfn-tap.yml': [],
  // T2g4b4: every upstream job is kept with its id; the body of `approval` (check + consume of a Telegram approval) is REPLACED by the wait for the environment
  'teamwain-lib-deploy-rules.yml': [], 'teamwain-lib-rules-tests.yml': [],
  // T4f: the manual gate keeps all four jobs (the body of `approve` is replaced by the wait for the environment); the admin deploy replaces the two Telegram approval jobs by the ONE job `approval` (added, see DEPLOY_ADDED)
  'teamwain-lib-deploy-manual-gate.yml': [], 'teamwain-lib-deploy-prod-read.yml': [], 'teamwain-lib-deploy-admin-fn.yml': ['approval-check', 'approval-consume'] };
/** Jobs the port ADDS to the upstream workflow, with the upstream job whose permissions they may not exceed (the port only replaces it). */
export const DEPLOY_ADDED = { 'teamwain-lib-deploy-new-fn.yml': { approval: 'approval-check' }, 'teamwain-lib-deploy-admin-fn.yml': { approval: 'approval-check' } };
/** The only reusable workflows that may ask for `id-token` (the WIF login), each in the jobs that deploy / roll back / plan, as upstream. */
export const ID_TOKEN_WORKFLOWS = ['teamwain-lib-deploy-functions.yml', 'teamwain-lib-deploy-hosting.yml', 'teamwain-lib-deploy-hosting-rollback.yml', 'teamwain-lib-deploy-new-fn.yml', 'teamwain-lib-deploy-rules.yml', 'teamwain-lib-deploy-prod-read.yml', 'teamwain-lib-deploy-admin-fn.yml'];

// Simulation of `if:` conditions (T2g4b1, shared with T2g4b2): the REAL `if:` of a job / step is evaluated by a small evaluator of the GitHub expression subset the workflows use.
/** The value of an `if:` of a job (`block`, indent 4) or of a step (a list item): the text between `if:` and the next key, `${{ }}` stripped. */
export function ifOf(text, indent) {
  const m = new RegExp(`^ {${indent}}if: (>-\\n(?: {${indent + 2}}.*\\n?)+|.*)$`, 'm').exec(text);
  assert.ok(m, 'an if: exists');
  return m[1].replace(/^>-\n/, '').split('\n').map((l) => l.trim()).join(' ').replace(/^\$\{\{\s*/, '').replace(/\s*\}\}$/, '');
}
/** T10b0 (#261): the event payload of a run in the repository itself (not a fork) - the fork guard (core/init/workflows.mjs FORK_GUARD) reads it. */
/** The text without the fork guard: its two payload fields (`repository.full_name`, `repository.fork`, set by GitHub) are the only payload a guarded job may read in its `if:`. */
export const withoutForkGuard = (t) => t.replaceAll(' && github.event.repository.full_name == github.repository && github.event.repository.fork == false', '');
export const ownEvent = (repo) => ({ 'github.event.repository.full_name': repo, 'github.event.repository.fork': false });
/** Evaluates a GitHub `if` expression against a flat context `{ 'needs.deploy.result': 'success', ... }` (a missing key is the empty string, as in GitHub). */
export function evalIf(expr, ctx, { cancelled = false } = {}) {
  const parts = expr.split(/('(?:[^']|'')*')/); // keep string literals untouched
  const js = parts.map((p, i) => (i % 2 === 1 ? p : p
    .replace(/!cancelled\(\)/g, '__notCancelled')
    .replace(/always\(\)/g, 'true')
    .replace(/(?<![A-Za-z0-9_.-])(?:github|inputs|needs|vars|steps)\.[A-Za-z0-9_.-]+/g, (path) => `__v(${JSON.stringify(path)})`)
    .replace(/==/g, '===').replace(/!=(?!=)/g, '!=='))).join('');
  const format = (f, ...a) => f.replace(/\{(\d+)\}/g, (_, n) => a[Number(n)]);
  // eslint-disable-next-line no-new-func
  return Boolean(new Function('__v', '__notCancelled', 'format', 'contains', `return (${js});`)((k) => ctx[k] ?? '', !cancelled, format, (a, b) => String(a).toLowerCase().includes(String(b).toLowerCase())));
}
