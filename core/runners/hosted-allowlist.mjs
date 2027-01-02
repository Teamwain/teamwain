// core/runners/hosted-allowlist.mjs — port of the allow-list of GitHub-hosted jobs from upstream scripts/release/__tests__/hosted-allowlist.test.mjs.
// A job listed here handles an environment secret, objects of a PR, or must not depend on the server: it may run on a GitHub-hosted runner ONLY. In teamwain such a job takes its
// runner from `runners.light` / `runners.hosted` (inputs `runs-on-light` / `runs-on-hosted` of the reusable workflow), and `teamwain doctor` refuses a self-hosted label there.
// Jobs on `runners.control` / `runners.gate` / `runners.deploy` are the ones a self-hosted server may take. One source: the table below (file of teamwain/.github/workflows without the prefix › job).

export const HOSTED_LABEL = /^(ubuntu|macos|windows)-[A-Za-z0-9._-]+$/;
export const SLIM_MAX_MINUTES = 15; // GitHub ends a job on ubuntu-slim after 15 min: every `light` job needs its own timeout-minutes <= this

const PR = 'trigger pull_request* / PR code or objects -> never on a shared server (the control runner refuses it)';
const ENV = 'environment with the workflows token / approval key -> must not run on a shared server';
const TREE = 'processes the tree of a PR (clone of the branch) -> must not run on a shared server';
const HOOK = 'workflow is not in the allow-list of the control runner hook (push / workflow_run / schedule trigger) -> moving it is a server change';
const WAITS = 'waits up to minutes for the train queue -> on the control runner (one job at a time) it would block the window it waits for';
const SAFE = 'the platform brake / hotfix must not depend on the server';
const DISPATCH = 'the Dispatcher tick: the secrets of the sessions adapter (Routine tokens) and a token that writes labels / the state issue -> must not run on a shared server';
// T107B (#1238): SETUP is about setup-check.yml, which also starts after a push and a label change (not in the hook allow-list). At night the same check is a step of `teamwain-nightly.yml › nightly` on `runners.control`:
// started only by the timer or by hand on the default branch, no code of the project, and `issues: write` with the token of the run is what `pr-health.yml` and `night-summary.yml` have on that runner already.
// So the control runner gets no new right, and a job of its own on a GitHub machine would cost every project one more started minute a night.
const SETUP = 'the repository token writes the checklist issue (issues: write) -> not on a shared server';
const HELP = 'the repository token writes the help comment and the failure issue (issues: write) and reads logs (actions: read) -> not on a shared server';
const OWN = 'tokens of the repository and the notification secrets of the Codex session (issue body, claim, publish) -> not on a shared server';

