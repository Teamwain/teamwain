// T96i (#992): runs the Python tests of the code in `templates/blocks/<id>/files/` from `npm test` (so in CI too). Rules for people: templates/README.md.
// No Python here = the test is SKIPPED with the reason, never passed. Packages only from a text with exact versions and hashes, downloaded in the workflow CI or on request (no pip or no download = skipped too); a failed download or hash is a failure.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const CACHE = join(ROOT, 'node_modules', '.cache', 'teamwain-block-python');
/** The oldest Python the tests take (Ubuntu 22.04 of an own runner). */
export const MIN_PYTHON = [3, 10];
/** Time limits: a download, and one run of a test that hangs (the longest, the check and the kit of T96j, take 8 to 10 s alone and about four times as long on the busy runner: split a longer one). */
export const INSTALL_TIMEOUT_MS = 55_000;
export const RUN_TIMEOUT_MS = 60_000;

/** @returns {{ python: string, version: string } | { why: string }} `TEAMWAIN_BLOCKS_PYTHON` = the only command that is tried */
export function findPython(env = process.env) {
  const tried = env.TEAMWAIN_BLOCKS_PYTHON ? [env.TEAMWAIN_BLOCKS_PYTHON] : ['python3', 'python'];
  for (const python of tried) {
    const version = spawnSync(python, ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], { encoding: 'utf8' }).stdout?.trim() ?? '';
    const [major, minor] = version.split('.').map(Number);
    if (major === MIN_PYTHON[0] && minor >= MIN_PYTHON[1]) return { python, version };
  }
  return { why: `NOT TESTED: no Python ${MIN_PYTHON.join('.')} or newer here (tried ${tried.join(', ')})` };
}

/** Throws unless every requirement is `name==version` with at least one sha256: pip then takes no other file. */
export function checkPinned(requirements) {
  const items = requirements.replace(/\\\r?\n/g, ' ').split('\n').map((l) => l.replace(/(^|\s)#.*$/, '').trim()).filter(Boolean);
  if (!items.length) throw new Error('no requirement');
  for (const item of items) if (!/^[A-Za-z0-9._-]+==[A-Za-z0-9.+!]+(?:\s*;[^#]*?)?(?:\s+--hash=sha256:[0-9a-f]{64})+$/.test(item)) throw new Error(`not an exact version with a sha256: ${item.slice(0, 80)}`);
}

/** The only workflow that downloads packages (pull requests and `main`): no deploy or release may depend on PyPI. */
export const CI_WORKFLOW = '.github/workflows/ci.yml';
/** May packages be downloaded? In that workflow, elsewhere only on request, so `npm test` works offline. */
export const mayDownload = (env = process.env) => (env.GITHUB_ACTIONS === 'true' && (env.GITHUB_WORKFLOW_REF ?? '').includes(`/${CI_WORKFLOW}@`)) || env.TEAMWAIN_BLOCKS_PACKAGES === '1';

/** Why packages cannot be installed here, or null. `offline` = the caller has the wheels, nothing is downloaded. */
function noPackages(python, offline, env) {
  if (!offline && !mayDownload(env)) return 'NOT TESTED: packages are downloaded only in the workflow CI or with TEAMWAIN_BLOCKS_PACKAGES=1';
  return spawnSync(python, ['-m', 'pip', '--version'], { encoding: 'utf8', timeout: RUN_TIMEOUT_MS }).status === 0 ? null : 'NOT TESTED: no pip in this Python';
}

/**
 * Installs the pinned packages into a folder of their own; the same text is installed once. Throws when pip fails.
 * Every test with packages gets them here, so it cannot miss the reason to skip: `if (packages.why) return t.skip(packages.why)`.
 * Ready-made wheels only (`--only-binary`): no code of a package runs during the installation.
 * @returns {{ dir: string } | { why: string }}
 */
export function installPackages({ python, version }, requirements, { cache = CACHE, wheels, env = process.env } = {}) {
  checkPinned(requirements);
  const why = noPackages(python, Boolean(wheels), env);
  if (why) return { why };
  const target = join(cache, `${version}-${createHash('sha256').update(requirements).digest('hex').slice(0, 16)}`);
  if (existsSync(target)) return { dir: target };
  mkdirSync(cache, { recursive: true });
  const work = mkdtempSync(join(cache, 'new-'));
  try {
    const file = join(work, 'requirements.txt');
    const packages = join(work, 'packages');
    writeFileSync(file, requirements);
    const r = spawnSync(python, ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '--require-hashes', '--no-deps', '--only-binary=:all:', '--target', packages, ...(wheels ? ['--no-index', '--find-links', wheels] : []), '-r', file], { encoding: 'utf8', timeout: INSTALL_TIMEOUT_MS });
    if (r.status !== 0) throw new Error(`the packages were not installed (${r.error?.code ?? `exit ${r.status}`}): ${(r.stderr ?? '').trim().slice(-600)}`);
    try { renameSync(packages, target); } catch (e) { if (!existsSync(target)) throw e; } // another test process was faster
    return { dir: target };
  } finally { rmSync(work, { recursive: true, force: true }); }
}

/** Runs Python with `paths` to import from. `-B`: no `__pycache__` next to the files of a block. */
export const runPython = ({ python }, args, paths = []) => spawnSync(python, ['-B', '-s', ...args], { encoding: 'utf8', timeout: RUN_TIMEOUT_MS, env: { ...process.env, PYTHONPATH: paths.join(delimiter) } });

/** Did a unittest script really test something? An empty run and a run with skipped tests are not a pass. @returns {string|null} what is wrong */
export function unittestProblem({ status, stderr = '', error }) {
  if (error || status !== 0) return `${error?.message ?? `exit ${status}`}\n${stderr}`;
  if (!/^Ran [1-9]\d* tests? in /m.test(stderr)) return `no test ran\n${stderr}`;
  return /^OK$/m.test(stderr.trimEnd()) ? null : `a part was skipped\n${stderr}`;
}
