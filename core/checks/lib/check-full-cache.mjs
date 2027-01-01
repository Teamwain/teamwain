// Ported from <upstream> scripts/lib/checkFullCache.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/lib/checkFullCache.mjs — cache výsledku `check:full` podle git STROMU.
//
// PROČ: `check:full` trvá 224–350 s. Stejný strom (např. po prázdném
// `[docs-skip]` commitu, po opakovaném pushi, po merge-pr.sh nad tím, co už
// prošlo) nemá smysl kontrolovat znovu. Razítko `.git/check-full-pass/<tree-sha>`
// se zapíše jen po ÚPLNÉM úspěchu a platí jen když se nezměnilo nic, co by mohlo
// změnit výsledek: samotné skripty kontrol a HEAD APP repa (nástroje docs-verify
// žijí tam).
//
// 🔴 Razítko se čte i zapisuje JEN nad čistým pracovním stromem. Strom (tree-sha)
// popisuje commit; kontroly ale běží nad pracovním adresářem. S neuloženou
// změnou by razítko potvrdilo něco jiného, než co se testovalo.
//
// 🔴 The stamp is signed (SEC-RAZITKO-HMAC, #1258). Field `mac` = HMAC-SHA256 with a key OUTSIDE the repo (`~/.config/teamwain-check-full/stamp.key`,
// Windows `%APPDATA%\teamwain-check-full\stamp.key`; another path only via the `keyFile` parameter — tests, never an environment variable) over the
// canonical JSON { time, tree, scripts, appHead, mode }. Without the key a stamp cannot be made, so a test or script from a PR cannot write a stamp for
// an arbitrary tree. The key is created by the first `writeStamp` (directory 0700, file 0600, 32 random bytes hex). Before reading it is verified (POSIX):
// neither the directory nor the file is a symlink, both belong to the current uid and have no group/other rights. A missing / unsafe key or a stamp
// without a valid `mac` is always a miss (fail closed → full run), never a hit. The key is never printed or logged.
// ⚠️ Known limit (same as upstream): HMAC only stops a forged stamp WITHOUT the key and moving a stamp to another tree. It does not protect against code
// from a PR running under the key owner's uid.

import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';

export const STAMP_DIR_NAME = 'check-full-pass';
export const MAX_AGE_DAYS = 7;


// Review of PR #32: the gate imports core/config, core/gate, core/findings…, so the whole teamwain code (core/**, schemas/**) is its version.
const CODE_ROOT = join(import.meta.dirname, '..', '..', '..');
const CODE_DIRS = [join(CODE_ROOT, 'core'), join(CODE_ROOT, 'schemas')];

/** Every code file of teamwain (core/**, schemas/**; tests and fixtures excluded): changing anything the gate runs invalidates stamps. */
function codeFilesIn(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === '__tests__' || e.name === 'fixtures') return [];
    const p = join(dir, e.name);
    return e.isDirectory() ? codeFilesIn(p) : /\.(mjs|json)$/.test(e.name) ? [p] : [];
  });
}
function gateCodeFiles() {
  return CODE_DIRS.flatMap(codeFilesIn).sort();
}

