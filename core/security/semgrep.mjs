// Ported from <upstream> scripts/security/semgrep-run.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/semgrep.mjs - SEC-GATE-2: Semgrep with the project's OWN rules (`<configDir>/rules/`), holes in the logic that the endpoint scan does not see.
//
//   node core/security/bin/semgrep-run.mjs [--root=<dir>] [--strict | --no-strict] [--fail-on-skip] [--web-only] [--use-tree] [--tools-dir=<dir>] [--self-test]
//   node core/security/bin/semgrep-run.mjs --update-baseline --owner=<who> --reason="<why it is not fixed>"
// Exit: 0 = clean / warnings only (yellow), 1 = red, 2 = tool error (config / data file cannot be loaded, blind scan, unreadable output).
//
// Paths, scan dirs, the rule set and the preinstall dir come from `files.semgrep` (NOT hard-coded). The whole strictness design is the upstream one:
// BINDING on the default branch, for a PR changing <configDir>/**, with SEMGREP_STRICT=1 and when the diff against origin/<default branch> is unknown;
// a binding run reads rules, VERSION, lockfile and baseline from origin/<default branch> (`git archive`), never from the PR tree. BOOTSTRAP (tree is read)
// only while the default branch has neither <configDir>/ nor the data file `files.semgrep`. Semgrep is installed only from the hash-pinned lockfile
// (fresh temp dir in a binding run, persistent cache only in a non-binding run outside a self-hosted runner); a preinstalled copy counts only when the
// WHOLE tree belongs to root. `// nosemgrep` is off (`--disable-nosem`), any `.semgrepignore` in the tree is red, no `--config auto` / `p/…`, telemetry off.
// The real install and the real scan are never reached from tests (a fake binary / `run` is injected where the CLI is exercised).

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TRUSTED_ROOT_ENV, projectRoot, trustedDataRoot } from '#core/config/index.mjs';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { gitContext } from './deps-audit.mjs';
import { loadSemgrepData, scanTargets } from './gate-data.mjs';
import { TIMEOUTS, isTimeout, run, tempDir } from './semgrep-proc.mjs';
import { DEFAULT_INSTALL_HINT, acquireSemgrep, isSelfHostedRunner } from './semgrep-install.mjs';
import { scanArgs, ruleIds, readVersion } from './semgrep-paths.mjs';
import { runSelfTest } from './semgrep-selftest.mjs';
import * as core from './semgrep-core.mjs';
import { report } from './semgrep-report.mjs';
import { skippedByProfile } from './web-only.mjs';

export { core, runSelfTest, scanArgs, ruleIds, readVersion, scanTargets };
export * from './semgrep-proc.mjs';
export * from './semgrep-install.mjs';
export { SEMGREP_FLAGS, SCAN_ONLY_FLAGS } from './semgrep-paths.mjs';

const git = (root, args, opts = {}) => spawnSync('git', args, { cwd: root, env: cleanGitEnv(), maxBuffer: 64 * 1024 * 1024, timeout: 60_000, ...opts });

/**
 * Složka s config dir pro běh: strom (`tree`), nebo kopie z origin/<výchozí větev> (`origin/...`), nebo BOOTSTRAP (větev ještě konfiguraci nemá).
 * `o`: { configDir, baseBranch, marker } — `marker` = cesta, jejíž přítomnost na základní větvi znamená „Semgrep už byl zaveden“ (datový soubor `files.semgrep`).
 */
