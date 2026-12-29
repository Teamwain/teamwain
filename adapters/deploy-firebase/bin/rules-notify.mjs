#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/rules-notify.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// MK1-C upstream: the summary of a run of the rules deploy workflow, to the notify channel and to the run summary. The inputs come only from the environment (the workflow passes them through `env:`, never through `${{ }}` in `run`).
// Generalised: the message goes through the `notify` ADAPTER of the project config (adapters.notify; the adapter redacts credentials), not through a fixed channel; without the credentials the adapter only reports `sent: false` and the job
// does not fail. The approval is the GitHub environment of the workflow (no chat command): the wording names the environment step, not `/schvaluji`.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadCliContext } from '../lib/cli-support.mjs';
import { loadNotify, makeNotify } from '#core/train/cli/common.mjs';

const RESULT_ICON = { success: '✅', failure: '❌', cancelled: '⏹️', skipped: '⏭️' };
const icon = (r) => RESULT_ICON[r] ?? '❔';
const clean = (s, max = 100) => String(s ?? '').replace(/[^\p{L}\p{N}_,.:/#@ -]/gu, '').slice(0, max);
// What matches the default branch after the deploy (rules-drift --scope by `what`): only what was deployed and compared.
const LIVE_MATCHES = { 'firestore-rules': 'živá pravidla Firestore', 'firestore-indexes': 'živé indexy Firestore', 'storage-rules': 'živá pravidla Storage', all: 'živá pravidla Firestore, Storage a indexy' };
const EARLY = { GUARD_RESULT: 'kontrola vstupů', TEST_RESULT: 'testy', DIFF_RESULT: 'rozdíl živé vs hlavní větev' };

/**
 * The message in the TG-1 shape (verdict on the first line, one action per 🟡 / 🔴 line, a ✅ without an action is quiet, the job icons only in the run summary `detail`, the run link last).
 * Pure function -> { text, detail }.
 */
export function rulesParts(env) {
  const dry = env.DRY_RUN === 'true';
  const target = clean(env.TARGET, 40);
  const what = clean(env.WHAT) || '?';
  const detail = [
    `Pravidla ${dry ? 'DRY-RUN' : 'NASAZENÍ'} — ${what} (cíl ${target || '?'})`,
    `${icon(env.GUARD_RESULT)} kontrola vstupů · ${icon(env.TEST_RESULT)} testy · ${icon(env.DIFF_RESULT)} rozdíl živé vs hlavní větev${dry ? '' : ` · ${icon(env.APPROVAL_RESULT)} schválení prostředí · ${icon(env.DEPLOY_RESULT)} nasazení a kontrola`}`,
  ].join('\n');
  const failedEarly = Object.keys(EARLY).filter((k) => env[k] !== 'success');
  const lines = [];
  if (failedEarly.length) lines.push(`🔴 Pravidla ${dry ? 'dry-run' : 'nasazení'} ${what} se nespustila — ${failedEarly.map((k) => EARLY[k]).join(', ')} → podívejte se do běhu, co spadlo, a nechte to opravit`);
  else if (dry) lines.push(`🟡 Pravidla dry-run ${what} hotový, rozdíl je v souhrnu běhu → spusťte workflow znovu s dry_run=false (ostrý běh počká na schválení prostředí)`);
  else if (env.APPROVAL_RESULT === 'failure') lines.push(`🟡 Pravidla ${what} — schválení prostředí neprošlo → spusťte workflow znovu (nové schválení, nový běh)`);
  else if (env.APPROVAL_RESULT !== 'success') lines.push(`🔴 Pravidla ${what} — schválení nedoběhlo, ${env.APPROVAL_RESULT === 'cancelled' ? 'běh byl zrušen' : 'přeskočeno'} → spusťte workflow znovu (nové schválení, nový běh)`);
  else if (env.DEPLOY_RESULT === 'success') lines.push(`✅ Pravidla nasazena — ${what}; ${LIVE_MATCHES[what] ?? 'živý stav'} = hlavní větev`);
  else lines.push(`🔴 Pravidla ${what} — nasazení nebo kontrola po něm skončily chybou → podívejte se do běhu, co spadlo, a nechte to opravit, opakování chce nové schválení`);
  if (env.RUN_URL) lines.push(clean(env.RUN_URL, 200));
  return { text: lines.join('\n'), detail };
}

/** Only the message text (see rulesParts). */
export const rulesMessage = (env) => rulesParts(env).text;

/** @returns the exit code (always 0 unless the config is broken: a notification is information, a failed send never fails the job). `deps.notify` replaces the adapter (tests). */
export async function main(argv, { env = {}, deps = {}, stdout = console.log, stderr = console.error } = {}) {
  try {
    const { text, detail } = rulesParts(env);
    stdout(text);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### Pravidla\n${detail}\n`);
    const { config } = deps.notify ? { config: null } : loadCliContext(argv);
    const notify = makeNotify(await loadNotify(config, deps), { log: stdout });
    await notify(text, { level: 'info' });
    return 0;
  } catch (e) {
    stderr(`rules-notify: ${String(e?.message ?? e).split('\n')[0].slice(0, 200)}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), { env: process.env });
}
