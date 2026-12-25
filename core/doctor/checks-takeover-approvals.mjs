// core/doctor/checks-takeover-approvals.mjs — T94q (#1008): in a taken-over project, would Teamwain let through more than the project does today? An error once merging or deploying is switched on, until then
// a note. The comparison itself is core/takeover/approvals.mjs; the files are read in facts.mjs. A project that was not taken over hears nothing.
import { isTakenOver, partIsOn } from '#core/config/takeover.mjs';
import { approvalBlockers } from '#core/takeover/approvals.mjs';
import { blockerTexts } from '#core/takeover/approvals-report.mjs';
import { error, info } from './finding.mjs';
import { trOf } from './msg.mjs';

const ID = 'takeover-approvals';

export function checkTakeoverApprovals(facts) {
  const { config, approvals } = facts;
  if (!isTakenOver(config)) return [];
  const t = trOf(facts);
  const T = (key, vars) => t(`takeover.${key}`, vars);
  const blockers = approvals?.blockers ?? approvalBlockers(null); // not read = nobody knows
  const on = ['merge', 'deploy'].some((part) => partIsOn(config, part));
  const out = blockers.length
    ? [(on ? error : info)(ID, T(on ? 'approvals.doctorOn' : 'approvals.doctorOff', { reasons: blockerTexts(blockers, T, String).join(' · ') }))]
    : [info(ID, T('approvals.clear'))];
  if (approvals?.unlocked?.length) out.push(error('takeover-frozen-copy', T('approvals.noLockedCopy', { names: approvals.unlocked.join(', ') })));
  return out;
}
