// Runs the EAS CLI. `execFile` with an ARGUMENT ARRAY and `shell: false` (never a shell), a fixed allowlist of subcommands, a minimal environment, a timeout, ONE attempt.
// The token travels ONLY in the child's environment (EXPO_TOKEN), never in an argument. Never throws; output is returned raw to the caller, who redacts it.
import { execFile } from 'node:child_process';
import { ALLOWED_SUBCOMMANDS, CHILD_ENV_KEYS, DEFAULT_BIN, MAX_OUTPUT_BYTES } from './constants.mjs';

/** @returns {Promise<{ok: boolean, stdout: string, stderr: string, reason?: string}>} */
export function runEas({ args, token, tokenEnv, cwd, timeoutMs, bin = DEFAULT_BIN, parentEnv = process.env } = {}) {
  if (!Array.isArray(args) || args.length === 0 || !args.every((a) => typeof a === 'string' && !a.includes('\0'))) return Promise.resolve({ ok: false, stdout: '', stderr: '', reason: 'refused: arguments must be a list of strings' });
  if (!ALLOWED_SUBCOMMANDS.includes(args[0])) return Promise.resolve({ ok: false, stdout: '', stderr: '', reason: `refused: subcommand "${args[0].slice(0, 40)}" is not on the allowlist (${ALLOWED_SUBCOMMANDS.join(', ')})` });
  const env = {};
  for (const k of CHILD_ENV_KEYS) if (parentEnv?.[k] !== undefined) env[k] = parentEnv[k];
  env.CI = '1';
  env[tokenEnv] = token;
  return new Promise((resolveRun) => {
    try {
      execFile(bin, args, { shell: false, env, cwd, timeout: timeoutMs, maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true, encoding: 'utf8' }, (err, stdout, stderr) => {
        if (!err) return resolveRun({ ok: true, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
        const why = err.killed ? 'timeout' : typeof err.code === 'number' ? `exit code ${err.code}` : String(err.code ?? err.name ?? 'error');
        resolveRun({ ok: false, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), reason: `eas ${args[0]} failed (${why})` });
      });
    } catch (e) {
      resolveRun({ ok: false, stdout: '', stderr: '', reason: `eas could not be started (${e?.code ?? e?.name ?? 'error'})` });
    }
  });
}
