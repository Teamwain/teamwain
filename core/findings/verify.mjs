// Ported from <upstream> scripts/findings/verify.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
//
// core/findings/verify.mjs — ověří opravu JEDNOHO nálezu (C6, D98, P8).
//
//   node core/findings/bin/verify.mjs ABC-001 [--fix <commit>] [--apply] [--keep] [--timeout=<s>]
//
// Co dělá:
//   1. vezme `verify.command` z hlavičky; příkaz musí CELÝ odpovídat jednomu vzoru
//      v allowlistu (`findings.allowlistFile`, výchozí `<dir>/verify-allowlist.json`) (jinak se nespustí nic)
//   2. commit opravy = `--fix` nebo `verify.fix_commit`; „před opravou" = jeho první rodič
//   3. pro oba commity založí dočasný `git worktree` (pracovní strom se nemění),
//      nalinkuje `node_modules` z hlavního stromu a pustí příkaz bez shellu
//   4. na commitu PŘED opravou se nejdřív přenesou soubory `verify.tests` z commitu
//      opravy (D98 f) — test vzniká často ve stejném commitu jako oprava a bez
//      přenosu by „selhal", protože neexistuje. To není důkaz.
//   5. vyhodnotí: před opravou musí test SELHAT (a opravdu jako test, ne jako
//      „soubor nenalezen"), s opravou musí PROJÍT
//
// Bez `--apply` jen vypíše. S `--apply` zapíše `failed_at`, `passed_at` (a stav
// FIXED, pokud byl INBOX/OPEN/UNVERIFIED) — JEN do toho jednoho souboru.
// 🔴 Hromadně nikdy: skript bere právě jedno ID, glob ani seznam nepřijme.
// CLOSED nezapisuje nikdy — to je nasazení (P10), ne test.

import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  COMMIT_RE, repoConfig, findingsDir, loadAllowlist, matchAllowlist,
} from './lib/model.mjs';
import { splitFinding } from './lib/yaml.mjs';
import { parseArgs, rootFrom } from './lib/args.mjs';
import { cleanGitEnv } from './lib/clean-git-env.mjs';

/** Tvar ID libovolného repa (`ABC-001`); přesný prefix hlídá config cílového repa. */
const ANY_ID_RE = /^[A-Z]{2,5}-\d{3}$/;

const DEFAULT_TIMEOUT_S = 900;

// env bez GIT_* (záludnost 62): pod pre-push hookem by zděděné GIT_DIR poslalo `worktree add` do skutečného repa
const git = (root, args) => execFileSync('git', args, {
  cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: cleanGitEnv(),
}).trim();

/**
 * Odstraní ANSI řídicí sekvence (barvy, kurzor). WEB-099: vitest vypsal „Tests" + escape + „1 failed"
 * a regulární výrazy níže ho nepoznaly → skutečné selhání testu vyšlo jako 'run-error' (NEOVĚŘENO).
 * Barvy se navíc vypínají v prostředí (NO_COLOR, FORCE_COLOR=0), ale ne každý nástroj je respektuje.
 */