export function materializeConfig(root, strict, useTree = false, { configDir = core.DEFAULT_CONFIG_DIR, baseBranch = 'main', marker = null } = {}) {
  if (!strict || useTree) return { dir: root, source: useTree ? 'strom (--use-tree, jen informativně)' : 'strom' };
  const ref = `origin/${baseBranch}`;
  const ls = git(root, ['ls-tree', '-r', '--name-only', ref, configDir]);
  if (ls.status !== 0) return { error: `${ref} nejde přečíst (git ls-tree)` };
  if (ls.stdout.toString().trim() === '') {
    // BOOTSTRAP jen při prvním zavedení: základní větev nemá config dir ANI datový soubor. Jinak někdo config dir z větve smazal → červená.
    if (marker) {
      const script = git(root, ['ls-tree', '--name-only', ref, marker]);
      if (script.status !== 0) return { error: `${ref} nejde přečíst (git ls-tree)` };
      if (script.stdout.toString().trim() !== '') return { error: `${ref} má ${marker}, ale ne ${configDir}/ — konfigurace chybí` };
    }
    // Port fix (review PR #78): upstream's marker was a fixed script path; here it is data from the PR. A PR could rename `files.semgrep`
    // (new marker + new configDir) and reach BOOTSTRAP with rules from its own tree. BOOTSTRAP only if the base branch's config has NO `files.semgrep`.
    const base = git(root, ['show', `${ref}:teamwain.config.json`]);
    if (base.status === 0) {
      let baseCfg = null;
      try { baseCfg = JSON.parse(base.stdout.toString()); } catch { return { error: `${ref}:teamwain.config.json není platný JSON` }; }
      if (baseCfg?.files?.semgrep) return { error: `${ref} už má files.semgrep (${baseCfg.files.semgrep}), ale ne ${configDir}/ — konfigurace se přesunula, BOOTSTRAP není dovolen` };
    }
    return { dir: root, source: `strom (BOOTSTRAP: ${ref} nemá ani ${configDir}/, ani ${marker ?? 'zavedení Semgrepu'}; platí jen do prvního sloučení)` };
  }
  const tar = git(root, ['archive', '--format=tar', ref, configDir]);
  if (tar.status !== 0) return { error: `git archive ${ref} ${configDir} selhal` };
  const dir = tempDir('teamwain-semgrep-base-');
  const x = spawnSync('tar', ['-x', '-C', dir], { input: tar.stdout, timeout: 60_000 });
  return x.status === 0 ? { dir, source: ref } : { error: `rozbalení ${configDir} z ${ref} selhalo` };
}

/** Všechny `.semgrepignore` ve stromu (sledované i nesledované, kořenový i vnořené). Semgrep jimi vynechá soubory ze skenu. */
export function semgrepIgnoreFiles(root) {
  const out = git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '--', ':(glob)**/.semgrepignore']).stdout?.toString().trim().split('\n').filter(Boolean) ?? [];
  if (existsSync(join(root, '.semgrepignore')) && !out.includes('.semgrepignore')) out.push('.semgrepignore');
  return out;
}

export const trackedCache = (root) => git(root, ['ls-files', '.cache']).stdout?.toString().trim().split('\n').filter(Boolean) ?? [];

const lineReader = (root) => {
  const cache = new Map();
  return (file, line) => {
    if (!cache.has(file)) cache.set(file, readFileSync(join(root, file), 'utf8').split('\n'));
    return cache.get(file)[line - 1] ?? '';
  };
};

