// core/security/secret-scan.mjs - SEC-GATE-1: scan of the WHOLE project tree for secret keys (docs, *.md, *.json, infra too).
// Ported from <upstream> scripts/security/secret-scan.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
//
//   node core/security/bin/secret-scan.mjs [--root=<project dir>]      (self test: --self-test)
// Exit: 0 = clean, 1 = finding, 2 = tool error (config / allowlist cannot be loaded, nothing was read).
//
// RED RULE: the output NEVER contains the value of a key: only `file:line`, the type and the first 4 characters of the match.
// A finding is not "fixed" by a commit that repeats the key: the key is rotated.

import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';
import { projectRoot } from '#core/config/index.mjs';
import { trustedDataRoot } from '#core/config/index.mjs';
import { loadSecretAllowlist } from './registry.mjs';
import { listRepoFiles } from './files.mjs';
import { scanText, isAllowed, isExcludedPath, decodeContent, MAX_FILE_BYTES } from './secrets.mjs';
export { fakeKeys, runSelfTest } from './secret-scan-selftest.mjs';
import { runSelfTest } from './secret-scan-selftest.mjs';

/**
 * Projde soubory a vrátí { findings, allowed, files, unused }. Nález = { file, line, type, prefix, fp }.
 * Nic se nepřeskakuje potichu: binární soubory (NUL) se čtou po bajtech, soubor nad limit je nález `unscanned`.
 */
export function scanTree(root, allowlist = [], excluded) {
  const findings = [];
  const used = new Set();
  let allowed = 0;
  let files = 0;
  for (const file of listRepoFiles(root)) {
    if (isExcludedPath(file, excluded)) continue;
    let st;
    try { st = statSync(join(root, file)); } catch { continue; } // smazaný, ale ještě sledovaný soubor
    if (!st.isFile()) continue;
    if (st.size > MAX_FILE_BYTES) {
      const f = { file, line: 0, type: 'unscanned', prefix: '----', fp: 'size' };
      if (isAllowed(f, file, allowlist)) { allowed += 1; used.add(`${file}#unscanned#size`); } else findings.push(f);
      continue;
    }
    files += 1;
    for (const f of scanText(decodeContent(readFileSync(join(root, file))))) {
      if (isAllowed(f, file, allowlist)) { allowed += 1; used.add(`${file}#${f.type}#${f.fp}`); continue; }
      findings.push({ file, ...f });
    }
  }
  const unused = allowlist.filter((a) => !used.has(`${a?.file}#${a?.type}#${a?.fingerprint}`)).map((a) => `${a?.file}#${a?.type}`);
  return { findings, allowed, files, unused };
}

/** T14g3: build output of the app, scanned even when git ignores it (`git ls-files` skips an ignored `dist/`, but that is exactly what ships). */
export const BUILD_DIRS = ['dist'];
/** Types that must never reach a shipped app build, whatever an allowlist says. */
export const BUILD_FORBIDDEN = new Set(['supabase-secret', 'supabase-token', 'supabase-service-role']);

/** First MAX_FILE_BYTES of a file (a huge bundle is still scanned, not skipped). */
function readHead(p) {
  const fd = openSync(p, 'r');
  try {
    const buf = Buffer.alloc(Math.min(statSync(p).size, MAX_FILE_BYTES));
    const n = readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n);
  } finally { closeSync(fd); }
}

/**
 * "A secret never goes into the app build": scans the files of the build directories directly (no git, symlinks are not followed)
 * and returns findings of the Supabase secret types only (other keys are covered by the tree scan). Nothing is read from a missing directory.
 * @returns {Array<{file:string,line:number,type:string,prefix:string,fp:string}>}
 */
export function scanBuildOutput(root, dirs = BUILD_DIRS) {
  const findings = [];
  const walk = (abs) => {
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const p = join(abs, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.isFile() || lstatSync(p).isSymbolicLink()) continue;
      const file = relative(root, p).split('\\').join('/');
      for (const f of scanText(decodeContent(readHead(p)))) if (BUILD_FORBIDDEN.has(f.type)) findings.push({ file, ...f });
    }
  };
  for (const d of dirs) {
    const abs = join(root, d);
    if (existsSync(abs) && lstatSync(abs).isDirectory()) walk(abs);
  }
  return findings;
}

export function formatFindings(findings) {
  return findings.map((f) => `  🔴 ${f.file}:${f.line}  ${f.type}  ${f.prefix}…  fp=${f.fp}`).join('\n');
}


const opt = (args, n) => args.find((a) => a.startsWith(`${n}=`))?.slice(n.length + 1);

/** CLI body; returns the exit code (the bin file sets process.exitCode). */
export function main(args = process.argv.slice(2), { out = console.log, err = console.error, env = process.env, cwd = process.cwd() } = {}) {
  if (args.includes('--self-test')) {
    const results = runSelfTest();
    for (const r of results) out(`  ${r.ok ? '✅' : '❌'} ${r.label}${r.ok ? '' : ` - ${r.detail}`}`);
    const bad = results.filter((r) => !r.ok).length;
    out(`\nself test secret-scan: ${results.length - bad}/${results.length}`);
    return bad === 0 ? 0 : 1;
  }
  const root = opt(args, '--root') ? resolve(opt(args, '--root')) : projectRoot(env, cwd);
  let allowlist;
  // T12a3: config and allowlist from the trusted copy in the gate (TEAMWAIN_TRUSTED_ROOT), never from the scanned PR tree; locally = the project itself.
  try { ({ allowlist } = loadSecretAllowlist(trustedDataRoot(env, root))); } catch (e) {
    err(`❌ secret-scan: the project data cannot be loaded - ${e.message}`);
    return 2;
  }
  const { findings, allowed, files, unused } = scanTree(root, allowlist);
  // T14g3: build output is scanned too (an ignored dist/ is not in git); duplicates of the tree scan are dropped
  const seen = new Set(findings.map((f) => `${f.file}:${f.line}:${f.type}:${f.fp}`));
  for (const f of scanBuildOutput(root)) if (!seen.has(`${f.file}:${f.line}:${f.type}:${f.fp}`)) findings.push(f);
  for (const u of unused) err(`⚠️  secretAllowlist: the exception ${u} relieved nothing (delete it)`);
  if (files === 0) { err('❌ secret-scan: NOT A SINGLE file was read - the scan went blind'); return 2; }
  if (findings.length > 0) {
    err(`❌ secret-scan: ${findings.length} suspected keys in ${files} files (values are not printed)\n${formatFindings(findings)}`);
    err('\nDO NOT try to delete the key with another commit and do not commit it again: the key is exposed -> rotate it.\nA public value (e.g. a Firebase web apiKey): add an exception to the data file `files.publicEndpoints` -> secretAllowlist (file, type, fingerprint = fp from the list, reason).');
    return 1;
  }
  out(`✅ secret-scan: ${files} files, no key (allowlist exceptions used ${allowed})`);
  return 0;
}
