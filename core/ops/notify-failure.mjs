#!/usr/bin/env node
// Ported from <upstream> deploy/server/release-timer/notify-failure.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — a message when a unit failed
// (OnFailure=<prefix>-release-notify@%n.service). Port change: the message goes through the NOTIFY ADAPTER (no channel files / URLs here); the texts name the units of the configured prefix.
// Usage: node notify-failure.mjs <unit-name>. Exit 0 = sent, 1 = not sent (the reason in the journal, no secret).
import { hostname } from 'node:os';
import { pathToFileURL } from 'node:url';
import { loadProjectConfig } from '#core/config/index.mjs';
import { timerNotify } from './release-timer-cli.mjs';
import { timerValues } from './release-timer-config.mjs';

/** The unit name goes into the message text: only characters of a systemd unit name. */
export const cleanUnit = (raw) => String(raw ?? '').replace(/[^A-Za-z0-9@:._\\-]/g, '').slice(0, 100) || 'unknown unit';
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** @returns {string} the text for one failed unit. The Dispatcher and the control runner are NOT the window timer: a text for the window would mislead (incident of 3 Dec upstream, POUCENI(#2106)). */
export function failureText(unitRaw, { prefix, host = hostname() } = {}) {
  const unit = cleanUnit(unitRaw);
  const p = esc(prefix);
  const dispatch = new RegExp(`^${p}-dispatch(-bot|-update|-usage)?(\\.service)?$`).exec(unit);
  const dispatchText = {
    '': [`🚨 The Dispatcher is not running (${unit}, ${host}) — the queue gets no work (Implementers, Reviewers, Repairer).`, `Check: journalctl -u ${prefix}-dispatch.service -n 40 (usually a tick timeout). Remedy: deploy/server/dispatcher/README.md.`],
    '-bot': [`🚨 The bot does not answer (${unit}, ${host}) — the commands do not work, the Dispatcher queue keeps running.`, `Check: journalctl -u ${prefix}-dispatch-bot.service -n 40 (bot token? network?). Remedy: deploy/server/dispatcher/README.md.`],
    '-update': [`🚨 The Dispatcher update failed (${unit}, ${host}) — the Dispatcher runs on an older snapshot of the default branch.`, `Check: journalctl -u ${prefix}-dispatch-update.service -n 40 (snapshot download? install.sh?). Remedy: deploy/server/dispatcher/README.md.`],
    '-usage': [`🚨 The usage probe failed (${unit}, ${host}) — the token guard works with old data.`, `Check: journalctl -u ${prefix}-dispatch-usage.service -n 40. Remedy: deploy/server/dispatcher/README.md.`],
  };
  if (dispatch) return dispatchText[dispatch[1] ?? ''].join('\n');
  if (new RegExp(`^${p}-ctl-runner(\\.service)?$`).test(unit)) {
    return [`🚨 The control runner fell over — the train stands (${host}).`, `Check: journalctl -u ${prefix}-ctl-runner -n 30 (token expired? network? start-limit-hit?). Remedy: deploy/server/ctl-runner/README.md, "Operation check".`].join('\n');
  }
  return [`🚨 The server timer of the release train failed: ${unit} (${host}).`, `The window probably did not start. Check: journalctl -u ${unit.replace(new RegExp(`^${p}-release-notify@`), '')} -n 30`, 'Start it by hand: Actions → the captain / window workflow → Run workflow (source=manual, dry_run=false), or wait for the GitHub cron (backup, only when the timer is not enabled).'].join('\n');
}

export async function main(argv = process.argv.slice(2), { notify = null } = {}) {
  try {
    const project = loadProjectConfig();
    const values = timerValues(project);
    if (!values) { console.error('notify-failure: servers.releaseTimer is not set in teamwain.config.json'); return 1; }
    const send = notify ?? await timerNotify(project);
    const res = await send(failureText(argv[0], { prefix: values.unitPrefix }), 'failure');
    if (!res?.sent) { console.error(`notify-failure: not sent${res?.reason ? ` (${res.reason})` : ''}`); return 1; }
    console.log(`notify-failure: sent (${cleanUnit(argv[0])})`);
    return 0;
  } catch (err) { console.error(`notify-failure: ${String(err.message).slice(0, 200)}`); return 1; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
