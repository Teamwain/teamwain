// The process runner of the CLIs that start `firebase deploy` and the smoke / scheduler commands (new-fn-deploy): argv only, NO shell, inherited output, the child gets the parent environment plus `env`.
// Lives in host/ (processes), not in lib/ or bin/: the CLI modules get a `runCmd` injected and never start a process themselves (tests run with a fake one).
import { spawnSync } from 'node:child_process';

/** @returns `runCmd({ cmd, args, env }) -> null (ok) | { msg, rc }` - `cmd` 'node' runs the current node binary */
export function makeRunCmd({ cwd, env = process.env, log = console.log } = {}) {
  return ({ cmd, args, env: extra }) => {
    log(`$ ${cmd} ${args.join(' ')}`);
    const p = spawnSync(cmd === 'node' ? process.execPath : cmd, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'], env: { ...env, ...(extra ?? {}) } });
    return p.error ? { msg: p.error.message, rc: -1 } : p.status !== 0 ? { msg: `exit ${p.status}`, rc: p.status } : null;
  };
}
