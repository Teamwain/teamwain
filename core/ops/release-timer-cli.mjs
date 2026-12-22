#!/usr/bin/env node
// Entry point of the server timer units (<prefix>-release-captain / -window / -captain-event): `node release-timer-cli.mjs captain|window|captain-event [--test] [--print]`.
// Runs from the Dispatcher snapshot (TEAMWAIN_PROJECT_ROOT = the snapshot root: teamwain.config.json, the release-train data, adapters/). Messages go ONLY through the notify adapter.
import { pathToFileURL } from 'node:url';
import { loadProjectConfig, loadProjectFile } from '#core/config/index.mjs';
import { loadLoopAdapters } from '#core/dispatch/dispatcher-context.mjs';
import { notifyChannel } from '#core/dispatch/notify-channel.mjs';
import { timerValues } from './release-timer-config.mjs';
import { runTimer } from './release-timer.mjs';

/** The notify function of the timer: never throws, a missing adapter = nothing is sent. */
export async function timerNotify(config) {
  try {
    const { notify } = await loadLoopAdapters(config);
    const channel = notifyChannel(notify);
    return async (text, what, { silent } = {}) => (channel.ok ? channel.send(text, { silent }).catch((e) => ({ sent: false, error: e.message })) : { sent: false });
  } catch { return async () => ({ sent: false }); }
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  try {
    const project = loadProjectConfig();
    const values = timerValues(project);
    if (!values) { console.error('dispatch: servers.releaseTimer is not set in teamwain.config.json'); return 2; }
    const train = loadProjectFile('releaseTrain');
    return await runTimer({ argv, env, project, values, train, notify: argv.includes('--print') ? undefined : await timerNotify(project) });
  } catch (err) { console.error(`dispatch: ${err.message}`); return 2; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
