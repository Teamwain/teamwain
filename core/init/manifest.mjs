// core/init/manifest.mjs — `.teamwain/manifest.json`: which files `init` / `sync` wrote and the fingerprint of what they wrote.
// `wrote` (T94h1, #921): `true` = the file did not exist and Teamwain wrote it, so `takeover remove` may delete it; `false` = it was here before us, a file of the project.
// No mark = we do not know = the file stays, and so does the manifest (an older version drops marks when it writes the manifest).
// A file whose current fingerprint equals the recorded one was not touched by the user and may be updated by `sync`.
import { createHash } from 'node:crypto';
import { UPSTREAM_REPO } from '#core/update/constants.mjs';

// T94j: `takenOver` = the project was taken over (core/init/takeover-state.mjs). Such a manifest has the version TAKEN_OVER_VERSION: an older Teamwain, which would lose the mark and install everything, refuses it.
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
 * `wrote` (T94h1): true = the file was missing before Teamwain wrote it, false = it was here before the installation, undefined = not known (no mark is written).
 */
export const entryOf = (text, wrote) => { const fp = fingerprint(text); const sha = sha256(text); return { sha256: sha, ...(fp === sha ? {} : { fingerprint: fp }), ...(typeof wrote === 'boolean' ? { wrote } : {}) }; };

/** Is it certain that Teamwain created the file of this entry? */
export const wroteIt = (entry) => entry?.wrote === true;
/** Is it certain that the file was in the project before Teamwain? */
export const wasHere = (entry) => entry?.wrote === false;

/** The settings without the visibility of the repository, which `setup` adds right after the installation (core/setup/visibility.mjs): that line is ours, not an edit of a person. */
const withoutVisibility = (text) => text.replace(/("project"\s*:\s*\{\s*)"private": (?:true|false),\s+/, '$1');
/** `matchesRecorded` for the settings (teamwain.config.json): used by a repeated installation and by the removal, so both mean the same by "nobody edited them". */
export const matchesSettings = (entry, text) => matchesRecorded(entry, text) || matchesRecorded(entry, withoutVisibility(text));

/**
 * T94h1: `later` = fingerprint of what Teamwain itself wrote into the file after the installation (the rights of a team, core/setup/steps/team.mjs). Only the removal reads it:
 * for `sync` the file counts as changed (`matchesRecorded` ignores it), so a newer template never overwrites that content. `sync` drops it when it writes the file.
 */
export const matchesLater = (entry, text) => entry?.later !== undefined && entry.later === fingerprint(text);
/** The entry after our later write of `after` over `before`; null = `before` is not certainly ours (no mark, or a person edited it), so nothing may be recorded. */
export const laterEntry = (entry, before, after) => (wroteIt(entry) && (matchesRecorded(entry, before) || matchesLater(entry, before)) ? { ...entry, later: fingerprint(after) } : null);

const PLAIN_VERSION = 1;
const TAKEN_OVER_VERSION = 2;
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isHash = (v) => /^[0-9a-f]{64}$/.test(v);
/** The first path whose entry has a damaged fingerprint. */
const badEntry = (entries) => Object.entries(entries).find(([, e]) => !isHash(e?.sha256 ?? '') || ['fingerprint', 'later'].some((k) => e[k] !== undefined && !isHash(e[k])))?.[0];

/** Parses the manifest text; a missing manifest (null) = nothing recorded. An invalid one is an error (never a guess). */
export function parseManifest(text) {
  if (text === null) return { schemaVersion: PLAIN_VERSION, ref: null, files: {}, own: [], extras: {}, takenOver: false, emptyFolders: [] };
  let m;
  try { m = JSON.parse(text); } catch (e) { throw new Error(`${MANIFEST_FILE} is not valid JSON: ${e.message}`); }
  const takenOver = m?.schemaVersion === TAKEN_OVER_VERSION && m.takenOver === true;
  if ((!takenOver && (m?.schemaVersion !== PLAIN_VERSION || m.takenOver !== undefined)) || !isMap(m.files) || (m.extras !== undefined && !isMap(m.extras))) throw new Error(`${MANIFEST_FILE}: unexpected shape`);
  // T94h1: `extras` = files Teamwain wrote that `sync` does not manage (settings, template values, chat files, a first package.json). Not in `files`: `sync` would report them as orphans.
  m.extras ??= {};
  const bad = badEntry(m.files) ?? badEntry(m.extras);
  if (bad !== undefined) throw new Error(`${MANIFEST_FILE}: bad fingerprint of ${bad}`);
  // T67: `own` = files that exist in the project and differ from the template: the project's own, `sync` never reports or touches them (until `sync --adopt`). Old manifests have none.
  if (m.own !== undefined && (!Array.isArray(m.own) || m.own.some((p) => typeof p !== 'string' || p in m.files))) throw new Error(`${MANIFEST_FILE}: "own" must be a list of paths that are not tracked files`);
  m.own ??= [];
  m.takenOver = takenOver;
  // T94k: folders that were in the project and empty before the takeover: the removal leaves them. An older Teamwain drops the list and deletes them.
  if (m.emptyFolders !== undefined && (!Array.isArray(m.emptyFolders) || m.emptyFolders.some((p) => typeof p !== 'string'))) throw new Error(`${MANIFEST_FILE}: "emptyFolders" must be a list of paths`);
  m.emptyFolders ??= [];
  return m;
}

/** Manifest text (stable key order, trailing newline). `files`: { path: entry } (`entryOf`; a bare string = a plain sha256); `own` (T67): the project's own files, `extras` (T94h1) likewise: both are written only when there are some (an old manifest stays byte-identical). */
export function manifestText(ref, files, own = [], extras = {}, takenOver = false, emptyFolders = []) {
  const sorted = (entries) => Object.fromEntries(Object.keys(entries).sort().map((p) => [p, typeof entries[p] === 'string' ? { sha256: entries[p] } : entries[p]]));
  return `${JSON.stringify({ ...(takenOver ? { schemaVersion: TAKEN_OVER_VERSION, takenOver } : { schemaVersion: PLAIN_VERSION }), ref, files: sorted(files), ...(own.length ? { own: [...new Set(own)].sort() } : {}), ...(Object.keys(extras).length ? { extras: sorted(extras) } : {}), ...(emptyFolders.length ? { emptyFolders: [...new Set(emptyFolders)].sort() } : {}) }, null, 2)}\n`;
}