/** `file › job` -> { key: 'light'|'hosted', why } for every job of the reusable workflows that runs GitHub-hosted only. */
export const HOSTED_JOBS = Object.freeze({
  'b-request.yml › request': { key: 'light', why: `${ENV}; reads PR objects` },
  'b-tap.yml › tap': { key: 'hosted', why: `${HOOK}; ${ENV}` },
  'b-tap.yml › captain': { key: 'hosted', why: `${HOOK}; ${WAITS}` },
  'batch.yml › verify': { key: 'light', why: ENV },
  'batch.yml › prepare': { key: 'light', why: TREE },
  'batch.yml › push_wf': { key: 'light', why: ENV },
  'batch.yml › finish': { key: 'hosted', why: ENV },
  'brake-train.yml › brake': { key: 'hosted', why: SAFE },
  'canary.yml › canary': { key: 'light', why: `${HOOK}; the producer opens a PR with the repository token` },
  'codex-session.yml › prepare': { key: 'hosted', why: OWN },
  'codex-session.yml › claim': { key: 'hosted', why: OWN },
  'codex-session.yml › publish': { key: 'hosted', why: OWN },
  'codex-login.yml › login': { key: 'hosted', why: 'the environment holds the ChatGPT login (CODEX_AUTH_JSON) and the token that writes secrets (CODEX_SECRETS_TOKEN) -> not on a shared server' },
  'agent-session.yml › prepare': { key: 'hosted', why: OWN },
  'agent-session.yml › claim': { key: 'hosted', why: OWN },
  'agent-session.yml › publish': { key: 'hosted', why: OWN },
  'agent-session-google.yml › prepare': { key: 'hosted', why: OWN },
  'agent-session-google.yml › claim': { key: 'hosted', why: OWN },
  'agent-session-google.yml › publish': { key: 'hosted', why: OWN },
  'dispatch-tick.yml › tick': { key: 'hosted', why: DISPATCH },
  'setup-check.yml › check': { key: 'hosted', why: SETUP },
  'after-push.yml › after': { key: 'hosted', why: `${HOOK}; the repository token writes labels, comments and the branches of the map and of the previews (contents + issues + pull-requests: write)` },
  'ai-stall.yml › stall': { key: 'hosted', why: 'the repository token writes the one "AI did not start" comment (issues: write) from a schedule -> not on a shared server' },
  'ack.yml › ack': { key: 'hosted', why: 'the repository token writes the acknowledgement comment (issues: write) from an issue / comment event -> not on a shared server' },
  'approve.yml › check': { key: 'light', why: 'started by a comment of anybody: a fresh runner with rights to read only -> never on a shared server' },
  'approve.yml › apply': { key: 'hosted', why: `${HOOK}; the workflow token merges an approved pull request (contents + pull-requests: write); no secret, no code of the PR runs` },
  'help.yml › help': { key: 'hosted', why: HELP },
  'undo.yml › undo': { key: 'hosted', why: `${HOOK}; the repository token creates the revert branch and pull request (contents + pull-requests: write)` },
  'update.yml › prepare': { key: 'hosted', why: `${HOOK}; decides on the optional update token (a boolean of the environment secret)` },
  'update.yml › render': { key: 'hosted', why: `${HOOK}; runs the code of a NEW version with no secret: it must be a fresh, separate runner, never a shared server` },
  'update-automerge.yml › automerge': { key: 'hosted', why: `${HOOK}; the workflow token enables auto-merge of a Dependabot pin PR (contents + pull-requests: write); no secret, no code of the PR runs` },
  'update.yml › update': { key: 'hosted', why: `${HOOK}; the repository token writes the update issue (issues: write); the optional update token is a secret` },
  'help.yml › explain': { key: 'hosted', why: `${HOOK}; ${HELP}` },
  'flake-hunt.yml › report': { key: 'hosted', why: HOOK },
  'dead-code.yml › report': { key: 'hosted', why: `${HOOK}; the repository token writes the one report issue (issues: write)` },
  'hotfix.yml › hotfix': { key: 'hosted', why: SAFE },
  'mobile-release-reply-tap.yml › request': { key: 'light', why: ENV },
  'mobile-release-reply-tap.yml › check': { key: 'light', why: 'started by a comment of anybody: a fresh runner with rights to read only -> never on a shared server' },
  'mobile-release-reply-tap.yml › answer': { key: 'hosted', why: ENV },
  'mobile-release-reply-tap.yml › tag': { key: 'hosted', why: ENV },
  'mobile-release-reply-tap.yml › watch': { key: 'hosted', why: 'waits for the build up to hours -> must not block the control runner' },
  'mobile-release-request.yml › request': { key: 'light', why: ENV },
  'mobile-release-tap.yml › tap': { key: 'hosted', why: ENV },
  'mobile-release-tap.yml › tag': { key: 'hosted', why: ENV },
  'mobile-release-tap.yml › watch': { key: 'hosted', why: 'waits for the build up to hours -> must not block the control runner' },
  'mobile-release-trial-tap.yml › look': { key: 'light', why: 'follows a run a comment of anybody may start: a fresh runner with rights to read only -> never on a shared server' },
  'mobile-release-trial-tap.yml › open': { key: 'light', why: ENV },
  'mobile-release-trial-tap.yml › check': { key: 'light', why: 'started by a comment of anybody: a fresh runner with rights to read only -> never on a shared server' },
  'mobile-release-trial-tap.yml › answer': { key: 'light', why: ENV },
  'newfn-request.yml › request': { key: 'light', why: ENV },
  'newfn-tap.yml › tap': { key: 'hosted', why: ENV },
  'newfn-tap.yml › run': { key: 'hosted', why: 'waits hours for the new-function deploy -> must not block the control runner' },
  'office.yml › check': { key: 'light', why: 'started by a comment of anybody: a fresh runner with rights to read only -> never on a shared server' },
  'office.yml › record': { key: 'light', why: 'the repository token writes one entry or opens a change (contents: write) -> not on a shared server' },
  'office.yml › work': { key: 'hosted', why: 'the keys to the Cloudflare account of the company -> must not run on a shared server' },
  'review-record.yml › record': { key: 'light', why: PR },
  'ship-one.yml › verify': { key: 'light', why: ENV },
  'ship-one.yml › prepare': { key: 'light', why: TREE },
  'ship-one.yml › prepare_wf': { key: 'light', why: ENV },
  'ship-one.yml › await_wf': { key: 'hosted', why: ENV },
  'ship-workflows.yml › verify': { key: 'light', why: ENV },
  'ship-workflows.yml › merge': { key: 'light', why: ENV },
  'ship-workflows.yml › merge_r1': { key: 'light', why: ENV },
  'ship-workflows.yml › merge_r2': { key: 'light', why: ENV },
  'ship-workflows.yml › close': { key: 'light', why: ENV },
  'takeover-compare.yml › compare': { key: 'light', why: `${PR}; rights to read only, no secret` },
  'takeover-inspect.yml › inspect': { key: 'hosted', why: `${PR}; the repository token writes one comment (issues: write)` },
  'unblock-on-push.yml › unblock': { key: 'light', why: PR },
  'unblock-on-push.yml › ready': { key: 'light', why: PR },
});

/** Is every label of a runner value (string or list) a GitHub-hosted one? (an empty value or a self-hosted / custom label is not) */
export function isHostedOnly(runner) {
  const labels = [].concat(runner ?? []).map(String);
  return labels.length > 0 && labels.every((l) => HOSTED_LABEL.test(l));
}

/** The `runs-on` expression of the table key: `${{ fromJSON(inputs.runs-on-<key>) }}`. */
export const expectedRunsOn = (key) => `\${{ fromJSON(inputs.runs-on-${key}) }}`;
