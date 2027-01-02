// T234 (#1511): `local-checks --gate --root=<PR checkout> --secrets-only` - what a change of documentation still has to pass: the secret scan and, when the project
// has it, the check of AI add-ons (an add-on may arrive as `.md`). Only Teamwain's own two tools are taken from the list, recognised by the script they run and not by
// their name: they only read files, so no code of the change runs and nothing has to be installed. The list comes from the default branch (`--gate`).
import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadProjectConfig } from '#core/config/index.mjs';
import { checksOf, loadChecksFile } from '../checks-file.mjs';
import { runList } from '../run.mjs';

export const SECRETS_ONLY_FLAG = '--secrets-only';
const toolPath = (name) => `{TEAMWAIN}/core/security/bin/${name}.mjs`;
const SECRET_SCAN = toolPath('secret-scan');
const TOOLS = [SECRET_SCAN, toolPath('ai-addon-guard')];

export const SCANNED = 'PR tests: class docs - only the scan for passwords and keys ran';
export const NOT_SCANNED = 'PR tests: class docs - passwords and keys were not looked for: the list of checks of this project has no `secret-scan`';

const runsTool = (check, tools) => check.argv[0] === 'node' && tools.includes(check.argv[1]);
/** Checks of the project that are one of the two tools, in the order of the list. */
export const secretChecks = (cfg) => checksOf(cfg, 'fast').filter((c) => runsTool(c, TOOLS));
export const hasSecretScan = (checks) => checks.some((c) => runsTool(c, [SECRET_SCAN]));

/** Exit code: 0 = clean or the project has no such check (said in one sentence), 1 = finding, 2 = the list cannot be read. `root` = trusted project data, `runRoot` = PR checkout. */
export async function runSecretsOnly({ root, runRoot, env = process.env }) {
  let checks = [];
  try {
    // A project without any list has no such check; a broken list is an error, never "no checks".
    if (existsSync(join(root, loadProjectConfig(root).files.localChecks))) checks = secretChecks(loadChecksFile(root));
  } catch (err) {
    console.error(`❌ ${err.message}`);
    return 2;
  }
  const failed = checks.length ? await runList(runRoot, checks, 'Kontroly tajemství') : 0;
  const text = hasSecretScan(checks) ? SCANNED : NOT_SCANNED;
  console.log(`\n${text}`);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${text}${failed ? ' and found a problem (see the log)' : ''}\n`);
  if (failed) console.error(`\n❌ ${failed} kontrol(a) selhala.`);
  return failed ? 1 : 0;
}
