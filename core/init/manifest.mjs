// core/init/manifest.mjs — `.teamwain/manifest.json`: which files `init` / `sync` wrote and the fingerprint of what they wrote.
// A file whose current fingerprint equals the recorded one was not touched by the user and may be updated by `sync`.
import { createHash } from 'node:crypto';
import { UPSTREAM_REPO } from '#core/update/constants.mjs';

export const MANIFEST_FILE = '.teamwain/manifest.json';
export const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/** `uses: <owner>/teamwain/<path>@<ref>` (the pin of the teamwain, in workflows and composite actions). */
const PIN_RE = new RegExp(`(uses:[ \\t]*${UPSTREAM_REPO.replace('/', '\\/')}\\/[A-Za-z0-9._/-]+@)[^\\s#'"]+`, 'g');
/** Stands in for the ref of every teamwain pin when a fingerprint is computed. */
export const PIN_PLACEHOLDER = '__PINNED__';

/**
 * T74a: fingerprint recorded in the manifest = sha256 of the text with the ref of every teamwain pin normalized, so a pin moved by Dependabot
 * (`...@v0.4.0` -> `...@v0.4.1`) does not look like an edit of the user. A text without a pin has the plain sha256 (old manifests stay valid).
 */
export const fingerprint = (text) => sha256(String(text).replace(PIN_RE, `$1${PIN_PLACEHOLDER}`));

/** Does the recorded value belong to this text? Accepts the old plain sha256 (manifests written before T74a) and the normalized fingerprint. */
export const matchesRecorded = (recorded, text) => {
  if (!recorded) return false;
  const e = typeof recorded === 'string' ? { sha256: recorded } : recorded;
  return e.sha256 === sha256(text) || (e.fingerprint ?? e.sha256) === fingerprint(text) || e.sha256 === fingerprint(text);
};

/**
 * Manifest entry of a written text: `sha256` stays the plain hash of the content (an older CLI compares it with the disk), `fingerprint` (pin-normalized,
 * T74a) is added only when it differs, i.e. when the text carries a Teamwain pin. A reader takes `fingerprint ?? sha256` (an old entry has no `fingerprint`).
 */
export const entryOf = (text) => { const fp = fingerprint(text); const sha = sha256(text); return fp === sha ? { sha256: sha } : { sha256: sha, fingerprint: fp }; };

/** Parses the manifest text; a missing manifest (null) = nothing recorded. An invalid one is an error (never a guess). */
export function parseManifest(text) {
  if (text === null) return { schemaVersion: 1, ref: null, files: {} };
  let m;
  try { m = JSON.parse(text); } catch (e) { throw new Error(`${MANIFEST_FILE} is not valid JSON: ${e.message}`); }
  if (m?.schemaVersion !== 1 || typeof m.files !== 'object' || m.files === null || Array.isArray(m.files)) throw new Error(`${MANIFEST_FILE}: unexpected shape`);
  for (const [path, e] of Object.entries(m.files)) if (!/^[0-9a-f]{64}$/.test(e?.sha256 ?? '')) throw new Error(`${MANIFEST_FILE}: bad fingerprint of ${path}`);
  for (const [path, e] of Object.entries(m.files)) if (e.fingerprint !== undefined && !/^[0-9a-f]{64}$/.test(e.fingerprint)) throw new Error(`${MANIFEST_FILE}: bad fingerprint of ${path}`);
  // T67: `own` = files that exist in the project and differ from the template: the project's own, `sync` never reports or touches them (until `sync --adopt`). Old manifests have none.
  if (m.own !== undefined && (!Array.isArray(m.own) || m.own.some((p) => typeof p !== 'string' || p in m.files))) throw new Error(`${MANIFEST_FILE}: "own" must be a list of paths that are not tracked files`);
  m.own ??= [];
  return m;
}

/** Manifest text (stable key order, trailing newline). `files`: { path: entry } (`entryOf`; a bare string = a plain sha256); `own` (T67): the project's own files, written only when there are some (an old manifest stays byte-identical). */
export function manifestText(ref, files, own = []) {
  const sorted = Object.fromEntries(Object.keys(files).sort().map((p) => [p, typeof files[p] === 'string' ? { sha256: files[p] } : files[p]]));
  return `${JSON.stringify({ schemaVersion: 1, ref, files: sorted, ...(own.length ? { own: [...new Set(own)].sort() } : {}) }, null, 2)}\n`;
}
