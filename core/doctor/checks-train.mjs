// core/doctor/checks-train.mjs — the release train of a project: approval-mechanism workflows, teamwain package placement, pins, data files. Pure: `(facts) => Finding[]`.
import { compileTapFiles } from '#core/approval/wf-veto.mjs';
import { afterNames, trainNames } from '#core/train/names.mjs';
import { defaultRef } from '#core/init/init.mjs';
import { installedVersion } from '#core/update/installed.mjs';
import { UPSTREAM_REPO } from '#core/update/constants.mjs';
import { SHA_PIN, compareTags, parseTag, rewritePins } from '#core/update/version.mjs';
import { error, info, warn } from './finding.mjs';
import { trOf } from './msg.mjs';
import { isSelfHosted, teamwainPins } from './checks-gate.mjs';

/** Template file names that are part of the approval / merge mechanism besides the five `names.*` of the release-train data. */
export const MECHANISM_TEMPLATES = ['review-record.yml', 'brake-train.yml', 'mobile-release-request.yml', 'mobile-release-tap.yml', 'mobile-release-reply-tap.yml', 'mobile-release-trial-tap.yml'];
const SHA_RE = /^[0-9a-f]{40}$/;
const SEMVER_TAG = /^v\d+\.\d+\.\d+$/;

/** File names of the workflows of the mechanism (the names the project really installed). */
export function mechanismFiles(releaseTrain) {
  const tn = trainNames(releaseTrain);
  const n = tn.ok ? tn.names : {};
  return [...new Set([n.shipWorkflows, n.unblockOnPush, n.captainWorkflow, n.windowWorkflow, n.tapWorkflow, ...MECHANISM_TEMPLATES].filter(Boolean))];
}

export function checkTapFiles(facts) {
  const { releaseTrain, workflows } = facts;
  const t = trOf(facts);
  // The list matters only when the veto path of workflow PRs is on (`riskB.workflowVeto === true`); otherwise every workflow change is a tap anyway.
  if (!releaseTrain || releaseTrain.riskB?.workflowVeto !== true) return [];
  const list = releaseTrain.riskB?.workflowTapFiles;
  const tap = compileTapFiles(list);
  if (!tap) return [warn('tap-files', t('doctor.tap.invalid'))];
  const out = [];
  for (const f of mechanismFiles(releaseTrain).filter((x) => x in workflows)) {
    if (!tap.some((re) => re.test(f.toLowerCase()))) out.push(error('tap-files', t('doctor.tap.unmatched', { file: f })));
  }
  return out;
}

export function checkAfterMerge(facts) {
  const { releaseTrain } = facts;
  const t = trOf(facts);
  if (!releaseTrain) return [];
  const a = afterNames(releaseTrain);
  if (!a.ok) return [error('after-merge', t('doctor.afterMerge.data', { reason: a.reason }))];
  const own = new Set(mechanismFiles(releaseTrain));
  return a.names.afterMergeWorkflows.filter((w) => own.has(w)).map((w) => error('after-merge', t('doctor.afterMerge.self', { file: w })));
}

export function checkTeamwainPlacement(facts) {
  const { teamwainDir, insideRoot, root } = facts;
  const t = trOf(facts);
  if (!teamwainDir) return [warn('teamwain-outside-root', t('doctor.placement.noDir'))];
  if (insideRoot) return [error('teamwain-outside-root', t('doctor.placement.inside', { dir: teamwainDir, root }))];
  return [];
}

/** The repository of Teamwain under any owner (a fork, an older address); an action of somebody else says nothing about the version of the project. */
const isTeamwain = (p) => p.slug.split('/')[1] === UPSTREAM_REPO.split('/')[1];

/** Does a note behind this SHA (`@<sha> # v1.2.3`) say it is the release `tag`? The same SHA is the same commit on every line of the file. */
const isNotedAs = (text, sha, tag) => [...text.matchAll(new RegExp(`@${sha}["']?[ \\t]+#[ \\t]*(v\\d+\\.\\d+\\.\\d+)(?![\\w.-])`, 'g'))].some((m) => m[1] === tag);

/**
 * T268 (#1611): which of the differing pins `teamwain sync` leaves, so its advice would change nothing: an older number in a form or a file it does not rewrite; a SHA counts only when no number explains the difference and its note does not say it is the version of the manifest.
 * @returns {{ helps: boolean, byHand: { file: string, ref: string }[] }} `helps` = `sync` moves an older number, or writes the manifest for a newer one
 */
