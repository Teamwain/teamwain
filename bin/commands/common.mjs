// bin/commands/common.mjs — shared by the sub-commands that talk to GitHub or to the adapters: argument parsing, project root, client, token redaction.
// Thin on purpose: every decision lives in core/; a command only turns arguments into a call and the result into an exit code.
import { parseArgs } from 'node:util';
import { redactSecrets } from '#core/redact/index.mjs';
import { resolve } from 'node:path';
import { loadProjectConfig, projectRoot } from '#core/config/index.mjs';
import { ghClient } from '#core/github/gh.mjs';

/** `{ values, positionals }` or `{ error }` (strict: an unknown option is an error, never ignored). */
export function parse(argv, options) {
  try { return parseArgs({ args: argv, options: { dir: { type: 'string' }, ...options }, allowPositionals: true, strict: true }); } catch (e) { return { error: e.message }; }
}

/** `--dir`, else TEAMWAIN_PROJECT_ROOT / GITHUB_WORKSPACE / cwd (the routines pass the root through the environment). */
export const rootOf = (values, env) => (values.dir ? resolve(values.dir) : projectRoot(env));

/** Config of the project at `root`. */
export const configOf = (root) => loadProjectConfig(root);

/** A positive integer from a CLI word, or `null`. */
export const prNumber = (s) => (/^[1-9][0-9]{0,8}$/.test(String(s ?? '')) ? Number(s) : null);

/** The real client (`deps.gh` wins: tests inject a fake and nothing opens a socket). */
export const clientOf = (deps, env, repo) => deps.gh ?? ghClient({ token: env.GH_TOKEN, repo });

/** Message without anything that looks like a token, one line. */
export const redact = (e) => redactSecrets(String(e?.message ?? e), { marker: '[redacted]' }).split('\n')[0].slice(0, 200);
