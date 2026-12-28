#!/usr/bin/env node
// core/gate/bin/slop-guard.mjs - T21a (#409): the slop guard as a check of the gate (and of CI). Logic: core/checks/slop-guard.mjs, config: core/config/slop.mjs.
//   node core/gate/bin/slop-guard.mjs [--config <file>] [--base <ref>] [--root <dir>] [--language en|cs|de]
// Add it to the checks file of the project (deploy/local-checks.json), kind "fast":
//   { "name": "slop-guard", "kind": "fast", "argv": ["node", "{TEAMWAIN}/core/gate/bin/slop-guard.mjs"] }
// The scanned tree = the project root (in the gate the PR tree); the config comes from the TRUSTED copy (TEAMWAIN_TRUSTED_ROOT), never from the PR tree.
// The PR description for `slop-ok:` comes from the environment variable SLOP_PR_BODY (never from argv). Exit: 0 ok, 1 problems found, 2 tool / config error.
import { resolve } from 'node:path';
import { parseArgs } from '#core/github/cli.mjs';
import { loadProjectConfig, projectRoot, trustedDataRoot } from '#core/config/index.mjs';
import { loadSlopConfig } from '#core/config/slop.mjs';
import { runSlopGuard } from '#core/checks/slop-guard.mjs';
import { isLanguage, pickLanguage, t } from '#core/i18n/index.mjs';

const { opt } = parseArgs(process.argv.slice(2));
const root = resolve(opt('--root', '') || projectRoot());
const flag = opt('--language', '');
const configFile = opt('--config', '');

try {
  const dataRoot = trustedDataRoot(process.env, root);
  const config = loadSlopConfig({ file: configFile, dataRoot });
  // Language: --language, else project.language of the trusted teamwain.config.json (when the project has one), else en.
  const lang = isLanguage(flag) ? flag : pickLanguage({ config: configFile ? undefined : loadProjectConfig(dataRoot) });
  const { problems, info, base } = runSlopGuard({ root, config, base: opt('--base', '') || undefined, prBody: process.env.SLOP_PR_BODY ?? '' });
  const summary = `docs ${info.docLines ?? '-'} / ${info.docLinesMax ?? '-'}; +${info.doc} doc : ${info.code} code; new files ${info.newFiles}${info.slopOk ? ` (slop-ok: ${info.slopOk})` : ''}${base ? '' : ' (no base: diff not measured)'}`;
  if (!problems.length) {
    console.log(`✅ slop-guard: ${summary}`);
    process.exitCode = 0;
  } else {
    console.error(`❌ slop-guard: ${summary}`);
    for (const p of problems) console.error(`  - ${t(`gate.slop.${p.code}`, p.vars, lang)}`);
    console.error(`  ${t('gate.slop.hint', {}, lang)}`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`❌ slop-guard: ${err.message}`);
  process.exitCode = 2;
}
