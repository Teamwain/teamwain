// bin/commands/server.mjs — `teamwain server script --repo owner/name [...]` (T69c, #640): prints / writes the one-command runner installer script.
// Exit: 0 ok, 2 bad input. Nothing is installed or contacted; the human runs the script on the server.
import { writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderSimpleRunnerScript, validateOptions, DEFAULTS } from '#core/server/simple-runner.mjs';
import { parse } from './common.mjs';

export const USAGE = `teamwain server script [--repo owner/name] [--role ci|deploy] [--ci-user ${DEFAULTS.ciUser} (deploy only: the CI runner user it must differ from)] [--label ${DEFAULTS.label}] [--user ${DEFAULTS.user}] [--memory-max ${DEFAULTS.memoryMax}] [--cpu-weight ${DEFAULTS.cpuWeight}] [--runner-version ${DEFAULTS.runnerVersion}] --runner-sha256-x64 H --runner-sha256-arm64 H [--out FILE] [--dir P]`;
const OPTIONS = { repo: { type: 'string' }, role: { type: 'string' }, 'ci-user': { type: 'string' }, label: { type: 'string' }, user: { type: 'string' }, 'memory-max': { type: 'string' }, 'cpu-weight': { type: 'string' }, 'runner-version': { type: 'string' }, 'runner-sha256-x64': { type: 'string' }, 'runner-sha256-arm64': { type: 'string' }, out: { type: 'string' } };

/** `project.repo` of teamwain.config.json in `dir`, or undefined. */
function configRepo(dir) {
  try { return JSON.parse(readFileSync(resolve(dir, 'teamwain.config.json'), 'utf8'))?.project?.repo; } catch { return undefined; }
}

export async function main(argv, { env = process.env, write = (s) => console.log(s) } = {}) {
  const { values, positionals, error } = parse(argv, OPTIONS);
  if (error || positionals[0] !== 'script' || positionals.length > 1) { write(`${error ?? 'expected the sub-command: script'}\nusage: ${USAGE}`); return 2; }
  const dir = values.dir ?? env.TEAMWAIN_PROJECT_ROOT ?? '.';
  const input = {
    repo: values.repo ?? configRepo(dir), role: values.role, ciUser: values['ci-user'], label: values.label, user: values.user, memoryMax: values['memory-max'], cpuWeight: values['cpu-weight'],
    runnerVersion: values['runner-version'], sha256: { x64: values['runner-sha256-x64'], arm64: values['runner-sha256-arm64'] },
  };
  const { errors } = validateOptions(input);
  if (errors.length) { write(`${errors.join('\n')}\nusage: ${USAGE}`); return 2; }
  const script = renderSimpleRunnerScript(input);
  if (values.out) { writeFileSync(values.out, script, { mode: 0o755 }); chmodSync(values.out, 0o755); write(`written: ${values.out}`); } else write(script.trimEnd());
  return 0;
}
