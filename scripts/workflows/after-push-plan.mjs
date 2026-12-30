#!/usr/bin/env node
// scripts/workflows/after-push-plan.mjs - the task `after-push-plan` of `teamwain-lib-after-push.yml` (T281, #1642): which small tasks the one job after a push does. Reads only.
//   GH_TOKEN=… GITHUB_REPOSITORY=o/r node scripts/workflows/after-push-plan.mjs   -> output `steps` = ' labels previews setup health map ' (names between spaces, as core/ops/nightly-plan.mjs)
// POUCENI(#1238, #1642): these tasks used to be workflows started by the push, and "Actions > Disable workflow" switched each of them off. That stays true: the file of every task is its switch. Disabled, deleted, or still
// started by the push itself (an edited or older file, a taken-over project) = this job leaves it alone, so nothing runs twice. When GitHub does not say what is switched off, nothing that deletes a branch runs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readWorkflowStates } from '#core/doctor/checks-inactivity.mjs';
import { withoutComments } from '#core/doctor/yaml-lite.mjs';
import { AFTER_PUSH_WORKFLOW, runsAfterPush } from '#core/init/after-push.mjs';
import { matchesRecorded } from '#core/init/manifest.mjs';
import { loadManifest } from '#core/init/project.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { outputsTo, summaryTo } from '#core/train/cli/common.mjs';

const startsBy = (event) => (text) => new RegExp(`^ {2}${event}:`, 'm').test(withoutComments(text));
/** step -> the workflow file that is its switch and the sign that this file still does the work after a push itself. `deletes` = needs a proof that it is switched on. */
export const STEPS = Object.freeze({
  labels: { file: 'prompt-label-sync.yml', own: startsBy('pull_request') },
  previews: { file: 'pr-preview-cleanup.yml', own: (text) => !withoutComments(text).includes('github.event.pull_request.merged == true'), deletes: true },
  setup: { file: 'setup-check.yml', own: startsBy('push') },
  health: { file: 'pr-health.yml', own: startsBy('push') },
  map: { file: 'repomap.yml', own: startsBy('push') },
});

const DEPLOY_FILE = 'deploy-pages.yml';
/** A project that has left GitHub Pages may keep the old deploy-pages.yml (`sync` reports it, only a person deletes it). While it is switched on, its job does everything and the one of after-push.yml nothing. Only a file exactly as Teamwain wrote it counts (`recorded` = its entry in the manifest): in an edited one the job may never start, and twice is better than never. */
export const doneByDeploy = ({ workflowRef, deployText, recorded, states }) => String(workflowRef ?? '').split('@')[0].endsWith(`/${AFTER_PUSH_WORKFLOW}`) && runsAfterPush(deployText) && matchesRecorded(recorded, deployText) && states?.get(DEPLOY_FILE) === 'active';

/** Pure. `files` = file -> text (undefined = not there), `states` = Map file -> state of GitHub or null = unreadable. @returns {{ steps: string[], skipped: [string, string][] }} */
export function planAfterPush({ files, states }) {
  const steps = [];
  const skipped = [];
  for (const [name, { file, own, deletes }] of Object.entries(STEPS)) {
    const state = states?.get(file);
    const why = files[file] === undefined ? 'not installed'
      : own(files[file]) ? 'its own workflow starts after the push'
        : states === null ? (deletes ? 'GitHub did not say whether it is switched off' : null)
          : state === 'active' ? null : state === undefined ? 'GitHub does not know it' : `switched off (${state})`;
    if (why) skipped.push([name, why]); else steps.push(name);
  }
  return { steps, skipped };
}

const short = (e) => String(e?.message ?? e).split('\n')[0].slice(0, 160);
const recordOf = (root, path) => { try { return loadManifest(root).files[path]; } catch { return undefined; } };
const readOr = (path) => { try { return readFileSync(path, 'utf8'); } catch { return undefined; } };

export async function run({ env = process.env, call, out = console.log } = {}) {
  const root = env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || process.cwd();
  const repo = env.GITHUB_REPOSITORY;
  const files = Object.fromEntries(Object.values(STEPS).map(({ file }) => [file, readOr(join(root, '.github', 'workflows', file))]));
  let states = null;
  try {
    const api = call ?? ((gh) => (m, p) => gh.call(m, p))(ghClient({ token: env.GH_TOKEN, repo }));
    states = new Map((await readWorkflowStates(api, repo)).map((w) => [w.file, w.state]));
  } catch (e) { out(`::warning::after-push: which workflows are switched off could not be read (${short(e)}); no preview is removed this time`); }
  const twin = doneByDeploy({ workflowRef: env.GITHUB_WORKFLOW_REF, deployText: readOr(join(root, '.github', 'workflows', DEPLOY_FILE)), recorded: recordOf(root, `.github/workflows/${DEPLOY_FILE}`), states });
  const { steps, skipped } = twin ? { steps: [], skipped: Object.keys(STEPS).map((s) => [s, `the older ${DEPLOY_FILE} does it; delete that file when the project no longer uses GitHub Pages`]) } : planAfterPush({ files, states });
  const lines = [...steps.map((s) => `- ${s}: runs`), ...skipped.map(([s, why]) => `- ${s}: skipped, ${why}`)];
  for (const l of lines) out(l);
  summaryTo(env)(`### teamwain after a push\n\n${lines.join('\n')}\n`);
  outputsTo(env)({ steps: ` ${steps.join(' ')} ` });
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run().then((c) => { process.exitCode = c; }, (e) => { console.error(`::error::after-push-plan: ${short(e)}`); process.exitCode = 2; });
