// core/rename/lib-names.mjs — T63e (#622): the library (reusable) workflows of Teamwain are `.github/workflows/teamwain-lib-<x>.yml`, so that they do not
// share a file name with the caller that `teamwain init` installs into a project (`.github/workflows/teamwain-<x>.yml`, from templates/workflows/<x>.yml).
// This is the ONE list of the names (a test pins it against templates/** and .github/workflows/**); `teamwain migrate` uses it to repoint `uses:` references
// of projects installed before (`…/teamwain-<x>.yml@ref` → `…/teamwain-lib-<x>.yml@ref`). The installed files keep their names.
// A release OLDER than LIB_NAMES_SINCE has no teamwain-lib-* files: a pin to such an exact tag must keep the old name (change the pin first, then `teamwain migrate --apply`).

/** The `<x>` of every library workflow that a caller template in templates/workflows/ calls. */
export const LIB_WORKFLOWS = Object.freeze([
  'ack',
  'after-push',
  'agent-session',
  'agent-session-google',
  'ai-stall',
  'approve',
  'b-tap',
  'brake-train',
  'branches-cleanup',
  'canary',
  'captain',
  'ci-manual',
  'codex-login',
  'codex-session',
  'day-summary',
  'dead-code',
  'deploy-admin-fn',
  'deploy-command',
  'deploy-functions',
  'deploy-hosting',
  'deploy-hosting-rollback',
  'deploy-manual-gate',
  'deploy-new-fn',
  'deploy-prod-read',
  'deploy-rules',
  'dispatch-tick',
  'fingerprints-check',
  'flake-hunt',
  'help',
  'hotfix',
  'master-health',
  'mobile-release-reply-tap',
  'mobile-release-request',
  'mobile-release-tap',
  'mobile-release-trial-tap',
  'newfn-request',
  'newfn-tap',
  'night-summary',
  'nightly',
  'office',
  'pr-health',
  'pr-tests',
  'prompt-label-sync',
  'review-record',
  'rules-tests',
  'security-probe',
  'setup-check',
  'ship-workflows',
  'takeover-compare',
  'takeover-inspect',
  'unblock-on-push',
  'undo',
  'update',
  'update-automerge',
  'window',
]);

/** The first release that carries the `teamwain-lib-*` files (one source for migrate, update and doctor). */
export const LIB_NAMES_SINCE = 'v0.4.0';

const TAG = /^v(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/;
const tagNums = (r) => { const m = TAG.exec(String(r ?? '')); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
/** -1 / 0 / 1 for two exact tags, `null` when one is not an exact `vX.Y.Z` tag (branch, SHA, moving `v0`, pre-release). */
export function compareLibTags(a, b) {
  const x = tagNums(a); const y = tagNums(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}
/** True for an exact tag older than LIB_NAMES_SINCE: that release has no teamwain-lib-* files. */
export const isOldLibRef = (ref) => compareLibTags(ref, LIB_NAMES_SINCE) === -1;
/** A commit SHA (7-40 hex): offline we cannot tell whether that commit has teamwain-lib-* files, so it is treated like an old tag (the name stays). */
export const isShaRef = (ref) => /^[0-9a-f]{7,40}$/i.test(String(ref ?? ''));
/** T88a (#820): the major tag that no longer moves. It stays on 0.3.2, which has no teamwain-lib-* files, so it is treated like an old exact tag. */
export const FROZEN_MAJOR = 'v0';
/** A major tag (`v0`, `v1`): not an exact version. */
export const isMovingRef = (ref) => /^v\d{1,6}$/.test(String(ref ?? ''));

/** A ref whose release has (or may have) no teamwain-lib-* files: the old name stays until the pin is an exact version from LIB_NAMES_SINCE on. */
const keepsOldName = (ref) => isOldLibRef(ref) || isShaRef(ref) || ref === FROZEN_MAJOR;

const ALT = LIB_WORKFLOWS.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
/** `uses: owner/repo/.github/workflows/teamwain-<x>.yml@ref` (a remote reference; a local `./.github/…` one has no `@`). */
const old = () => new RegExp(`(uses:\\s*["']?[\\w.-]+/[\\w.-]+/\\.github/workflows/)teamwain-(${ALT})\\.yml@([^\\s#'"]+)`, 'g');

/** Library references by their pre-T63e name: `{ name, ref }` (`name` = `<x>`). */
export const oldLibUses = (text) => [...String(text).matchAll(old())].map((m) => ({ name: m[2], ref: m[3] }));

/** True when `text` still calls a library workflow by its pre-T63e name. @param {string} text */
export const hasOldLibUses = (text) => oldLibUses(text).length > 0;

/** Refs (exact tags older than LIB_NAMES_SINCE, FROZEN_MAJOR and SHAs) the rename must NOT touch: that release has no teamwain-lib-* file. */
export const staleLibPins = (text) => [...new Set(oldLibUses(text).map((u) => u.ref).filter(keepsOldName))].sort();

/** Refs of `uses: <owner>/tovarna/…` or `uses: <any repo>/…/tovarna-*.yml` whose release reads only the old names (`tovarna.config.json`, `tovarna-*.yml`): such a project must change the pin BEFORE it is renamed (#835). */
export const oldRepoPins = (text) => [...new Set([...String(text).matchAll(/uses:\s*["']?[\w.-]+\/(?:tovarna\/|[\w.-]+\/(?:[^\s@"'/]+\/)*tovarna-)[^\s@"']+@([^\s#'"]+)/g)].map((m) => m[1]).filter(keepsOldName))].sort();

/**
 * Repoints the references of the library workflows to the `teamwain-lib-` names, except those that pin an exact tag older than LIB_NAMES_SINCE,
 * FROZEN_MAJOR or a SHA (a branch, a later major tag or a newer tag is renamed). @param {string} text @returns {string}
 */
export const renameLibUses = (text) => text.replace(old(), (all, head, name, ref) => (keepsOldName(ref) ? all : `${head}teamwain-lib-${name}.yml@${ref}`));