/** CLI body; returns the exit code. `deps.gitCtx(root, base)`, `deps.acquire(version, lockFile, opts)` and `deps.runSemgrep(binary, args, timeout, opts)` are injectable. */
export function main(args = process.argv.slice(2), { out = console.log, err = console.error, warn = console.warn, env = process.env, cwd = process.cwd(), gitCtx = gitContext, runSemgrep = run, acquire = acquireSemgrep } = {}) {
  const opt = (n) => args.find((a) => a.startsWith(`${n}=`))?.slice(n.length + 1);
  const root = opt('--root') ? resolve(opt('--root')) : projectRoot(env, cwd);
  const today = opt('--today') ?? new Date().toISOString().slice(0, 10);
  let data;
  // T12a4: scan dirs, configDir, baseline branch and preinstall dir come from the trusted copy in the gate (TEAMWAIN_TRUSTED_ROOT); the PR tree is only scanned.
  try {
    if (skippedByProfile(args, trustedDataRoot(env, root))) { out('semgrep-run: the project is not a web app, nothing to check'); return 0; }
    data = loadSemgrepData(trustedDataRoot(env, root));
  } catch (e) { err(`❌ semgrep-run: the configuration cannot be loaded — ${e.message}`); return 2; }
  const { configDir } = data;
  const gctx = gitCtx(root, data.baseBranch);
  let mode = core.decideStrictness({ ...gctx, envStrict: env.SEMGREP_STRICT === '1', configDir });
  if (args.includes('--strict')) mode = { strict: true, why: '--strict' };
  if (args.includes('--no-strict')) mode = { strict: false, why: '--no-strict' };
  const { strict } = mode;
  const toolsDir = opt('--tools-dir') ?? data.preinstallDir;                // tests point away from a real preinstall dir
  const tools = { dir: toolsDir ?? undefined, base: toolsDir ? join(toolsDir, 'semgrep') : undefined, hint: data.installHint ?? DEFAULT_INSTALL_HINT };
  const selfHosted = isSelfHostedRunner(toolsDir, env);
  // T88e: `--fail-on-skip` (starter projects) — a check that did not run is red even in an informative run, it must not look like "clean".
  const skipRed = strict || args.includes('--fail-on-skip');
  const bad = (msg) => { err(`${skipRed ? '🔴' : '⚠️ '} ${msg}`); return skipRed ? 1 : 0; };

  if (args.includes('--self-test')) {
    const results = runSelfTest(root, data, { install: strict, fresh: strict, tools, selfHosted });
    for (const r of results) out(`  ${r.skipped ? '⚠️ ' : r.ok ? '✅' : '❌'} ${r.label}${r.detail && !r.ok ? ` — ${r.detail}` : ''}`);
    const failed = results.filter((r) => !r.ok && !r.skipped).length;
    const skipped = results.filter((r) => r.skipped).length;
    out(`\nsebetest semgrep-run (${strict ? 'ZÁVAZNÝ' : 'informativní'}): ${results.length - failed - skipped}/${results.length} v pořádku${skipped ? `, ${skipped} PŘESKOČENO (Semgrep chybí — NEMÁME důkaz, že pravidla fungují)` : ''}`);
    return failed > 0 || (strict && results.some((r) => r.skipped && !r.tolerated)) ? 1 : 0;
  }

  const tracked = trackedCache(root);
  if (tracked.length > 0) { err(`🔴 semgrep-run: v gitu je .cache (${tracked.slice(0, 3).join(', ')}) — podvržený nástroj; smaž ho (git rm -r --cached .cache)`); return 1; }
  const ignores = semgrepIgnoreFiles(root);
  if (ignores.length > 0) { err(`🔴 semgrep-run: ve stromu je .semgrepignore (${ignores.slice(0, 3).join(', ')}) — schová soubory před skenem; smaž ho (výjimky patří do baseline s důvodem)`); return 1; }
  let cfg = materializeConfig(root, strict, args.includes('--use-tree'), { configDir, baseBranch: data.baseBranch, marker: data.source });
  // T12a5: a non-binding run in the gate reads rules, VERSION, lockfile, baseline.json and accepted-warnings.json from the trusted copy when it has them (not from the PR tree).
  const trustedRoot = trustedDataRoot(env, root);
  if (!cfg.error && !strict && !args.includes('--use-tree') && trustedRoot !== root && existsSync(join(trustedRoot, configDir, 'rules'))) {
    cfg = { dir: trustedRoot, source: `důvěryhodná kopie (${TRUSTED_ROOT_ENV}, jen informativně)` };
  }
  if (cfg.error) { err(`🔴 semgrep-run: ${cfg.error} (fail closed)`); return strict ? 1 : 2; }
  out(`semgrep-run: ${strict ? 'ZÁVAZNÝ (červená)' : 'INFORMATIVNÍ (žlutá)'} — ${mode.why}; konfigurace: ${cfg.source}`);

  const version = readVersion(cfg.dir, configDir);
  const lockFile = join(cfg.dir, configDir, 'requirements.txt');
  const lockProblems = core.lockfileProblems(readFileSync(lockFile, 'utf8'), version);
  if (lockProblems.length > 0) { err(`🔴 semgrep-run: lockfile vadný — ${lockProblems.slice(0, 3).join('; ')}`); return 2; }
  const got = acquire(version, lockFile, { fresh: strict, tools, selfHosted });
  // T88e: the starter data (`selfHostedMissing: "warn"`) - a missing tool on the person's own runner is a loud warning, not a stop.
  if (got.error && selfHosted && data.selfHostedMissing === 'warn') {
    warn(`${env.GITHUB_ACTIONS === 'true' ? '::warning::' : '⚠️  '}semgrep-run: kontrola kódu neproběhla, protože na vlastním serveru chybí Semgrep ${version}. Rada: nainstaluj ho pod rootem a cestu zapiš do preinstallDir (${data.source}), nebo použij runner GitHubu.`);
    warn(got.error);
    return 0;
  }
  if (got.error && selfHosted) { err(`🔴 semgrep-run: ${got.error}`); return 1; }
  if (got.error) return bad(`semgrep-run: Semgrep ${version} se nepodařilo nainstalovat — kontrola PŘESKOČENA${strict ? ' (v závazném běhu je to chyba)' : ''}. ${got.error}`);
  if (got.source) out(`semgrep-run: Semgrep ${version} — ${got.source} (${got.binary})`);
  const t0 = Date.now();
  const targets = scanTargets(root, data);
  // "." or no known folder = the whole project is scanned; the rules and their bad samples in <configDir> are not the project's code.
  const excludes = [...(targets.length === 0 || targets.includes('.') ? [`/${configDir}`] : []), ...data.scanExclude].map((d) => `--exclude=${d}`);
  const r = runSemgrep(got.binary, scanArgs(cfg.dir, [...excludes, ...targets], configDir), TIMEOUTS.scan, { cwd: root });
  const ms = Date.now() - t0;
  if (isTimeout(r)) return bad(`semgrep-run: Semgrep nedoběhl za ${TIMEOUTS.scan / 1000} s (timeout) — kontrola PŘESKOČENA`);
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* níže */ }
  if (!json) { err(`🔴 semgrep-run: výstup Semgrepu nejde přečíst (exit ${r.status}): ${(r.stderr || '').trim().split('\n').slice(-3).join(' | ')}`); return 2; }
  const fatal = core.semgrepFatalErrors(json);
  if (fatal.length > 0) { err(`🔴 semgrep-run: Semgrep hlásí chybu pravidla/běhu: ${fatal.slice(0, 3).join(' | ')}`); return 2; }
  if ((json.paths?.scanned ?? []).length === 0 || (json.version && json.version !== version)) { err(`🔴 semgrep-run: kontrola oslepla (naskenováno ${json.paths?.scanned?.length ?? 0} souborů, verze ${json.version ?? '?'} ≠ ${version})`); return 2; }

  const findings = core.toFindings(json, lineReader(root));
  const baselineFile = join(root, configDir, 'baseline.json');
  if (args.includes('--update-baseline')) {
    const old = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, 'utf8')) : [];
    try { writeFileSync(baselineFile, `${JSON.stringify(core.mergeBaseline(old, findings, { owner: opt('--owner'), reason: opt('--reason'), today }), null, 2)}\n`); } catch (e) { err(`❌ ${e.message}`); return 2; }
    out(`✅ semgrep-run: baseline přepsána (${findings.length} nálezů) → ${configDir}/baseline.json`);
    return 0;
  }
  return report({ root, cfg, data, json, findings, gctx, strict, today, version, ms, io: { out, err, warn } });
}