export function stripAnsi(text) {
  // eslint-disable-next-line no-control-regex
  return String(text).replace(/\u001b\[[0-9;?]*[ -\/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '');
}

/**
 * Výsledek běhu → druh:
 *   'pass'        exit 0
 *   'test-fail'   test běžel a selhal (skutečné selhání)
 *   'no-tests'    test nebyl nalezen / nic se nespustilo — NENÍ důkaz
 *   'run-error'   selhalo spuštění (kompilace, import) — důkaz jen po ruční kontrole
 */
export function classify(code, output) {
  if (code === 0) return 'pass';
  output = stripAnsi(output);
  if (/No tests found|Could not find ['"]|no test files found|ENOENT.*\.test\./i.test(output)) return 'no-tests';
  // jest: „Tests: 3 failed", vitest: „Tests  3 failed", node --test: „# fail 3" / „ℹ fail 3"
  if (/Tests:?\s+\d+ failed/.test(output) || /^(?:#|ℹ) fail [1-9]/m.test(output)) return 'test-fail';
  return 'run-error';
}

/** Argumenty příkazu, které vypadají jako cesta k testu — musí v worktree existovat. */
export function testPathsInCommand(argv) {
  return argv.filter((a) => /\//.test(a) && /\.test\.[cm]?[jt]sx?$/.test(a));
}

function runIn(cwd, bin, args, timeoutS) {
  return new Promise((res) => {
    // NODE_TEST_CONTEXT pryč: kdyby verify běžel pod `node --test`, vnořený
    // `node --test` by jinak hlásil výsledky rodiči a sám by nic nevypsal.
    const env = { ...cleanGitEnv(), CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' };
    delete env.NODE_TEST_CONTEXT;
    const p = spawn(bin, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    let out = '';
    const t = setTimeout(() => { out += `\n[verify] timeout ${timeoutS} s — proces ukončen\n`; p.kill('SIGKILL'); }, timeoutS * 1000);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => { clearTimeout(t); res({ code: code ?? 1, out }); });
    p.on('error', (e) => { clearTimeout(t); res({ code: 127, out: `${out}\n${e.message}` }); });
  });
}

/**
 * Propojí node_modules hlavního stromu do dočasného worktree (WEB-090). Na Windows bez Developer Mode
 * a bez práv správce vyhodí symlink adresáře EPERM; junction práva nepotřebuje a pro `node_modules`
 * stačí. Když selže i ten, chyba řekne, co dělat — ne jen holé EPERM.
 * `symlink` jde podstrčit kvůli testu (skutečný EPERM se na Linuxu vyrobit nedá).
 */
export function linkNodeModules(src, dst, symlink = symlinkSync) {
  try {
    symlink(src, dst, 'dir');
  } catch (err) {
    if (err?.code !== 'EPERM' && err?.code !== 'EACCES') throw err;
    try {
      symlink(src, dst, 'junction');
    } catch (err2) {
      throw new Error(`nejde propojit node_modules (${err2.code ?? err2.message}): zapněte na Windows Developer Mode, nebo spusťte terminál jako správce`);
    }
  }
}

/** Jeden běh na daném commitu v dočasném worktree. */
async function runAt(root, sha, { entry, argv, overlayFrom, tests, timeoutS, keep, log }) {
  const wt = mkdtempSync(join(tmpdir(), `c6-verify-${sha.slice(0, 7)}-`));
  rmSync(wt, { recursive: true, force: true });
  git(root, ['worktree', 'add', '--detach', wt, sha]);
  try {
    if (overlayFrom) {
      for (const t of tests) {
        let content;
        try {
          content = execFileSync('git', ['show', `${overlayFrom}:${t}`], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: cleanGitEnv() });
        } catch {
          return { kind: 'no-tests', code: 1, out: `[verify] ${t} neexistuje v commitu opravy ${overlayFrom}` };
        }
        mkdirSync(dirname(join(wt, t)), { recursive: true });
        writeFileSync(join(wt, t), content);
        log(`   přeneseno z opravy: ${t}`);
      }
    }
    for (const d of entry.node_modules ?? []) {
      const src = join(root, d, 'node_modules');
      if (!existsSync(src)) {
        return { kind: 'run-error', code: 1, out: `[verify] chybí ${d}/node_modules v hlavním stromu — spusťte npm ci v ${d}/` };
      }
      const dst = join(wt, d, 'node_modules');
      if (!existsSync(dst)) linkNodeModules(src, dst);
    }
    const cwd = join(wt, entry.cwd);
    const missing = testPathsInCommand(argv).filter((p) => !existsSync(join(cwd, p)));
    if (missing.length) return { kind: 'no-tests', code: 1, out: `[verify] testy nenalezeny: ${missing.join(', ')}` };

    let bin = argv[0];
    let args = argv.slice(1);
    if (bin === 'npx') {
      // npx by umělo balíček stáhnout — tady jen lokální binárka, nic se nestahuje
      bin = join(cwd, 'node_modules', '.bin', argv[1]);
      args = argv.slice(2);
      if (!existsSync(bin)) return { kind: 'run-error', code: 127, out: `[verify] ${argv[1]} není v ${entry.cwd}/node_modules/.bin` };
    } else if (bin === 'node') {
      bin = process.execPath;
    }
    const { code, out } = await runIn(cwd, bin, args, timeoutS);
    return { kind: classify(code, out), code, out };
  } finally {
    if (!keep) {
      try { git(root, ['worktree', 'remove', '--force', wt]); } catch { rmSync(wt, { recursive: true, force: true }); }
    } else log(`   worktree ponechán: ${wt}`);
  }
}

/** Zapíše failed_at/passed_at (a FIXED) jen do hlavičky jednoho souboru. */
export function applyResult(content, { failedAt, passedAt }) {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) throw new Error('soubor nemá hlavičku');
  let header = m[1];
  const setNested = (key, val) => {
    const re = new RegExp(`^(  ${key}:)[^\\n]*$`, 'm');
    if (!re.test(header)) throw new Error(`v bloku verify chybí řádek \`${key}:\``);
    header = header.replace(re, `$1 ${val}`);
  };
  setNested('failed_at', failedAt);
  setNested('passed_at', passedAt);
  header = header.replace(/^status: (INBOX|OPEN|UNVERIFIED)\b.*$/m, 'status: FIXED');
  return content.replace(m[1], () => header);
}

/**
 * Ověření jednoho nálezu. Vrací { ok, before, after, beforeSha, fixSha, applied }.
 */
export async function verifyFinding(root, id, opts = {}) {
  const log = opts.log ?? ((s) => console.log(s));
  const cfg = repoConfig(root);
  if (!cfg.idRe.test(id)) throw new Error(`„${id}" není ID ve tvaru ${cfg.prefix}-### (hromadně se neověřuje)`);
  const path = join(findingsDir(root), `${id}.md`);
  if (!existsSync(path)) throw new Error(`${cfg.dir}/${id}.md neexistuje`);
  const content = readFileSync(path, 'utf8');
  const { header } = splitFinding(content);
  const v = header.verify ?? {};
  if (!v.command) throw new Error(`${id}: verify.command je prázdné`);
  const entry = matchAllowlist(v.command, loadAllowlist(root));
  if (!entry) throw new Error(`${id}: příkaz „${v.command}" není na seznamu povolených — nic se nespustí`);
  const fixRef = opts.fix ?? v.fix_commit;
  if (!fixRef) throw new Error(`${id}: chybí commit opravy (--fix nebo verify.fix_commit)`);
  if (!COMMIT_RE.test(String(fixRef)) && !opts.allowRef) throw new Error(`${id}: fix „${fixRef}" není hash commitu`);

  const fixSha = git(root, ['rev-parse', '--verify', `${fixRef}^{commit}`]);
  const beforeSha = git(root, ['rev-parse', '--verify', `${fixSha}^`]);
  const argv = v.command.split(/\s+/).filter(Boolean);
  const tests = Array.isArray(v.tests) ? v.tests : [];
  const timeoutS = opts.timeoutS ?? DEFAULT_TIMEOUT_S;
  const short = (s) => s.slice(0, 9);

  log(`${id}: „${header.title}"`);
  log(`   příkaz: ${v.command}  (allowlist: ${entry.name}, cwd ${entry.cwd})`);
  log(`   před opravou: ${short(beforeSha)}   s opravou: ${short(fixSha)}`);

  log(`── běh 1/2: před opravou (${short(beforeSha)}) — musí SELHAT`);
  const before = await runAt(root, beforeSha, { entry, argv, overlayFrom: tests.length ? fixSha : null, tests, timeoutS, keep: opts.keep, log });
  log(`   výsledek: ${before.kind} (exit ${before.code})`);
  log(`── běh 2/2: s opravou (${short(fixSha)}) — musí PROJÍT`);
  const after = await runAt(root, fixSha, { entry, argv, overlayFrom: null, tests: [], timeoutS, keep: opts.keep, log });
  log(`   výsledek: ${after.kind} (exit ${after.code})`);

  const ok = before.kind === 'test-fail' && after.kind === 'pass';
  const why = [];
  if (before.kind === 'pass') why.push('před opravou test PROŠEL — nedokazuje, že oprava něco změnila');
  if (before.kind === 'no-tests') why.push('před opravou se test vůbec nespustil — to není selhání testu (chybí verify.tests?)');
  if (before.kind === 'run-error') why.push('před opravou selhalo spuštění, ne test — zkontrolujte výstup ručně, --apply to nezapíše');
  if (after.kind !== 'pass') why.push(`s opravou test NEPROŠEL (${after.kind})`);

  let applied = false;
  if (ok) {
    log(`✅ OVĚŘENO: selže na ${short(beforeSha)}, projde na ${short(fixSha)}`);
    if (opts.apply) {
      writeFileSync(path, applyResult(content, { failedAt: short(beforeSha), passedAt: short(fixSha) }));
      applied = true;
      log(`   zapsáno do ${cfg.dir}/${id}.md: failed_at ${short(beforeSha)}, passed_at ${short(fixSha)} (jen tento nález)`);
    } else {
      log('   (bez --apply: nic nezapsáno)');
    }
  } else {
    log('❌ NEOVĚŘENO:');
    for (const w of why) log(`   - ${w}`);
    if (opts.apply) log('   --apply ignorováno: zapisuje se jen úspěšné ověření');
  }
  return { ok, before, after, beforeSha, fixSha, applied };
}

export async function main(argv = process.argv.slice(2)) {
  const ids = argv.filter((a) => !a.startsWith('--') && ANY_ID_RE.test(a));
  const positional = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--fix', '--root', '--timeout'].includes(argv[i - 1])));
  if (ids.length !== 1 || positional.length !== 1) {
    console.error('Použití: npm run verify.mjs <ID> [--fix <commit>] [--apply] [--keep] [--root <repo>]');
    console.error('Právě jeden nález — hromadné ověřování ani razítkování neexistuje.');
    process.exit(2);
  }
  const args = parseArgs(argv);
  const root = rootFrom(args);
  try {
    const res = await verifyFinding(root, ids[0], {
      fix: typeof args.fix === 'string' ? args.fix : undefined,
      apply: args.apply === true,
      keep: args.keep === true,
      timeoutS: args.timeout ? Number(args.timeout) : undefined,
    });
    if (args.verbose || !res.ok) {
      const tail = (s) => s.out.split('\n').slice(-30).map((l) => `      ${l}`).join('\n');
      console.log('── výstup před opravou (konec):');
      console.log(tail(res.before));
      console.log('── výstup s opravou (konec):');
      console.log(tail(res.after));
    }
    process.exit(res.ok ? 0 : 1);
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exit(2);
  }
}
