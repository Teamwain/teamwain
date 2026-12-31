// core/setup/steps/ci-steps.mjs — the steps of `teamwain setup --ci` (T10a, issue #251): the same steps as the terminal wizard, but safe inside a GitHub Actions job with `GITHUB_TOKEN`.
// Differences (each one a rule of the issue):
//  - NEVER a write to `.github/workflows/` (the token of a workflow cannot, the template repository already has them): a hard check that REFUSES, with an explanation;
//  - secrets are never read or written: every wanted secret becomes a manual line with the URL;
//  - steps that need more than `GITHUB_TOKEN` (environments, ruleset, ...) never fail: refused / unreadable = MANUAL with the URL;
//  - files: straight to the default branch only while it has no ruleset / protection yet, otherwise a draft PR (the usual `files` step).
import { posix } from 'node:path';
import { ghApi, stepT, stepUrl } from './exec.mjs';
import { filesStep } from './files.mjs';
import { STEPS } from './index.mjs';
import { wantedSecrets } from './secret-names.mjs';
import { isBeginnerConfig } from '../checklist.mjs';
import { ACTIONS_SECRETS } from '#core/dispatch/actions-config.mjs';
import { routinesPackageUrl } from '../routines-run.mjs';

/** Steps that may need more than the token of a workflow: whatever goes wrong there is a manual item, not a failure. */
export const TOKEN_LIMITED = Object.freeze(['environments', 'ruleset', 'secret-protection']);

