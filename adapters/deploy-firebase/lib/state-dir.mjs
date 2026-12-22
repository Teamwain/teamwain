// The directory of the step states (lib/deploy-state.mjs) for the CLIs that write or read them (scheduler-check, new-fn-deploy): `--state-dir <dir>` or `<tmpdir>/<repo name>-deploy-state`.
// New in the teamwain port: upstream had one fixed directory name; here it is named after the project (the repo of the config) so two projects on one runner never share a state.
import { isAbsolute } from 'node:path';
import { defaultStateDir } from './deploy-state.mjs';
import { CliUsageError, valueOf } from './cli-support.mjs';

/** @returns the absolute state directory; throws CliUsageError on an odd value */
export function stateDirOf(argv, config) {
  const given = valueOf(argv, 'state-dir');
  if (given === null) throw new CliUsageError('--state-dir needs a value');
  if (given !== undefined) {
    if (!isAbsolute(given) || given.split('/').includes('..')) throw new CliUsageError('--state-dir must be an absolute path without ".."');
    return given;
  }
  const repo = String(config?.project?.repo ?? '').split('/').pop();
  try { return defaultStateDir(repo); } catch (e) { throw new CliUsageError(e.message); }
}
