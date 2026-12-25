// Ported from <upstream> scripts/deploy/prepare-dotenv.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// A temporary dotenv file only for the time of the Firebase deploy (library part; the CLI is bin/prepare-dotenv.mjs). The repo has no `.env*`.
//
// WHY: without a dotenv file firebase-tools takes env variables over from the LIVE function: old values stay forever and new functions
// get nothing. A single line (`dotenvLine`, project data) switches the deploy to "env is what the repo says" (= nothing extra).
// The file `<codebase source>/.env.<projectId>` is created right before the Firebase deploy and removed right after it (`--cleanup`;
// `withDotenvUntilExit` for scripts that run the deploy themselves). Source of the paths = `firebase.json`. Only paths are ever printed.
//
// Generalisation: the file name derives from `adapterOptions.deploy-firebase.projectId` (upstream: the project of `.firebaserc`), the line
// is a REQUIRED parameter (no PM default, fail closed). Hardening (not upstream): the file is created 0600 with O_EXCL|O_NOFOLLOW,
// a symlink in its place is refused, and every codebase source must stay inside the project root.
import { closeSync, constants, existsSync, lstatSync, openSync, readFileSync, rmSync, unlinkSync, writeSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { realInside } from './options.mjs';

const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const LINE_RE = /^[A-Z][A-Z0-9_]*=[A-Za-z0-9_.-]+$/;

/** `.env.<projectId>` - the name firebase-tools reads. */
export function dotenvName(projectId) {
  if (typeof projectId !== 'string' || !PROJECT_ID_RE.test(projectId)) throw new Error('dotenv: a valid projectId is required (fail closed)');
  return `.env.${projectId}`;
}

/** The single dotenv line `NAME=value`; no default - a missing or odd line is an error. */
export function checkedLine(line) {
  if (typeof line !== 'string' || !LINE_RE.test(line)) throw new Error('dotenv: the dotenv line (NAME=value, upper-case name, no spaces or quotes) is required (fail closed)');
  return line;
}

/** Parse `firebase.json` (BOM tolerated) into its `functions[]` entries. */
export function readFunctionsConfig(root) {
  const file = join(root, 'firebase.json');
  if (!existsSync(file)) throw new Error(`firebase.json not found in ${root}`);
  const raw = readFileSync(file, 'utf8');
  const json = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
  return (Array.isArray(json.functions) ? json.functions : [json.functions]).filter(Boolean);
}

/** Codebases from firebase.json: `[{ codebase, dir }]` (optionally just one). The source dir must stay inside the root. */
export function listCodebases({ root, codebase } = {}) {
  if (!root) throw new Error('dotenv: root is required');
  const all = readFunctionsConfig(root).map((f) => {
    const rel = f.source || 'functions';
    return { codebase: f.codebase ?? 'default', dir: realInside(root, rel, `firebase.json functions source "${rel}"`) };
  });
  if (!codebase || codebase === 'all') return all;
  const one = all.filter((c) => c.codebase === codebase);
  if (!one.length) throw new Error(`codebase "${codebase}" is not in firebase.json`);
  return one;
}

/** Create the file 0600, never through a symlink; a stale regular file of an earlier killed run is replaced. */
function writeSecretFile(file, content) {
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (st?.isSymbolicLink()) throw new Error(`${file} is a symlink (refused)`);
  if (st && !st.isFile()) throw new Error(`${file} is not a regular file (refused)`);
  if (st) unlinkSync(file);
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { writeSync(fd, content); } finally { closeSync(fd); }
}

/** Write the dotenv into the source folder of every selected codebase. Returns the written paths. */
export function prepareDotenv({ root, codebase, projectId, line }) {
  const content = `${checkedLine(line)}\n`;
  const name = dotenvName(projectId);
  return listCodebases({ root, codebase }).map(({ dir }) => {
    const file = resolve(dir, name);
    writeSecretFile(file, content);
    return file;
  });
}

/** Remove ONLY the generated file (other dotenv files are left - check-functions-env reports them). Returns the removed paths. */
export function cleanupDotenv({ root, codebase, projectId }) {
  const name = dotenvName(projectId);
  const removed = [];
  for (const { dir } of listCodebases({ root, codebase })) {
    const file = resolve(dir, name);
    if (lstatSync(file, { throwIfNoEntry: false })) { rmSync(file, { force: true }); removed.push(file); }
  }
  return removed;
}

/**
 * For scripts that run the Firebase deploy themselves: write the dotenv and register the cleanup on every process end (`exit` is synchronous,
 * so it also runs after `process.exit()` in the middle of the steps; SIGINT / SIGTERM trigger it too).
 */
export function withDotenvUntilExit(opts) {
  const files = prepareDotenv(opts);
  const clean = () => { try { cleanupDotenv(opts); } catch { /* the cleanup must not hide the original error */ } };
  process.on('exit', clean);
  // Shell convention: 128 + signal number (SIGINT 2 -> 130, SIGTERM 15 -> 143).
  for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.on(sig, () => { clean(); process.exit(code); });
  return files;
}