/** Files whose content defines the "version of the check scripts": gate code, the project's checks list, its config and package.json. */
export function scriptFiles(repoRoot, projectFiles = []) {
  return [...gateCodeFiles(), ...projectFiles.map((f) => join(repoRoot, f)), join(repoRoot, 'package.json')];
}

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    env: cleanGitEnv(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** Adresář razítek: ve společném .git (sdílený se všemi worktrees). */
export function stampDir(repoRoot) {
  const common = git(repoRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  return join(common, STAMP_DIR_NAME);
}

export function treeSha(repoRoot) {
  return git(repoRoot, ['rev-parse', 'HEAD^{tree}']);
}

/** Čistý = ani změněné, ani nové (neignorované) soubory. */
export function isTreeClean(repoRoot) {
  return git(repoRoot, ['status', '--porcelain']) === '';
}

export function scriptsHash(repoRoot, projectFiles = []) {
  const h = createHash('sha256');
  for (const f of scriptFiles(repoRoot, projectFiles)) {
    h.update(relative(f.startsWith(repoRoot) ? repoRoot : CODE_ROOT, f)); // file label
    h.update('\0');
    h.update(existsSync(f) ? readFileSync(f) : '<missing>');
    h.update('\0');
  }
  return h.digest('hex');
}

/**
 * Combined HEAD of the sibling repos (`{ NAME: absolutePath }`). No siblings declared = 'n/a' (stamp depends on nothing else);
 * a declared sibling that is missing or unreadable = 'none' (such a stamp is never written and never matches).
 */
export function appHead(siblings = {}) {
  const names = Object.keys(siblings).sort();
  if (names.length === 0) return 'n/a';
  const heads = [];
  for (const n of names) {
    if (!siblings[n]) return 'none';
    try { heads.push(`${n}=${git(siblings[n], ['rev-parse', 'HEAD'])}`); } catch { return 'none'; }
  }
  return heads.join(';');
}

/** Smaže razítka starší než MAX_AGE_DAYS. Vrací počet smazaných. */
export function pruneStamps(repoRoot, now = Date.now()) {
  const dir = stampDir(repoRoot);
  if (!existsSync(dir)) return 0;
  let removed = 0;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    try {
      if (now - statSync(p).mtimeMs > MAX_AGE_DAYS * 86400_000) {
        unlinkSync(p);
        removed++;
      }
    } catch { /* souběžný běh už smazal — nevadí */ }
  }
  return removed;
}

/**
 * TRAIN-FAST-1: dva druhy razítka.
 *   'full' (výchozí) = prošla CELÁ sada včetně jestu funkcí a test:rules. Soubor `<strom>`.
 *   'docs'           = prošla sada BEZ jestu a test:rules (jen pro PR třídy docs, viz core/gate/gate-risk.mjs). Soubor `<strom>.docs`.
 * 🔴 Razítko docs NIKDY nenahradí full: `lookupStamp(…, 'full')` čte jen soubor `<strom>`, takže merge-pr.sh a každá
 * brána bez `--docs-only` ho nevidí. Naopak full razítko stačí i pro docs (je to přísnější sada).
 */
export const STAMP_MODES = ['full', 'docs'];

const stampFile = (dir, tree, mode) => join(dir, mode === 'docs' ? `${tree}.docs` : tree);

// ── Key and signature of the stamp ───────────────────────────────────────────────────────────────────────────────────────────────────────

export const STAMP_KEY_DIR_NAME = 'teamwain-check-full';

/** Default key path (outside the repo and `.git/`). It can only be overridden by the `keyFile` parameter. */
export function stampKeyPath() {
  if (process.platform === 'win32') return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), STAMP_KEY_DIR_NAME, 'stamp.key');
  return join(homedir(), '.config', STAMP_KEY_DIR_NAME, 'stamp.key');
}

export class UnsafeKeyError extends Error {}

const KEY_RE = /^[0-9a-f]{64}$/;

/** Verifies the directory and the key file (lstat): not a symlink; on POSIX owner = `ownerUid` and no rights for group/others. */
function assertSafe(path, ownerUid, what) {
  const st = lstatSync(path);
  if (st.isSymbolicLink()) throw new UnsafeKeyError(`${what} klíče razítka je symlink`);
  if (process.platform === 'win32') return;
  if (st.uid !== ownerUid) throw new UnsafeKeyError(`${what} klíče razítka patří jinému uživateli (uid ${st.uid})`);
  if ((st.mode & 0o077) !== 0) throw new UnsafeKeyError(`${what} klíče razítka má práva pro skupinu/ostatní (${(st.mode & 0o777).toString(8)})`);
}

function readKey(keyFile, ownerUid) {
  assertSafe(dirname(keyFile), ownerUid, 'adresář');
  assertSafe(keyFile, ownerUid, 'soubor');
  const hex = readFileSync(keyFile, 'utf8').trim();
  if (!KEY_RE.test(hex)) throw new UnsafeKeyError('soubor klíče razítka nemá platný obsah');
  return Buffer.from(hex, 'hex');
}

/**
 * Loads the key; with `create` it creates it on first use. Returns a Buffer, or null (missing and no `create`). An unsafe key = UnsafeKeyError.
 * Creation is atomic: the content goes to a temp file (`wx`, 0600) and `link` publishes it under the key name; on EEXIST (a concurrent run was first)
 * the temp file is removed and the winner's key is read — never a half-written file.
 */
