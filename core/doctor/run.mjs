// core/doctor/run.mjs — `teamwain doctor [--dir P] [--online] [--json]`: reads the project (and, with --online, GitHub by GET) and reports. Writes nothing, anywhere.
// Exit codes: 0 = no error (warnings are printed), 1 = at least one error, 2 = bad input / the project cannot be read at all.
import { ghClient } from '#core/github/gh.mjs';
import { checkApprovalEnvironments, checkDeployFirstRun, checkDeployIdentity, checkDeployPages, checkHosting, checkPagesDomainOnline, checkPagesOnline } from './checks-deploy.mjs';
import { defaultResolver } from '#adapters/deploy-pages/lib/domain.mjs';
import { checkDrift, checkOwnFiles, checkPlaceholders, checkReadable, checkRunnersCost, checkSecretNames } from './checks-config.mjs';
import { checkAiStart } from './checks-ai-start.mjs';
import { checkDispatchMode } from './checks-dispatch.mjs';
import { checkDispatchData } from './checks-dispatch-data.mjs';
import { checkSchedWorker } from './checks-sched.mjs';
import { checkTrainCrons } from './checks-train-crons.mjs';
import { checkDeployNames } from './checks-deploy-names.mjs';
import { checkDeployCommand } from './checks-deploy-command.mjs';
import { checkGate } from './checks-gate.mjs';
import { checkRunners } from './checks-runners.mjs';
import { checkRepoRef } from './checks-repo-ref.mjs';
import { checkLibNames } from './checks-lib-names.mjs';
import { checkDependabot } from './checks-dependabot.mjs';
import { checkAddons } from './checks-addons.mjs';
import { checkComputerAddons, loadComputerAddons } from './checks-computer-addons.mjs';
import { checkAddedBlocks } from './checks-added-blocks.mjs';
import { checkAppProfile } from './checks-app-profile.mjs';
import { checkAppWalk } from './checks-app-walk.mjs';
import { checkBuildRecipe } from './checks-build-recipe.mjs';
import { checkReleaseTimer } from './checks-timer.mjs';
import { checkSecretRotation } from './checks-secrets.mjs';
import { checkModelEol } from './checks-models.mjs';
import { checkNotifyWebhook } from './checks-notify.mjs';
import { checkEvents } from './checks-events.mjs';
import { checkEventsProvider } from './checks-events-provider.mjs';
import { checkBuild, loadBuildDiagnose } from './checks-build.mjs';
import { checkMobileRelease } from './checks-mobile.mjs';
import { checkTakeoverCompare } from './checks-takeover-compare.mjs';
import { checkTakeoverApprovals } from './checks-takeover-approvals.mjs';
import { checkBackendSupabase, checkBackendSupabaseOnline, loadBackendFacts } from './checks-backend-supabase.mjs';
import { checkEndpointOnline } from './checks-endpoint.mjs';
import { checkSessionsAgentCli, checkSessionsCodex, checkSessionsCopilot, checkSessionsRoutines } from './checks-sessions.mjs';
import { runChecklist } from './checklist.mjs';
import { checkAccounts } from './checks-accounts.mjs';
import { checkSessionBots } from './checks-session-bots.mjs';
import { checkReviewerBAccount } from './checks-reviewer-b.mjs';
import { checkSecondReview } from './checks-second-review.mjs';
import { checkAfterMerge, checkEndpoints, checkPins, checkPinsNotVerified, checkPreinstall, checkSelfCheck, checkTapFiles, checkTeamwainPlacement } from './checks-train.mjs';
import { checkApplies, checkTakeover } from './checks-takeover.mjs';
import { DEFAULT_LANGUAGE, isLanguage, translator } from '#core/i18n/index.mjs';
import { takeoverLostText } from '#core/init/takeover-state.mjs';
import { collectFacts } from './facts.mjs';
import { ERROR, INFO, WARN, error, hasErrors, runChecks } from './finding.mjs';
import { trOf } from './msg.mjs';
import { onlineChecks, readOnly } from './online.mjs';
import { gcpOnlineChecks } from './online-gcp.mjs';

