#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/admin-notify.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// AG-C upstream: the summary of a run of the admin / new-function deploy workflow, to the notify channel and to the run summary. `NOTIFY_LABEL` changes the heading, `APPROVAL_COMMAND`
// names the manual approval line. The inputs come only from the environment (the workflow passes them through `env:`, never through `${{ }}` in `run`).
// Generalised: the message goes through the `notify` ADAPTER of the project config (adapters.notify; the adapter redacts credentials), not through a fixed channel; without the credentials the adapter
// only reports `sent: false` and the job does not fail. The run summary gets the detail (the job icons).
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadCliContext } from '../lib/cli-support.mjs';
import { loadNotify, makeNotify } from '#core/train/cli/common.mjs';

const RESULT_ICON = { success: '✅', failure: '❌', cancelled: '⏹️', skipped: '⏭️' };
const icon = (r) => RESULT_ICON[r] ?? '❔';
const clean = (s, max = 400) => String(s ?? '').replace(/[^\p{L}\p{N}_,.:/#@ -]/gu, '').slice(0, max);

/**
 * The message in the TG-1 shape (verdict on the first line, one action per 🟡 / 🔴 line, a ✅ without an action is quiet, the job icons only in the run summary `detail`, the run link last).
 * Pure function -> { text, detail }.
 */
export function adminParts(env) {
  const dry = env.DRY_RUN === 'true';
  const deployed = clean(env.DEPLOYED);
  const functions = clean(env.FUNCTIONS, 200) || '?';
  const label = clean(env.NOTIFY_LABEL, 40) || 'admin deploy';
  const command = clean(env.APPROVAL_COMMAND, 120) || `deploy-admin ${clean(env.TARGET_DATE, 10) || 'RRRR-MM-DD'}`;
  const detail = [
    `${label} ${dry ? 'DRY-RUN' : 'NASAZENÍ'} — functions: ${functions}`,
    // IAM-PREFLIGHT-1 (#603 upstream): "oprávnění" only for workflows that have the check (PREFLIGHT_RESULT is passed); otherwise a "❔" would appear
    [
      `${icon(env.GUARD_RESULT)} kontrola vstupů`,
      ...(env.PREFLIGHT_RESULT ? [`${icon(env.PREFLIGHT_RESULT)} oprávnění`] : []),
      `${icon(env.APPROVAL_RESULT)} schválení${dry ? ' (dry-run ho nechce)' : ''}`,
      `${icon(env.DEPLOY_RESULT)} deploy`, `${icon(env.SMOKE_RESULT)} HTTP smoke`, `${icon(env.RECORDS_RESULT)} otisky`,
    ].join(' · '),
    ...(deployed ? [`Nasazeno a potvrzeno smoke: ${deployed}`] : []),
  ].join('\n');
  const lines = [];
  if (env.GUARD_RESULT !== 'success') lines.push(`🔴 ${label} ${dry ? 'dry-run' : 'nasazení'} se nespustilo — kontrola vstupů selhala → podívejte se do běhu, co nesedí, a opravte to`);
  // IAM-PREFLIGHT-1 (#603 upstream): a missing permission has its own verdict BEFORE the dry run (otherwise the dry run would say ✅) and before the general "nothing deployed"
  else if (env.PREFLIGHT_RESULT === 'failure') lines.push(`🔴 ${label} — chybí oprávnění, schválení se nespotřebovalo, nic se nenasazovalo → doplňte oprávnění, výpis je v kroku iam-preflight`);
  else if (dry) lines.push(`✅ ${label} dry-run hotový — ${functions}, nic se nenasadilo`);
  // #1084 upstream (point 8): the new-function workflow passes RETRY_HINT (a re-run is forbidden, the next step is a new run); other workflows unchanged.
  else if (env.APPROVAL_RESULT === 'failure') lines.push(`🟡 ${label} čeká na schválení → pošlete /schvaluji ${command} ${clean(env.RETRY_HINT, 80) || 'a spusťte znovu'}`);
  else if (env.DEPLOY_RESULT === 'failure') lines.push(`🔴 ${label} deploy skončil chybou, co se stihlo má otisky v PR → podívejte se do běhu, co spadlo, a nechte to opravit, zbytek nasadí další běh`);
  else if (env.SMOKE_RESULT === 'failure') lines.push(`🔴 ${label} nasazeno, ale HTTP smoke selhal → otevřete appku, jestli funguje, a nechte to opravit`);
  else if (env.DEPLOY_RESULT === 'success' && deployed) lines.push(`✅ ${label} nasazeno a potvrzeno smoke — ${deployed}`);
  else lines.push(`🔴 ${label} nic nenasadil nebo to nepotvrdil smoke → podívejte se do běhu, co se stalo, a nechte to opravit`);
  if (env.RUN_URL) lines.push(clean(env.RUN_URL, 200));
  return { text: lines.join('\n'), detail };
}

/** Only the message text (see adminParts). */
export const adminMessage = (env) => adminParts(env).text;

/** @returns the exit code (always 0 unless the config is broken: a notification is information, a failed send never fails the job). `deps.notify` replaces the adapter (tests). */
export async function main(argv, { env = {}, deps = {}, stdout = console.log, stderr = console.error } = {}) {
  try {
    const { text, detail } = adminParts(env);
    stdout(text);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${clean(env.NOTIFY_LABEL, 40) || 'admin deploy'}\n${detail}\n`);
    const { config } = deps.notify ? { config: null } : loadCliContext(argv);
    const notify = makeNotify(await loadNotify(config, deps), { log: stdout });
    await notify(text, { level: 'info' });
    return 0;
  } catch (e) {
    stderr(`admin-notify: ${String(e?.message ?? e).split('\n')[0].slice(0, 200)}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), { env: process.env });
}
