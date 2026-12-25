// Ported from <upstream> scripts/lib/gateMode.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md); the `--run-as` part lives in ./run-as.mjs (T4d).
// Gate mode of the runner: `local-checks --full --gate --root <checkout of the PR>` (DLUH-163, #1287).
//
// WHY: the merge gate used to run `check:full` and `--verify-stamp` from the tree of the PR - a PR that changed the check list or the runner got exit 0
// without any check. In gate mode the config AND the check list come from a TRUSTED copy of the project (default branch, `trusted-project`), PR code only
// runs as the individual checks of that list inside `--root`. Generalisation: upstream has the list in the runner (master copy), teamwain has it in the
// project's checks file (`files.localChecks`), so the trusted copy of the project data takes the place of the master copy of the runner.
// POUCENI(#1287): in gate mode stamps are neither read nor written (the PR tree is writable by PR code) and the check subprocess gets no GitHub Actions
// command files (GITHUB_ENV ...) nor runtime service URLs. Test: core/checks/__tests__/trusted-gate.test.mjs.
//
// `--run-as=<user>` (every check under another uid via sudo, upstream DLUH-163B / #1288), ported in T4d (docs/rozhodnuti/T4d-bezpecnost-brany.md): parseGateArgs returns
// `runAs`; the probe and the spawn wrapper are in ./run-as.mjs. Without `--run-as` the result keeps the old shape `{ gate, root }`.
import { existsSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { parseRunAs } from './run-as.mjs';

/** Switches that do not combine with `--gate` (area selection, stamp check, listing). */
export const GATE_CONFLICTS = ['--areas', '--verify-stamp', '--list'];

/**
 * Variables the gate step removes already in the shell (`shell: /usr/bin/env -u ... bash ...`): an earlier step could set them through GITHUB_ENV and run code
 * outside the trusted copy (BASH_ENV / ENV before the step script, NODE_OPTIONS `--require` / `--import`, LD_PRELOAD / LD_LIBRARY_PATH in every process).
 * One list: the action `gate-run` must have exactly this list in its `shell:` (test) and it is part of GATE_STRIPPED_ENV.
 */
export const GATE_SHELL_UNSET = ['BASH_ENV', 'ENV', 'NODE_OPTIONS', 'LD_PRELOAD', 'LD_LIBRARY_PATH'];

/**
 * Variables the check subprocess does not get in gate mode: GitHub Actions command files (a write changes the environment, PATH, outputs and summary of
 * later steps), runtime service URLs (cache, artifacts, OIDC) and GATE_SHELL_UNSET. Defence in depth - under the same uid the files can be found; the full
 * solution is another uid. Tokens (`*_TOKEN`) are removed by checkEnv(). The heap NODE_OPTIONS of a check is added by mergeEnv() after gateEnv(), so it stays.
 */
export const GATE_STRIPPED_ENV = [
  ...GATE_SHELL_UNSET,
  'GITHUB_ENV',
  'GITHUB_PATH',
  'GITHUB_OUTPUT',
  'GITHUB_STATE',
  'GITHUB_STEP_SUMMARY',
  'ACTIONS_RUNTIME_URL',
  'ACTIONS_RESULTS_URL',
  'ACTIONS_CACHE_URL',
  'ACTIONS_ID_TOKEN_REQUEST_URL',
];

const strippedKey = (k) => GATE_STRIPPED_ENV.includes(k) || /^ACTIONS_[A-Z0-9_]*_URL$/.test(k);

/** Copy of `env` without GATE_STRIPPED_ENV (and any `ACTIONS_*_URL`). The input is not mutated. */
export function gateEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (!strippedKey(k)) out[k] = v;
  return out;
}

const matches = (a, flag) => a === flag || a.startsWith(`${flag}=`);

/**
 * `--gate` and `--root=<path>` / `--root <path>`. Returns `{ gate: false, root: null }` (run as before) or `{ gate: true, root }`.
 * Throws (the caller exits 2): `--root` without `--gate`; `--gate` without `--root`, with a relative / missing path or with a switch from GATE_CONFLICTS;
 * `--run-as` without `--gate`, or an invalid user. The path never comes from the environment - only from the caller's argument.
 */
export function parseGateArgs(argv) {
  const gate = argv.includes('--gate');
  const i = argv.findIndex((a) => matches(a, '--root'));
  let root = null;
  if (i >= 0) {
    root = argv[i] === '--root' ? argv[i + 1] : argv[i].slice('--root='.length);
    if (!root || root.startsWith('--')) throw new Error('--root vyžaduje hodnotu: --root=<absolutní cesta ke checkoutu PR>');
  }
  const runAs = parseRunAs(argv);
  if (!gate) {
    if (i >= 0) throw new Error('--root jde jen s --gate');
    if (runAs !== null) throw new Error('--run-as jde jen s --gate');
    return { gate: false, root: null };
  }
  const conflict = GATE_CONFLICTS.find((f) => argv.some((a) => matches(a, f)));
  if (conflict) throw new Error(`--gate se nekombinuje s ${conflict}`);
  if (root === null) throw new Error('--gate vyžaduje --root=<absolutní cesta ke checkoutu PR>');
  if (!isAbsolute(root)) throw new Error(`--root musí být absolutní cesta (dostal jsem „${root}“)`);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`--root: adresář ${root} neexistuje`);
  return runAs === null ? { gate: true, root } : { gate: true, root, runAs };
}