function whatSyncDoes({ workflows, manifest, sync }, pins) {
  const tags = pins.filter((p) => parseTag(p.ref) && p.ref !== manifest.ref);
  const byHand = tags.filter((p) => compareTags(p.ref, manifest.ref) === -1 && (sync?.pinsStay?.includes(`.github/workflows/${p.file}`)
    || teamwainPins({ [p.file]: rewritePins(workflows[p.file], manifest.ref) }).some((x) => x.ref === p.ref && x.slug === p.slug)));
  return { helps: byHand.length < tags.length, byHand: tags.length ? byHand : pins.filter((p) => SHA_PIN.test(p.ref) && !isNotedAs(workflows[p.file], p.ref, manifest.ref)) };
}

export function checkPins(facts) {
  const { workflows, manifest } = facts;
  const t = trOf(facts);
  const out = [];
  const pins = teamwainPins(workflows);
  for (const p of [...new Map(pins.map((x) => [`${x.file}@${x.ref}`, x])).values()]) {
    if (SHA_RE.test(p.ref) || SEMVER_TAG.test(p.ref)) continue;
    if (/^v\d+$/.test(p.ref)) out.push(warn('teamwain-pin', t('doctor.pin.moving', { file: p.file, ref: p.ref, slug: p.slug, exact: defaultRef() })));
    else out.push(error('teamwain-pin', t('doctor.pin.unknown', { file: p.file, ref: p.ref })));
  }
  const ours = pins.filter(isTeamwain);
  const refs = new Set(ours.map((p) => p.ref));
  if (!manifest?.ref || !refs.size) return out;
  // T262 (#1593): the version of the project = the lower of the pins and the manifest. Every pin newer = Dependabot moved the numbers and the rest of the update did not come.
  const lowestPin = installedVersion([...refs], null);
  const lowest = installedVersion([...refs], manifest.ref);
  if (lowest === manifest.ref && lowest !== lowestPin) out.push(warn('teamwain-pin', t('update.doctorRest', { ref: manifest.ref, pins: lowestPin })));
  else if (!refs.has(manifest.ref) || (parseTag(manifest.ref) && lowest && lowest !== manifest.ref)) {
    const { helps, byHand } = whatSyncDoes(facts, ours);
    if (helps) out.push(warn('teamwain-pin', t('doctor.pin.manifest', { ref: manifest.ref, refs: [...refs].join(', ') })));
    if (byHand.length) out.push(warn('teamwain-pin', t('cli.sync.pinByHand', { ref: manifest.ref, files: [...new Set(byHand.map((p) => `${p.file} (${p.ref})`))].join(', ') })));
  }
  return out;
}

/** T9c (#239 A9): offline cannot see whether the pinned tag EXISTS in the teamwain repository (a workflow would fail only in CI): an info line per tag, `doctor --online` does the check. */
export function checkPinsNotVerified(facts) {
  const t = trOf(facts);
  const tags = teamwainPins(facts.workflows).filter((x) => /^v\d+\.\d+\.\d+$/.test(x.ref)); // the tags `doctor --online` verifies (online-pin)
  // T9d: the moving tag `v<major>` (actions and reusable workflows inside teamwain call it) is verified online too.
  const all = tags.flatMap((x) => [x, { ...x, ref: `v${/^v(\d+)\./.exec(x.ref)[1]}` }]);
  return [...new Map(all.map((x) => [`${x.slug}@${x.ref}`, x])).values()].map((p) => info('teamwain-pin-offline', t('doctor.pin.notVerifiedOffline', { slug: p.slug, ref: p.ref }), { slug: p.slug, ref: p.ref }));
}

export function checkEndpoints(facts) {
  const { config, publicEndpoints } = facts;
  if (publicEndpoints?.applicable === false && config.adapters?.deploy !== 'none') {
    return [error('endpoints-applicable', trOf(facts)('doctor.endpoints.applicable', { adapter: config.adapters.deploy }))];
  }
  return [];
}

export function checkSelfCheck(facts) {
  const { config, selfCheck, errors } = facts;
  const t = trOf(facts);
  if (!config.files?.selfCheck) return [];
  if (errors.selfCheck) return [error('hardcoded-paths', `files.selfCheck: ${errors.selfCheck}`)];
  const roots = selfCheck?.literalPaths?.roots;
  if (!Array.isArray(roots) || roots.length === 0) return [warn('hardcoded-paths', t('doctor.selfCheck.noRoots'))];
  return [];
}

export function checkPreinstall(facts) {
  const { config, semgrep, errors } = facts;
  const t = trOf(facts);
  if (!isSelfHosted(config.runners?.gate) || !config.files?.semgrep) return [];
  if (errors.semgrep) return [error('preinstall-dir', `files.semgrep: ${errors.semgrep}`)];
  if (!semgrep?.preinstallDir) return [warn('preinstall-dir', t('doctor.preinstall.noDir'))];
  return [];
}
