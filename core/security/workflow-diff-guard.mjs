// Ported from <upstream> scripts/ops/workflow-diff-guard.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/workflow-diff-guard.mjs - CLI of the workflow diff guard: node core/security/bin/workflow-diff-guard.mjs <base> <head>
// Exit 0 = OK (the output belongs to the REPORT of the repair routine), 1 = rejected / error (fail closed), 2 = bad arguments. Rules: workflow-diff-guard-rules.mjs.

import { execFileSync } from 'node:child_process';
import { checkWorkflowDiff, formatVerdict, WORKFLOW_PREFIX } from './workflow-diff-guard-rules.mjs';

const REF = /^(?!-)[A-Za-z0-9._/@^~-]{1,200}$/;

export function main(argv = process.argv.slice(2), { git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }), log = console.log } = {}) {
  const [base, head, ...rest] = argv;
  if (!base || !head || rest.length > 0 || !REF.test(base) || !REF.test(head)) {
    log('Použití: node core/security/bin/workflow-diff-guard.mjs <base> <head>');
    return 2;
  }
  let baseSha;
  let headSha;
  let diff;
  try {
    baseSha = git(['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`]).trim();
    headSha = git(['rev-parse', '--verify', '--end-of-options', `${head}^{commit}`]).trim();
    // --no-renames: přejmenování = smazání + nový soubor → strážce odmítne. Bez barev, bez externího diffu, cesty bez uvozování.
    diff = git(['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '--no-renames', '--no-textconv', '-U3', baseSha, headSha, '--', WORKFLOW_PREFIX]);
  } catch (err) {
    log(`❌ workflow-diff-guard: git selhal (fail closed): ${String(err?.message ?? err).split('\n')[0]}`);
    return 1;
  }
  const verdict = checkWorkflowDiff(diff);
  for (const line of formatVerdict(verdict, { base: baseSha, head: headSha })) log(line);
  return verdict.ok ? 0 : 1;
}

// POUCENI(#1117): the CLI must not decide "am I the entry point" by comparing `file://${argv[1]}` (a space / symlink in the path made it print nothing and exit 0 = let through).
// Here the entry is bin/workflow-diff-guard.mjs, which always runs `main()`; the caller (the repair routine) additionally requires the line `✅ workflow-diff-guard`.
