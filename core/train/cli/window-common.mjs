// Helpers shared by the deploy-window CLIs (T2c3a): the deploy adapter, its call context, the deploy workflow text from the DEFAULT BRANCH.
import { loadAdapters } from '#core/adapters/load.mjs';
import { projectRoot } from '#core/config/index.mjs';
import { makeRefReader } from './context.mjs';

/** Deploy adapter named in the project config; `deps.deploy` wins (tests). Fail closed through loadAdapters (contract + probe). */
export async function loadDeploy(ctx, deps = {}) {
  return deps.deploy ?? (await loadAdapters(ctx.project, deps.adaptersDir ? { dir: deps.adaptersDir } : undefined)).deploy;
}

/** Call context of the deploy adapter: the project root of the checkout + the config of the DEFAULT BRANCH. */
export const adapterCtx = (ctx, env, deps = {}) => ({ root: deps.root ?? projectRoot(env), config: ctx.project, names: ctx.names });

/**
 * Text of the deploy workflow as it is on the default branch (the dispatch runs the workflow at that ref, so the declared inputs must be read from there,
 * not from a checkout of a PR). `deps.readWorkflow` (tests) wins. Unreadable = throws (fail closed: no dispatch).
 */
export async function readDeployWorkflow({ gh, ctx, deps = {} }) {
  const file = ctx.cfg.deploy.workflow;
  if (typeof file !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.ya?ml$/.test(file)) throw new Error('deploy.workflow není platné jméno souboru workflow');
  if (deps.readWorkflow) return deps.readWorkflow(file);
  return makeRefReader(gh, ctx.defaultBranch)(`.github/workflows/${file}`);
}

/** Loads the train context for a command that must not touch anything when it fails; returns `{ ctx }` or `{ error }` (the caller decides what a failure means). */
export async function tryContext(loadTrainContext, args) {
  try { return { ctx: await loadTrainContext(args) }; } catch (err) { return { error: String(err?.message ?? err).slice(0, 200) }; }
}
