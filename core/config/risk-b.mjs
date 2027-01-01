// riskB of the project's release-train file (files.releaseTrain), normalised the way the veto path needs it (T2v1). Fail closed: anything but a valid
// veto set-up = tap mode. Ported behaviour: upstream vetoMode() + checkSigned() reject a missing/invalid key; here the decision is made once, up front.
import { loadProjectFile, projectRoot } from './index.mjs';
import { PUBLIC_KEY_RE } from '#core/approval/recenzent-sign.mjs';
import { compileTapFiles, validTapFiles } from '#core/approval/wf-veto.mjs';
import { renamedDeployFiles, trainNames } from '#core/train/names.mjs';

/**
 * Generic default for `riskB.workflowTapFiles` (base names of the workflows of the approval / veto / captain mechanism, role-based pattern of the
 * upstream list). NOT applied implicitly — a missing list in the project config is "every workflow is a tap"; projects and `teamwain init`
 * templates copy this list and align it with any workflow names they renamed (the default covers the upstream names and everything `teamwain init` installs under its default names).
 */
export const DEFAULT_WORKFLOW_TAP_FILES = [
  '/^(release-)?ship-.*\\.ya?ml$/', '/-tap.*\\.ya?ml$/', '/^(release-)?captain.*\\.ya?ml$/', '/^(release-)?batch.*\\.ya?ml$/', '/^(release-)?(b-request|newfn-request|mobile-release-request|window)\\.ya?ml$/', '/^review-record\\.ya?ml$/', // upstream names
  '/^teamwain-.*\\.ya?ml$/', '/^brake-train\\.ya?ml$/', '/^(release-)?(deploy-.*|hotfix)\\.ya?ml$/', // T2i3: names installed by `teamwain init` (names.* defaults, brake, deploy callers)
];

/** T94n: a deploy workflow the list protects under its default name stays protected under the installed one. Unusable names = `[]` (every workflow is a tap). */
function tapFilesOf(releaseTrain, rb) {
  const list = validTapFiles(rb.workflowTapFiles);
  const tn = trainNames(releaseTrain);
  if (!list.length || !tn.ok) return [];
  const tap = compileTapFiles(list);
  const covers = (file) => tap.some((re) => re.test(file.toLowerCase()));
  return [...list, ...renamedDeployFiles(tn.names).filter(([file, name]) => covers(file) && !covers(name)).map(([, name]) => name)];
}

/** `releaseTrain.riskB` with `workflowVeto` / `workflowTapFiles` normalised and `mode` forced to 'tap' unless `mode === 'veto'` and `recenzent.publicKey` is an Ed25519 SPKI key (60 chars, base64). Never throws. */
export function normalizeRiskB(releaseTrain) {
  const rb = releaseTrain?.riskB && typeof releaseTrain.riskB === 'object' && !Array.isArray(releaseTrain.riskB) ? releaseTrain.riskB : {};
  const key = rb.recenzent?.publicKey;
  const veto = rb.mode === 'veto' && typeof key === 'string' && PUBLIC_KEY_RE.test(key);
  // T2v2: `workflowVeto` is a switch, only the exact boolean `true` turns it on; `workflowTapFiles` is kept only when the whole list is valid
  // (otherwise `[]` = every workflow is a tap, see wf-veto.mjs › compileTapFiles).
  return { ...rb, mode: veto ? 'veto' : 'tap', workflowVeto: rb.workflowVeto === true, workflowTapFiles: tapFilesOf(releaseTrain, rb) };
}

/**
 * riskB of the project at `root`. Unreadable/invalid release-train file = tap WITH `requireTap: true` (port fix, review PR #62: upstream throws
 * there and the captain run stops; returning plain `{ mode: 'tap' }` would let `riskGate` pass risk B without a tap). A valid file without
 * `riskB` keeps upstream semantics (no `requireTap` = tap requirement off).
 */
export function loadRiskB(root = projectRoot()) {
  try {
    return normalizeRiskB(loadProjectFile('releaseTrain', root));
  } catch {
    return { mode: 'tap', requireTap: true };
  }
}