/** Offline checks: id -> function. Order = order of the report. */
export const CHECKS = [
  ['readable', checkReadable], ['secret-rotation', checkSecretRotation], ['model-eol', checkModelEol],
  ['gate', checkGate], ['runners', checkRunners], ['runners-cost', checkRunnersCost], ['added-blocks', checkAddedBlocks], ['repo-ref', checkRepoRef], ['lib-names', checkLibNames], ['dependabot', checkDependabot], ['app-profile', checkAppProfile], ['app-walk', checkAppWalk], ['build-recipe', checkBuildRecipe], ['addons', checkAddons], ['computer-addons', checkComputerAddons], ['release-timer', checkReleaseTimer], ['dispatch-mode', checkDispatchMode], ['ai-start', checkAiStart], ['dispatch-data', checkDispatchData], ['sched-worker', checkSchedWorker], ['train-crons', checkTrainCrons], ['tap-files', checkTapFiles], ['after-merge', checkAfterMerge], ['teamwain-outside-root', checkTeamwainPlacement], ['teamwain-pin', checkPins], ['teamwain-pin-offline', checkPinsNotVerified],
  ['endpoints-applicable', checkEndpoints], ['hardcoded-paths', checkSelfCheck], ['preinstall-dir', checkPreinstall],
  ['deploy-wif', checkDeployIdentity], ['deploy-names', checkDeployNames], ['deploy-command', checkDeployCommand], ['deploy-pages', checkDeployPages], ['deploy-first-run', checkDeployFirstRun], ['hosting', checkHosting], ['approval-environment', checkApprovalEnvironments],
  ['sessions-codex', checkSessionsCodex], ['sessions-routines', checkSessionsRoutines], ['sessions-agent-cli', checkSessionsAgentCli], ['sessions-copilot', checkSessionsCopilot], ['sessions-accounts', checkAccounts], ['events-provider', checkEventsProvider], ['session-bots', checkSessionBots], ['reviewer-b-account', checkReviewerBAccount], ['second-review', checkSecondReview], ['notify-webhook', checkNotifyWebhook], ['events', checkEvents], ['build', checkBuild], ['mobile-release', checkMobileRelease], ['backend-supabase', checkBackendSupabase], ['secret-names', checkSecretNames], ['placeholders', checkPlaceholders], ['templates-drift', checkDrift], ['own-files', checkOwnFiles], ['takeover', checkTakeover], ['takeover-compare', checkTakeoverCompare], ['takeover-approvals', checkTakeoverApprovals],
];

/** Text report: one line per finding, a summary line last. */
export function formatText(findings, tr = trOf()) {
  const e = findings.filter((f) => f.level === ERROR).length;
  const w = findings.filter((f) => f.level === WARN).length;
  const prefix = { [ERROR]: '✗ error', [WARN]: '! warn ', [INFO]: 'i info ' };
  const lines = findings.map((f) => `${prefix[f.level] ?? prefix[WARN]} [${f.id}] ${f.message}`);
  lines.push(tr(e + w === 0 ? 'doctor.run.summaryClean' : 'doctor.run.summary', { errors: e, warnings: w }));
  return lines;
}

/**
 * @param {{ dir: string, online?: boolean, json?: boolean, env?: object, client?: object, ref?: string, gcp?: object, fetchImpl?: Function, now?: Date, resolver?: object }} o  `resolver` (T18c) = the DNS resolver of the custom-domain check (default node:dns; tests inject a fake), `client` = a GitHub client, `gcp` = a read-only Google Cloud client { project, region, getJson, readPost } (tests inject fakes)
 * @returns {Promise<{ code: number, lines: string[], findings?: object[] }>} (`findings` T9c: the structured result, for callers such as the setup wizard)
 */
