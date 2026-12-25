#!/usr/bin/env node
// core/gate/bin/wiring-guard.mjs - T36 (#491): the wiring guard as a check of the gate (and of CI). Logic: core/checks/wiring-guard.mjs.
//   node core/gate/bin/wiring-guard.mjs [--config <file>] [--base <ref>] [--root <dir>] [--language en|cs|de] [--all]
// Checks file of a project (kind "fast"): { "name": "wiring-guard", "kind": "fast", "argv": ["node", "{TEAMWAIN}/core/gate/bin/wiring-guard.mjs"] }
// The scanned tree = the project root (in the gate the PR tree); the config comes from the TRUSTED copy (TEAMWAIN_TRUSTED_ROOT). `--all` judges the notes of the whole tree.
// Exit: 0 ok, 1 problems found, 2 tool / config error.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from '#core/github/cli.mjs';
import { loadProjectConfig, projectRoot, trustedDataRoot } from '#core/config/index.mjs';
import { runWiringGuard, withDefaults } from '#core/checks/wiring-guard.mjs';
import { isLanguage, pickLanguage, t } from '#core/i18n/index.mjs';

const { opt, flag: has } = parseArgs(process.argv.slice(2));
const root = resolve(opt('--root', '') || projectRoot());
const langFlag = opt('--language', '');
const configFile = opt('--config', '');

try {
  const dataRoot = trustedDataRoot(process.env, root);
  const file = join(dataRoot, configFile || 'teamwain.wiring.json');
  const config = withDefaults(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});
  const lang = isLanguage(langFlag) ? langFlag : pickLanguage({ config: configFile ? undefined : (existsSync(join(dataRoot, 'teamwain.config.json')) ? loadProjectConfig(dataRoot) : undefined) });
  const { problems, info, base } = runWiringGuard({ root, config, base: opt('--base', '') || undefined, all: has('--all') });
  const summary = `new files ${info.newFiles}, judged ${info.candidates}, unwired ${info.unwired}, notes ${info.notes}${base ? '' : ' (no base: diff not measured)'}`;
  if (!problems.length) {
    console.log(`✅ wiring-guard: ${summary}`);
  } else {
    console.error(`❌ wiring-guard: ${summary}`);
    for (const p of problems) console.error(`  - ${t(`gate.wiring.${p.code}`, p.vars, lang)}`);
    console.error(`  ${t('gate.wiring.hint', {}, lang)}`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`❌ wiring-guard: ${err.message}`);
  process.exitCode = 2;
}