export function loadOrCreateKey({ keyFile = stampKeyPath(), create = false, ownerUid = process.getuid?.() } = {}) {
  try {
    return readKey(keyFile, ownerUid);
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
    if (!create) return null;
  }
  mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
  const tmp = `${keyFile}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(tmp, randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 });
  try {
    linkSync(tmp, keyFile);
  } catch (err) {
    if (err?.code !== 'EEXIST') throw err;
  } finally {
    try { unlinkSync(tmp); } catch { /* already removed */ }
  }
  return readKey(keyFile, ownerUid);
}

/** HMAC-SHA256 (hex) over the canonical JSON — fixed key order, `mac` is not signed. */
export function stampMac(key, stamp) {
  const canonical = JSON.stringify({ time: stamp.time, tree: stamp.tree, scripts: stamp.scripts, appHead: stamp.appHead, mode: stamp.mode });
  return createHmac('sha256', key).update(canonical, 'utf8').digest('hex');
}

function macOk(key, stamp) {
  if (typeof stamp.mac !== 'string' || !/^[0-9a-f]{64}$/.test(stamp.mac)) return false;
  return timingSafeEqual(Buffer.from(stamp.mac, 'hex'), Buffer.from(stampMac(key, stamp), 'hex'));
}

export function writeStamp(repoRoot, siblings, now = new Date(), mode = 'full', projectFiles = [], { keyFile, ownerUid } = {}) {
  if (!STAMP_MODES.includes(mode)) throw new Error(`neznámý druh razítka: ${mode}`);
  let key;
  try {
    key = loadOrCreateKey({ keyFile, create: true, ownerUid });
  } catch (err) {
    throw new Error(`klíč razítka není bezpečný — razítko se nezapíše (${err.message})`);
  }
  const dir = stampDir(repoRoot);
  mkdirSync(dir, { recursive: true });
  const stamp = {
    time: now.toISOString(),
    tree: treeSha(repoRoot),
    scripts: scriptsHash(repoRoot, projectFiles),
    appHead: appHead(siblings),
    mode,
  };
  stamp.mac = stampMac(key, stamp);
  writeFileSync(stampFile(dir, stamp.tree, mode), JSON.stringify(stamp, null, 2) + '\n');
  return stamp;
}

/**
 * Výsledek: { hit: true, stamp } nebo { hit: false, reason }.
 * Razítko sedí jen když: čistý strom, existuje soubor pro tento strom,
 * hash skriptů i APP head souhlasí, a APP repo vůbec je.
 */
export function lookupStamp(repoRoot, siblings, mode = 'full', projectFiles = [], { keyFile, ownerUid } = {}) {
  if (!STAMP_MODES.includes(mode)) return { hit: false, reason: `neznámý druh razítka: ${mode}` };
  if (!isTreeClean(repoRoot)) return { hit: false, reason: 'pracovní strom není čistý' };
  const current = appHead(siblings);
  if (current === 'none') return { hit: false, reason: 'sibling repo not found' };
  const dir = stampDir(repoRoot);
  const tree = treeSha(repoRoot);
  // Pro docs stačí docs i full razítko (full je přísnější); pro full jen full.
  const candidates = mode === 'docs' ? ['full', 'docs'] : ['full'];
  let reason = 'pro tento strom razítko není';
  let key;
  for (const m of candidates) {
    const file = stampFile(dir, tree, m);
    if (!existsSync(file)) continue;
    if (key === undefined) {
      // Reading NEVER creates the key: a missing key = no valid stamp.
      try { key = loadOrCreateKey({ keyFile, create: false, ownerUid }); } catch { return { hit: false, reason: 'klíč razítka není bezpečný' }; }
      if (!key) return { hit: false, reason: 'chybí klíč razítka' };
    }
    let stamp;
    try {
      stamp = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      reason = 'razítko je poškozené';
      continue;
    }
    // POUCENI(#1258): a stamp without a valid `mac` is never accepted — otherwise a test from a PR (running inside check:full) writes its own stamp for any tree.
    // The signature is verified BEFORE all other fields and covers `mode` and `tree` too.
    if (stamp?.mac === undefined) { reason = 'razítko není podepsané'; continue; }
    if (!macOk(key, stamp)) { reason = 'podpis razítka nesedí'; continue; }
    // Razítko bez pole `mode` je ze staré doby, kdy existovalo jen full. Obsah musí sedět se souborem, do kterého patří.
    if ((stamp.mode ?? 'full') !== m) { reason = 'razítko nesedí s druhem svého souboru'; continue; }
    if (stamp.scripts !== scriptsHash(repoRoot, projectFiles)) { reason = 'změnily se check skripty'; continue; }
    if (stamp.appHead !== current) { reason = 'sibling repo HEAD changed'; continue; }
    // A signed stamp of another tree copied under this tree's name (replay) is not valid.
    if (stamp.tree !== tree) { reason = 'razítko patří jinému stromu'; continue; }
    return { hit: true, stamp };
  }
  return { hit: false, reason };
}

