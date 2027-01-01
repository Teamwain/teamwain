#!/usr/bin/env node
// scripts/workflows/profile-gate.mjs - the task `profile-gate` (T14d, issue #318): the first job of a profile workflow asks "is this workflow for the profile of the project?".
//   node scripts/workflows/profile-gate.mjs --for=<id>[,<id>...]
// Reads teamwain.config.json of the project root (the job checks out ONLY that file, from the default branch: a PR cannot switch a profile job on for itself)
// and writes `on=true|false` and `profile=<id>` to GITHUB_OUTPUT. Both answers exit 0: a run out of the profile is green, its jobs are skipped.
// Exit 2 = bad --for (a typo must fail loudly, never switch a workflow off for good); exit 1 = the config cannot be read (never guessed as "off").
// Logs stay English (developer output); nothing the config holds is echoed except the validated profile ID.
import { pathToFileURL } from 'node:url';
import { loadProjectConfig, projectRoot } from '#core/config/index.mjs';
import { setOutputs } from '#core/github/cli.mjs';
import { GATE_OUTPUT, gateDecision, parseForList } from '#core/profiles/gate.mjs';

/** `--for=a,b` -> `'a,b'`; any other argument is an error. */
function forArg(argv) {
  let value;
  for (const a of argv) {
    if (a.startsWith('--for=') && value === undefined) value = a.slice('--for='.length);
    else return { error: `unexpected argument ${JSON.stringify(String(a).slice(0, 40))}` };
  }
  return value === undefined ? { error: '--for=<profile>[,<profile>...] is required' } : { value };
}

export function main(argv = process.argv.slice(2), { env = process.env, load = loadProjectConfig, out = console.log, err = console.error, output = setOutputs } = {}) {
  const a = forArg(argv);
  if (a.error) { err(`profile-gate: ${a.error}`); return 2; }
  const list = parseForList(a.value);
  if (!list.ok) { err(`profile-gate: ${list.reason}`); return 2; }
  let config;
  try { config = load(projectRoot(env)); } catch (e) { err(`profile-gate: the config cannot be read: ${String(e?.message ?? e).split('\n')[0].slice(0, 200)}`); return 1; }
  const d = gateDecision(config, list.ids);
  output({ [GATE_OUTPUT]: String(d.on), profile: d.profile });
  out(d.on ? `profile-gate: profile ${d.profile} is in [${list.ids.join(', ')}] - the jobs run` : `profile-gate: profile ${d.profile} is not in [${list.ids.join(', ')}] - the jobs are skipped, the run stays green`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