export async function runDoctor({ dir, online = false, checklist = false, json = false, env = process.env, client, ref, gcp, fetchImpl = globalThis.fetch, now, resolver }) {
  let facts;
  try { facts = collectFacts(dir, { ref, ...(now ? { now } : {}) }); } catch (e) { return { code: 2, lines: [e.message] }; }
  // T7e: the language of the messages = project.language. A config WITHOUT it keeps what doctor always printed (en) — unlike pickLanguage, which would give such a config `cs`: the
  // doctor catalog `cs` is new, so "unset = unchanged output" (acceptance of #193) means en here. Decision for Chat: docs/rozhodnuti/T7-jazyky.md §6.
  const configured = facts.config?.project?.language;
  facts.lang = isLanguage(configured) ? configured : DEFAULT_LANGUAGE;
  facts.tr = translator(facts.lang);
  if (facts.takeoverLost) return { code: 2, lines: [takeoverLostText(facts.lang, 'lost')] }; // T94j: without the section every advice below would be wrong
  facts.buildDiagnose = await loadBuildDiagnose(facts.config, undefined, facts.tr); // T5e: the adapter's own offline check (the checks themselves stay pure)
  facts.backend = loadBackendFacts(facts.root, facts.config); // T14g7: what the Supabase template left on disk (web-auth only; null otherwise)
  facts.computerAddons = loadComputerAddons({ root: facts.root, env }); // T88n: skills in the home folder and in the project
  facts.env = env; // names of variables are checked against THIS environment (values are never printed)
  const findings = runChecks(facts.config ? CHECKS.filter(([id]) => checkApplies(facts.config, id)) : CHECKS.slice(0, 1), facts);
  if (facts.config && online) {
    const deploys = checkApplies(facts.config, 'online-deploy');
    if (checkApplies(facts.config, 'online-dispatch')) findings.push(...await checkEndpointOnline(facts, { fetchImpl })); // T76a: GET <endpoint>/models (a network call: only with --online), only for sessions-agent-cli auth "endpoint"
    const tokenEnv = facts.config.doctor?.tokenEnv ?? 'GH_TOKEN';
    let gh = client;
    if (!gh) {
      if (!env[tokenEnv]) return { code: 2, lines: [facts.tr('doctor.run.needsToken', { name: tokenEnv })] };
      try { gh = ghClient({ token: env[tokenEnv], repo: facts.config.project.repo }); } catch (e) { return { code: 2, lines: [e.message] }; }
    }
    findings.push(...await onlineChecks(facts, gh));
    if (deploys) try { findings.push(...await checkPagesOnline(readOnly(gh), facts)); findings.push(...await checkPagesDomainOnline(readOnly(gh), facts, { resolver: resolver ?? defaultResolver() })); } catch (e) { findings.push(error('online', facts.tr('doctor.online.partFailed', { reason: String(e?.message ?? e).split('\n')[0].slice(0, 160) }))); } // T10d
    if (deploys) try { findings.push(...await checkBackendSupabaseOnline(readOnly(gh), facts)); } catch (e) { findings.push(error('online', facts.tr('doctor.online.partFailed', { reason: String(e?.message ?? e).split('\n')[0].slice(0, 160) }))); } // T14g7: Supabase repository variables (wired here: online.mjs is outside the touches of #411)
    if (deploys) findings.push(...await gcpOnlineChecks(facts, { env, fetchImpl, gcp })); // T4g (#171): READ-ONLY Google Cloud checks (only for the Firebase adapter)
  }
  const code = hasErrors(findings) ? 1 : 0;
  let extra = [];
  if (checklist && online && facts.config && !json) extra = await runChecklist(facts, client ?? ghClient({ token: env[facts.config.doctor?.tokenEnv ?? 'GH_TOKEN'], repo: facts.config.project.repo })); // T9g: opt-in write of the checklist issue only
  if (json) return { code, lines: [JSON.stringify({ ok: code === 0, online, errors: findings.filter((f) => f.level === ERROR).length, warnings: findings.filter((f) => f.level === WARN).length, findings }, null, 2)] };
  return { code, lines: [...formatText(findings, facts.tr), ...extra], findings };
}