/** `true` for a path inside `.github/workflows/` (after normalization, any case, `\` too). */
export const isWorkflowPath = (p) => /^\.github\/workflows(\/|$)/i.test(posix.normalize(String(p).replaceAll('\\', '/')).replace(/^\.\//, ''));

/** The hard check: a list of paths to write must not touch the workflows. @throws {Error} with the explanation for the person */
export function assertNoWorkflowWrites(paths, tr) {
  const bad = (paths ?? []).filter(isWorkflowPath);
  if (bad.length) throw new Error(tr('setup.ci.workflowRefused', { paths: bad.join(', ') }));
}

/** Rights the token may lack: GitHub says 403 / "not accessible" (or 404 for a thing it may not see). */
const RIGHTS_RE = /\b403\b|\b404\b|not permitted|forbidden|not accessible|not allowed|must have admin|admin rights/i;

/**
 * A step whose failure for lack of rights becomes `manual` (the refused / unreadable GitHub answer is the result, never a crash of the run).
 * T10j (#284): in the BEGINNER profile these steps (but the lock of the main branch, T88d) are optional (⚪), so what is left of them is `optional` lines (never a manual step) and the status is `skipped`, not `manual`.
 */
export const limitedStep = (step) => ({
  ...step,
  async apply(ctx) {
    const tr = stepT(ctx);
    const manual = () => tr('setup.forbidden.generic', { id: step.id, url: stepUrl(ctx.repo, step.id) });
    let r;
    try { r = await step.apply(ctx); } catch (e) { r = { status: 'manual', lines: [`${step.id}: not done with this token (${String(e.message).split('\n')[0].slice(0, 160)}) — by hand`], manual: [manual()] }; }
    if (r.status === 'failed') r = { ...r, status: 'manual', lines: [...r.lines, `${step.id}: left for a person (the token of a workflow has no right to it)`], manual: [...(r.manual ?? []), manual()] };
    if (step.id === 'ruleset' && ctx.config.project?.private !== true) return r; // T88d: the lock of the main branch is a required step (a private project on free GitHub cannot have it)
    if (!isBeginnerConfig(ctx.config) || !(r.manual?.length || r.status === 'manual')) return r;
    return { ...r, status: r.status === 'manual' ? 'skipped' : r.status, manual: [], optional: [...(r.optional ?? []), ...r.manual] };
  },
});

/** Secrets: no API call at all (not even a list of names): one manual line per wanted secret, pointing at the page where the person types the value. */
export const ciSecretsStep = {
  id: 'secrets',
  plan: (ctx) => [stepT(ctx)('setup.secrets.plan')],
  async apply(ctx) {
    const tr = stepT(ctx);
    const beginner = isBeginnerConfig(ctx.config);
    const wanted = wantedSecrets(ctx.config, ctx.releaseTrain, ctx.lang, { beginner });
    if (!wanted.length) return { status: 'nochange', lines: ['secrets: no secret is needed for these answers'] };
    const url = stepUrl(ctx.repo, 'secrets');
    if (!beginner) return { status: 'manual', lines: [`secrets: ${tr('setup.ci.secretsNote')}`], manual: wanted.map((w) => tr('setup.ci.secretManual', { name: w.name, env: w.env, url })) };
    // T10j (#284): the beginner's comment lists ONE required secret (the Dispatcher ids + tokens, with the link to the Routines package); the read token is optional (⚪).
    const line = (w) => (w.name === ACTIONS_SECRETS.env ? tr('setup.ci.secretManualRoutines', { name: w.name, url, package: routinesPackageUrl(ctx.repo) }) : tr('setup.ci.secretManualBeginner', { name: w.name, url }));
    const required = wanted.filter((w) => !w.optional);
    return { status: required.length ? 'manual' : 'nochange', lines: [`secrets: ${tr('setup.ci.secretsNote')}`], manual: required.map(line), optional: wanted.filter((w) => w.optional).map((w) => tr('setup.ci.secretOptional', { name: w.name, url })) };
  },
};

/** The answer of GitHub for a private repository on its free plan: rulesets do not exist there at all (CH17). Only this 403 with exactly this sentence; any other 403 is a missing right. */
const NO_RULESETS_RE = /: (?:gh: )?Upgrade to GitHub Pro or make this repository public to enable this feature\.?(?: \(HTTP 403\))?$/;
function rulesetsOf(exec, repo) {
  try { return ghApi(exec, 'GET', `/repos/${repo}/rulesets?per_page=100`); } catch (e) {
    if (e.status === 403 && NO_RULESETS_RE.test(e.message)) return [];
    throw e;
  }
}

/** Does the default branch already have a ruleset or branch protection? Anything unreadable counts as "yes" (fail closed: a PR is always safe). */
export function defaultBranchProtected(exec, repo, def) {
  try {
    const rulesets = rulesetsOf(exec, repo);
    if (!Array.isArray(rulesets)) return true;
    if (rulesets.some((r) => (r.target ?? 'branch') === 'branch' && r.enforcement !== 'disabled')) return true;
    return ghApi(exec, 'GET', `/repos/${repo}/branches/${encodeURIComponent(def)}`)?.protected !== false;
  } catch { return true; }
}

/** Files: hard check, then a direct commit to the default branch (no ruleset yet) or the usual draft PR (a ruleset exists, or the direct push was refused). */
export const ciFilesStep = {
  id: 'files',
  plan: filesStep.plan,
  async apply(ctx) {
    const tr = stepT(ctx);
    try { assertNoWorkflowWrites(ctx.files, tr); } catch (e) { return { status: 'failed', lines: [`files: ${e.message}`], manual: [e.message] }; }
    const def = ctx.config.project.defaultBranch;
    const git = (...args) => ctx.exec('git', args, { cwd: ctx.root });
    const paths = ctx.files ?? [];
    if (paths.length && !defaultBranchProtected(ctx.exec, ctx.repo, def) && git('rev-parse', '--abbrev-ref', 'HEAD').stdout.trim() === def && git('status', '--porcelain', '--', ...paths).stdout.trim()) {
      const done = git('add', '--', ...paths).status === 0 && git('commit', '-m', tr('setup.files.commit'), '--', ...paths).status === 0;
      if (done && git('push', 'origin', `HEAD:refs/heads/${def}`).status === 0) return { status: 'done', lines: [`files: ${paths.length} file(s) committed to ${def} (it has no ruleset yet)`] };
      if (done) git('reset', '--mixed', 'HEAD~1'); // the push was refused: undo the local commit, the files go to a PR below
    }
    const r = await filesStep.apply(ctx);
    return r.status === 'failed' && RIGHTS_RE.test(r.lines.join(' ')) ? { ...r, status: 'manual' } : r; // "Actions may not create PRs" is a repository setting, not a failure
  },
};

/** The steps of the terminal wizard with the three CI differences applied (order unchanged). */
export const CI_STEPS = Object.freeze(STEPS.map((s) => (s.id === 'secrets' ? ciSecretsStep : s.id === 'files' ? ciFilesStep : TOKEN_LIMITED.includes(s.id) ? limitedStep(s) : s)));
