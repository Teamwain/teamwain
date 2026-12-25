// core/update/version.mjs - which version of teamwain a project pins and what has to change (T12c). Pure: text in, text / lists out.
// Exact tags `vX.Y.Z` are compared as versions. T24a (#565): a full SHA moves to the commit of the latest release (`latestSha`) only when it is provably
// older: the commit of an older release tag (`olderShas`) or a `# vX.Y.Z` note that is older. Any other SHA is only reported (`unknown`), never moved.
// A moving `vX` follows the releases by itself and is never touched (doctor warns about it: `teamwain-pin`).
import { UPSTREAM_REPO } from './constants.mjs';
import { LIB_NAMES_SINCE, compareLibTags, hasOldLibUses, renameLibUses } from '#core/rename/lib-names.mjs';

const SEMVER_TAG = /^v(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/;
export const SHA_PIN = /^[0-9a-f]{40}$/;
const SLUG = UPSTREAM_REPO.replace('/', '\\/');
/** A SHA pin and its optional trailing `# vX.Y.Z` note (written by rewritePins, so a person sees which release the SHA is). */
const SHA_LINE_RE = new RegExp(`(^[ \\t]*(?:-[ \\t]+)?uses:[ \\t]*${SLUG}\\/[A-Za-z0-9._/-]+@)([0-9a-f]{40})([ \\t]+#[ \\t]*v\\d+\\.\\d+\\.\\d+\\b)?([^\\n]*)$`, 'gm');
const USES_RE = new RegExp(`(^[ \\t]*(?:-[ \\t]+)?uses:[ \\t]*${UPSTREAM_REPO.replace('/', '\\/')}\\/[A-Za-z0-9._/-]+@)([^\\s#'"]+)`, 'gm');

/** `v1.2.3` -> `[1, 2, 3]`; anything else -> `null`. */
export const parseTag = (tag) => { const m = SEMVER_TAG.exec(String(tag ?? '')); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };

/** -1 / 0 / 1, or `null` when one of them is not an exact tag. */
export function compareTags(a, b) {
  const x = parseTag(a);
  const y = parseTag(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/** Every ref the text pins the teamwain to (`uses: <owner>/teamwain/...@REF`). */
export const pinsOf = (text) => [...String(text ?? '').matchAll(USES_RE)].map((m) => m[2]);

/** True when some installed workflow pins teamwain to a full SHA (only then the commit of the latest release is looked up). */
export const hasShaPins = (files) => files.some(({ text }) => pinsOf(text).some((r) => SHA_PIN.test(r)));

/** The `# vX.Y.Z` note of a SHA pin against `latest`: -1 / 0 / 1, `null` = no note. */
const noteOrder = (note, latest) => (note ? compareTags(note.replace(/^[ \t]+#[ \t]*/, ''), latest) : null);
/** 'move' = provably an older release; 'keep' = the latest one, or noted as newer (never moved back); 'unknown' = nothing says which release it is. */
function shaState(ref, note, latest, latestSha, olderShas) {
  const order = noteOrder(note, latest);
  if (ref === latestSha || order === 1) return 'keep';
  return olderShas?.has(ref) || order === -1 ? 'move' : 'unknown';
}

/**
 * What has to change for the `latest` tag.
 * @param {{ name: string, text: string }[]} files installed workflow files
 * @param {string} latest tag of the newest release
 * @param {{ latestSha?: string|null, olderShas?: Set<string>|null }} [o] commit of the newest release (without it SHA pins are left alone) and the commits of older releases
 * @returns {{ status: 'none'|'current'|'outdated', current: string|null, outdated: { file: string, old: string, count: number, to: string, oldNames?: true }[], unknown?: { file: string, sha: string }[] }}
 *   `unknown` = SHA pins that are neither the latest release nor provably older
 *   `oldNames` (SHA pins) = the file still calls `teamwain-<x>.yml` (a SHA does not tell its version); `none` = no exact pin to compare (nothing to do); `current` = every exact pin is the latest or newer; `current` (field) = the OLDEST exact pin
 *   (a tag, or the SHA when only SHA pins are behind); `to` = what the person writes instead of `old` (the tag, or the SHA of the release)
 */
export function classifyPins(files, latest, { latestSha = null, olderShas = null } = {}) {
  const outdated = [];
  const unknown = [];
  const sha = SHA_PIN.test(latestSha ?? '') ? latestSha : null;
  let oldest = null;
  let oldSha = null;
  let seen = false;
  for (const { name, text } of files) {
    const pins = pinsOf(text);
    const old = pins.filter((r) => parseTag(r));
    const shas = sha ? [...String(text).matchAll(SHA_LINE_RE)].map((m) => ({ ref: m[2], state: shaState(m[2], m[3], latest, sha, olderShas) })) : [];
    if (old.length || shas.length) seen = true;
    const behind = old.filter((r) => compareTags(r, latest) === -1);
    for (const r of behind) if (oldest === null || compareTags(r, oldest) === -1) oldest = r;
    // the oldest pin of the file is the one the person sees in the step ("replace X by Y")
    if (behind.length) outdated.push({ file: name, old: behind.reduce((a, b) => (compareTags(b, a) === -1 ? b : a)), count: behind.length, to: latest });
    for (const ref of new Set(shas.filter((s) => s.state === 'unknown').map((s) => s.ref))) unknown.push({ file: name, sha: ref });
    const shaBehind = shas.filter((s) => s.state === 'move').map((s) => s.ref);
    if (shaBehind.length) { oldSha ??= shaBehind[0]; outdated.push({ file: name, old: shaBehind[0], count: shaBehind.length, to: sha, ...(hasOldLibUses(text) ? { oldNames: true } : {}) }); }
  }
  if (!seen) return { status: 'none', current: null, outdated: [] };
  const rest = unknown.length ? { unknown } : {};
  return outdated.length ? { status: 'outdated', current: oldest ?? oldSha, outdated, ...rest } : { status: 'current', current: null, outdated: [], ...rest };
}

/**
 * The text with every exact pin older than `latest` moved to it (other refs and every other byte stay).
 * T63e (#622): crossing the rename (pin older than LIB_NAMES_SINCE, `latest` at or after it) also repoints the file name of that `uses:` to `teamwain-lib-<x>.yml`
 * in the same step: the new release has no `teamwain-<x>.yml`. A pin that stays on the same side of the boundary keeps its name.
 * T24a (#565): with `latestSha` a provably older SHA pin (see `classifyPins`) moves to that commit and gets the note `# <latest>` (an old note is replaced, another comment is kept);
 * a SHA moving to a release at or after LIB_NAMES_SINCE gets the `teamwain-lib-` name too (that commit has no other).
 */
export function rewritePins(text, latest, { latestSha = null, olderShas = null } = {}) {
  const out = String(text).replace(USES_RE, (all, head, ref) => {
    if (compareTags(ref, latest) !== -1) return all;
    const crosses = compareLibTags(ref, LIB_NAMES_SINCE) === -1 && compareLibTags(latest, LIB_NAMES_SINCE) !== -1;
    return crosses ? renameLibUses(`${head}${latest}`) : `${head}${latest}`;
  });
  if (!SHA_PIN.test(latestSha ?? '')) return out;
  const libNames = compareLibTags(latest, LIB_NAMES_SINCE) !== -1;
  return out.replace(SHA_LINE_RE, (all, head, ref, note, rest) => {
    if (shaState(ref, note, latest, latestSha, olderShas) !== 'move') return all;
    const h = libNames ? renameLibUses(`${head}${latest}`).slice(0, -latest.length) : head;
    // a person's own trailing comment stays (then without the note); an old note or nothing gets the note (the \r of a CRLF file stays)
    if (note || !rest.trim()) return `${h}${latestSha} # ${latest}${note ? rest : /\r?$/.exec(rest)[0]}`;
    return `${h}${latestSha}${rest}`;
  });
}
