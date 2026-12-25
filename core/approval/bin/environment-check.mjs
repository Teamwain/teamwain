#!/usr/bin/env node
// CLI of the job `environment-check` (teamwain-lib-deploy-*.yml, T94q #1008): exit 0 only when the approval environment of a real deploy exists, has required reviewers and accepts only the default branch.
//   GH_TOKEN=… APPROVAL_ENVIRONMENT=rules-deploy DEFAULT_BRANCH=main node core/approval/bin/environment-check.mjs --for rules
// Nothing is written to GitHub. The only project data is the language of the texts (the config on the default branch, read through the API: the job has no checkout). Logic: core/approval/environment.mjs.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CONFIG_FILE } from '#core/config/index.mjs';
import { DEFAULT_LANGUAGE, pickLanguage, translator } from '#core/i18n/index.mjs';
import { clientOf, parseArgs, runBin, summaryTo } from '#core/train/cli/common.mjs';
import { makeRefReader } from '#core/train/cli/context.mjs';
import { checkApprovalEnvironment } from '../environment.mjs';

/** How a person gets the same thing done by hand, outside the workflow: the input `--for` -> a text. */
const BY_HAND = Object.freeze({
  rules: 'approval.environment.byHand.deploy', 'new-fn': 'approval.environment.byHand.deploy', 'admin-fn': 'approval.environment.byHand.deploy', command: 'approval.environment.byHand.deploy',
  'hosting-rollback': 'approval.environment.byHand.rollback', 'manual-gate': 'approval.environment.byHand.gate',
});

/** The language of the project; a config that cannot be read = English. */
async function languageOf(gh, branch) {
  try { return pickLanguage({ config: JSON.parse(await makeRefReader(gh, branch)(CONFIG_FILE)) }); } catch { return DEFAULT_LANGUAGE; }
}

/** `repository.private` of the event of the run; null = not known. */
function isPrivate(env) {
  try { return JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')).repository.private ?? null; } catch { return null; }
}

/** What the person reads when the run is refused: what is wrong, how to repair it, and that nothing happened. `repoPrivate` = null when it is not known. */
export function refusal(r, { name, branch, repoPrivate = null, what = '', tr }) {
  const parts = [];
  if (r.code === 'missing' || r.code === 'noReviewers') {
    parts.push(tr(r.code === 'missing' ? 'approval.environment.missing' : 'approval.environment.noReviewers', { name, branch }));
    // The plans: on Free, Pro and Team required reviewers exist only in public repositories (read 23. 12. 2026; Enterprise for private ones follows from it, the page does not list the plans that do offer them):
    // https://docs.github.com/actions/deployment/targeting-different-environments/using-environments-for-deployment
    if (repoPrivate !== false) parts.push(tr('approval.environment.private'), tr(BY_HAND[what] ?? 'approval.environment.byHand.deploy'));
  } else if (r.code === 'branch') parts.push(tr('approval.environment.branch', { name, branch }));
  else {
    // An old caller file does not grant `actions: read`: the library must not ask for it (GitHub would refuse to start even the dry run), so the missing right is explained here.
    parts.push(tr('approval.environment.unreadable', { name, status: typeof r.status === 'number' ? `HTTP ${r.status}` : r.status }), tr(r.status === 401 || r.status === 403 ? 'approval.environment.sync' : 'approval.environment.again'));
  }
  return [...parts, tr('approval.environment.nothingDone')].join(' ');
}

export async function main({ argv = [], env, deps = {} }) {
  const name = env.APPROVAL_ENVIRONMENT ?? '';
  const branch = env.DEFAULT_BRANCH ?? '';
  const gh = clientOf(deps, env);
  const summary = summaryTo(env);
  const r = await checkApprovalEnvironment(gh, { name, defaultBranch: branch, actor: env.GITHUB_TRIGGERING_ACTOR || env.GITHUB_ACTOR });
  const tr = translator(await languageOf(gh, branch));
  if (!r.ok) {
    const text = refusal(r, { name, branch, repoPrivate: isPrivate(env), what: parseArgs(argv).opt('--for', ''), tr });
    console.log(`::error::${text}`);
    summary(text);
    return 1;
  }
  console.log(tr('approval.environment.ok', { name, branch }));
  const warnings = [...(r.selfApproval ? ['approval.environment.selfApproval'] : []), ...(r.adminsBypass ? ['approval.environment.adminsBypass'] : [])];
  for (const key of warnings) { const text = tr(key, { name }); console.log(`::warning::${text}`); summary(`- ${text}`); }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runBin('environment-check', main);
