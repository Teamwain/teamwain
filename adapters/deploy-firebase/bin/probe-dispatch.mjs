#!/usr/bin/env node
// Ported from <upstream> scripts/release/probe-dispatch.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// SEC-PROBE-2 upstream (#758): a step of the job `notify` of the admin deploy workflow. After a REAL successful deploy started by the window / automation (the actor is `github-actions[bot]`) it dispatches the endpoint
// probe workflow; the decision is `decideProbe` (core/train/probe.mjs, pure). A manual admin deploy (a human actor) is covered by `workflow_run` of the probe workflow.
//
//   GH_TOKEN=… GITHUB_REPOSITORY=… GITHUB_REF=… TRIGGERING_ACTOR='github-actions[bot]' DRY_RUN=true|false DEPLOY_RESULT=success node probe-dispatch.mjs --config C --workflow security-probe.yml
//
// Generalised: the probe workflow is DATA (`--workflow`, from `names.probeWorkflow` of the release-train data; empty = no probe), the repo and the default branch come from the config, the dispatch goes through the shared
// helper of the train (`dispatchWorkflow`) with an injected GitHub client. No input from a PR or a payload: the dispatch sends `ref: <default branch>` and no inputs.
// Always exit 0 for a failed dispatch (a warning in the log, the deploy stays green); 2 only for a bad usage (an invalid workflow name).
import { pathToFileURL } from 'node:url';
import { clientOf } from '#core/train/cli/common.mjs';
import { decideProbe } from '#core/train/probe.mjs';
import { dispatchWorkflow } from '#core/train/window-run.mjs';
import { CliUsageError, exitCodeOf, loadCliContext, safeMessage, valueOf } from '../lib/cli-support.mjs';

const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.ya?ml$/;

/** @returns the exit code. `deps.makeGh` / `deps.dispatch` replace the real client (tests). */
export async function main(argv, { env = {}, deps = {}, stdout = console.log, stderr = console.error } = {}) {
  try {
    const { config } = loadCliContext(argv);
    const workflow = valueOf(argv, 'workflow') ?? '';
    if (workflow === null || (workflow !== '' && !FILE_RE.test(workflow))) throw new CliUsageError('--workflow must be a workflow file name (or empty = no probe)');
    const onMaster = env.GITHUB_REPOSITORY === config.project.repo && env.GITHUB_REF === `refs/heads/${config.project.defaultBranch}`;
    const decision = decideProbe({ origin: 'admin', dryRun: env.DRY_RUN !== 'false', conclusion: env.DEPLOY_RESULT === 'success' ? 'success' : 'failure', onMaster, actor: env.TRIGGERING_ACTOR, workflow: workflow || null });
    stdout(`Endpoint probe: ${decision.status}`);
    if (decision.action === 'dispatch') {
      try {
        await (deps.dispatch ?? dispatchWorkflow)(clientOf(deps, env), workflow, {}, config.project.defaultBranch);
        stdout(`Dispatch of ${workflow} sent.`);
      } catch (err) {
        stdout(`::warning::The endpoint probe could not be started: ${safeMessage(err).slice(0, 200)}`);
      }
    }
    return 0;
  } catch (e) {
    stderr(`probe-dispatch: ${safeMessage(e)}`);
    return exitCodeOf(e, 0);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), { env: process.env });
}
