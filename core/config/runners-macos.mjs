// core/config/runners-macos.mjs — `runners.macos` (T14i2, #356): the runner of the job `ios` (app-build.yml, profile ios-swift). One source of the default label
// and of the rendering, shared by the workflow filler and the doctor.
import { HOSTED_LABEL } from '#core/runners/hosted-allowlist.mjs';

/** The label the job `ios` used before the key existed (a GitHub-hosted macOS image). */
export const DEFAULT_MACOS_RUNNER = 'macos-15';

/** The value of `runners.macos` (a label or a label list); a missing key = the default. */
export const macosRunner = (config) => config?.runners?.macos ?? DEFAULT_MACOS_RUNNER;

/**
 * What `__RUNS_ON_MACOS__` becomes. The default and any plain label stay a bare YAML scalar (so the default rendering is byte-identical to the former literal
 * `runs-on: macos-15`); a list or a label with other characters is JSON (valid YAML flow, never free text).
 */
export function macosRunsOn(runner) {
  return typeof runner === 'string' && /^[A-Za-z0-9._-]+$/.test(runner) ? runner : JSON.stringify(runner);
}

/** `true` when the runner is a GitHub-hosted label (minutes of GitHub; a private repository pays them), `false` for a self-hosted one. */
export const isHostedMacos = (runner) => [].concat(runner ?? []).length > 0 && [].concat(runner).every((l) => HOSTED_LABEL.test(String(l)));

/** Problems of `runners.macos` the minimal schema validator cannot express (an empty list; the validator ignores `minItems`). Empty = fine or not set. */
export function macosRunnerProblems(runners) {
  const v = runners?.macos;
  if (v === undefined) return [];
  if (Array.isArray(v) && v.length === 0) return ['runners.macos: must not be an empty list (leave the key out for the default)'];
  return [];
}
