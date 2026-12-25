#!/usr/bin/env node
// core/gate/bin/ui-tokens.mjs - T19c2 (#440): the ui-tokens gate as a check of the gate (and of CI). Logic: core/checks/ui-tokens.mjs.
//   node core/gate/bin/ui-tokens.mjs [--base <ref>] [--root <dir>] [--language en|cs|de]
// Add it to the checks file of the project (deploy/local-checks.json), kind "fast":
//   { "name": "ui-tokens", "kind": "fast", "argv": ["node", "{TEAMWAIN}/core/gate/bin/ui-tokens.mjs"] }
// The scanned tree = the project root (in the gate the PR tree); `design` and `app.profile` come from the TRUSTED copy (TEAMWAIN_TRUSTED_ROOT), never from the PR tree.
// A project without teamwain.config.json uses the defaults (web profile); a broken config is an error, never a pass.
// The PR description for `ui-tokens-ok:` comes from the environment (UI_TOKENS_PR_BODY, else SLOP_PR_BODY), never from argv. Exit: 0 ok, 1 findings, 2 tool / config error.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from '#core/github/cli.mjs';
import { loadProjectConfig, projectRoot, trustedDataRoot } from '#core/config/index.mjs';
import { runUiTokens } from '#core/checks/ui-tokens.mjs';
import { isLanguage, pickLanguage, t } from '#core/i18n/index.mjs';

const { opt } = parseArgs(process.argv.slice(2));
const root = resolve(opt('--root', '') || projectRoot());
const flag = opt('--language', '');

try {
  const dataRoot = trustedDataRoot(process.env, root);
  const config = existsSync(join(dataRoot, 'teamwain.config.json')) ? loadProjectConfig(dataRoot) : undefined;
  const lang = isLanguage(flag) ? flag : pickLanguage({ config });
  const prBody = process.env.UI_TOKENS_PR_BODY ?? process.env.SLOP_PR_BODY ?? '';
  const { problems, info, base } = runUiTokens({ root, design: config?.design, profile: config?.app?.profile, base: opt('--base', '') || undefined, prBody });
  const summary = `${info.findings} finding(s)${info.allowed ? ` (ui-tokens-ok: ${info.allowed})` : ''}${base ? '' : ' (no base: diff not measured)'}`;
  if (!problems.length) {
    console.log(`✅ ui-tokens: ${summary}`);
    process.exitCode = 0;
  } else {
    console.error(`❌ ui-tokens: ${summary}`);
    for (const p of problems) console.error(`  - ${t(`gate.uitokens.${p.code}`, p.vars, lang)}`);
    console.error(`  ${t('gate.uitokens.hint', {}, lang)}`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`❌ ui-tokens: ${err.message}`);
  process.exitCode = 2;
}
