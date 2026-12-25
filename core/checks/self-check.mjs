// Ported from <upstream> scripts/ops/self-check.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/checks/self-check.mjs - EFEKT-1-SELF-CHECK (#1145): the session runs the same checks as CI on a PR before `## REPORT pro Chat`.
//   node core/checks/bin/self-check.mjs [--root=<project dir>]    table ✅/❌/➖, one sentence per ❌; exit 1 on ❌, 2 = tool error (config / data file).
// Only reads and runs tests (git + local scripts), pushes nothing, needs no secrets. The plan is the pure function in self-check-plan.mjs.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { projectRoot, loadProjectConfig } from '#core/config/index.mjs';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { loadSelfCheckData } from './self-check-data.mjs';
import { planChecks } from './self-check-plan.mjs';

const LOCAL_CHECKS_BIN = resolve(import.meta.dirname, 'bin', 'local-checks.mjs');

/** Rows of the self-check for the project at `root` (the plan is executed). `exec(item, root)` is injectable (tests never run the real checks). */
export function run(root, { exec = defaultExec } = {}) {
  const config = loadProjectConfig(root);
  const data = loadSelfCheckData(root);
  const base = `origin/${config.project.defaultBranch}`;
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: cleanGitEnv() });
  const trackedOrNew = (p) => { try { execFileSync('git', ['ls-files', '--error-unmatch', '--', p], { cwd: root, stdio: 'ignore', env: cleanGitEnv() }); return true; } catch { return false; } };
  const files = git('diff', '--name-only', `${base}...HEAD`).split('\n').filter(Boolean);
  const subjects = git('log', '--format=%s', `${base}..HEAD`).split('\n').filter(Boolean);
  const addedLines = git('diff', '-U0', `${base}...HEAD`).split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1));
  const plan = planChecks(files, {
    data,
    localChecks: { bin: process.execPath, args: [LOCAL_CHECKS_BIN] },
    hasDocsVerify: Boolean(data.docsVerify && existsSync(resolve(root, data.docsVerify.requires))),
    testDirs: (d) => existsSync(resolve(root, d)),
    testFiles: (d) => (existsSync(resolve(root, d)) ? readdirSync(resolve(root, d)).filter((n) => /\.test\.(mjs|js|cjs)$/.test(n)).sort().map((n) => `${d}/${n}`) : []),
    subjects,
    addedLines,
    exists: trackedOrNew,
  });
  const rows = [];
  for (const item of plan) {
    if (item.kind === 'skip') rows.push({ icon: '➖', label: item.label, msg: item.note });
    else if (item.kind === 'internal') rows.push(item.problems.length ? { icon: '❌', label: item.label, msg: item.problems[0] } : { icon: '✅', label: item.label });
    else {
      const r = exec(item, root);
      const tail = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').filter(Boolean).slice(-1)[0] ?? '';
      rows.push(r.status === 0 ? { icon: '✅', label: item.label } : { icon: '❌', label: item.label, msg: item.onFail ?? `exit ${r.status}: ${tail}` });
    }
  }
  return rows;
}

function defaultExec(item, root) {
  return spawnSync(item.bin, item.args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

/** CLI body; returns the exit code. */
export function main(args = process.argv.slice(2), { out = console.log, err = console.error, env = process.env, cwd = process.cwd(), exec } = {}) {
  const rootArg = args.find((a) => a.startsWith('--root='))?.slice(7);
  const root = rootArg ? resolve(rootArg) : projectRoot(env, cwd);
  let rows;
  try { rows = run(root, exec ? { exec } : {}); } catch (e) { err(`❌ self-check: cannot run — ${e.message}`); return 2; }
  out('| kontrola | výsledek |\n|---|---|');
  for (const r of rows) out(`| ${r.label} | ${r.icon}${r.msg ? ` ${r.msg}` : ''} |`);
  return rows.some((r) => r.icon === '❌') ? 1 : 0;
}
