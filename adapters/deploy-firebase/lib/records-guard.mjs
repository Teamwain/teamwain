// Ported from <upstream> scripts/release/lib/records-merge.mjs @ 52b4414123cebb8f1615b1d5020ae99dfb4d0db7 (UPSTREAM.md):
// the CONTENT part of the AUTO-1 guard (`fingerprintProblems`, `buildSaProblems`, the `mergeable` rule of `allowRecordsAutoMerge`,
// reading a file at the PR head). Upstream `record-pr.mjs` runs it before stamping and merging (`inspectRecordsPr`); review of PR #56:
// the port had dropped it, so a record PR with any content in the named file passed. Merging, rebasing and the build-account
// add-check of path A stay with the release train (#23).
// Generalised: the fingerprints directory and the build-account file come from `files.*` (no `deploy/...` constants).
import { FINGERPRINT_FORMAT } from './fingerprint.mjs';

const SHA_RE = /^[0-9a-f]{40}$/;
const HASH_RE = /^[0-9a-f]{8,64}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** GitHub computes `mergeable` asynchronously (POUCENI #861 upstream): growing pauses, ~3 min in total. */
export const MERGEABLE_WAIT_MS = Object.freeze([3000, 5000, 8000, 13000, 20000, 30000, 30000, 30000, 30000]);

/** Content check of `<fingerprintsDir>/<codebase>.json`. @returns reasons (empty = valid) */
export function fingerprintProblems(path, text, fingerprintsDir) {
  let json;
  try { json = JSON.parse(text); } catch { return [`${path}: not valid JSON`]; }
  if (!isPlainObject(json)) return [`${path}: the root must be an object`];
  const out = [];
  if (json.format !== FINGERPRINT_FORMAT) out.push(`${path}: format must be ${FINGERPRINT_FORMAT} (is ${JSON.stringify(json.format)})`);
  if (typeof json.commit !== 'string' || !SHA_RE.test(json.commit)) out.push(`${path}: commit must be a 40-character hash`);
  if (typeof json.recordedAt !== 'string' || !ISO_RE.test(json.recordedAt) || Number.isNaN(Date.parse(json.recordedAt))) out.push(`${path}: recordedAt must be an ISO time (…Z)`);
  const codebase = path.slice(`${fingerprintsDir}/`.length, -'.json'.length);
  if (json.codebase !== codebase) out.push(`${path}: codebase in the file (${JSON.stringify(json.codebase)}) does not match the file name`);
  if (!isPlainObject(json.functions)) out.push(`${path}: functions must be an object`);
  else if (Object.values(json.functions).some((h) => typeof h !== 'string' || !HASH_RE.test(h))) out.push(`${path}: a function fingerprint must be a hex string`);
  return out;
}

/** Content check of the build-account list (`files.buildMigrated`: schemaVersion 1, array of function names). */
export function buildSaProblems(path, text) {
  let json;
  try { json = JSON.parse(text); } catch { return [`${path}: not valid JSON`]; }
  if (!isPlainObject(json)) return [`${path}: the root must be an object`];
  const out = [];
  if (json.schemaVersion !== 1) out.push(`${path}: schemaVersion must be 1`);
  if (typeof json.buildAccount !== 'string' || !json.buildAccount) out.push(`${path}: buildAccount is missing`);
  if (!Array.isArray(json.functions) || json.functions.some((f) => typeof f !== 'string' || !/^[A-Za-z0-9_]+$/.test(f))) out.push(`${path}: functions must be an array of function names`);
  else if (new Set(json.functions).size !== json.functions.length) out.push(`${path}: functions has duplicates`);
  return out;
}

/** Upstream rule: only `mergeable === true` may merge; null / undefined = GitHub does not know yet = not now. */
export function mergeableProblems(mergeable) {
  if (mergeable === false) return ['the PR conflicts with the base branch'];
  return mergeable === true ? [] : ['GitHub has not decided yet whether the PR can be merged'];
}

const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');
/** File content at a revision through the contents API (base64). '' = cannot be read (fail closed upstream). */
export async function fileAt(gh, path, ref) {
  const data = await gh.call('GET', `/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`);
  if (data?.type !== 'file' || data.encoding !== 'base64' || typeof data.content !== 'string') return '';
  return Buffer.from(data.content, 'base64').toString('utf8');
}

/** Content reasons for the record files of a PR at `sha`. Every file is read and checked; unreadable = a reason. */
export async function recordContentProblems(gh, paths, sha, { fingerprintsDir, buildMigrated = null }) {
  const reasons = [];
  for (const p of paths) {
    const text = await fileAt(gh, p, sha);
    if (!text) { reasons.push(`${p}: content cannot be read`); continue; }
    reasons.push(...(buildMigrated && p === buildMigrated ? buildSaProblems(p, text) : fingerprintProblems(p, text, fingerprintsDir)));
  }
  return reasons;
}
