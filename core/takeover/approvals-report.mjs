// core/takeover/approvals-report.mjs — T94q (#1008): the comparison of the approvals in words for a person (locales/<lang>/takeover.json).
import { wordsIn } from './wording.mjs';

/** Every reason with all its names: a person has to go through each of them. */
export const blockerTexts = (blockers, T, clean) => blockers.map((b) => T(`approvals.blocker.${b.code}`, { items: b.items.map(clean).join(', ') }));

/** @param {{ comparison: object, blockers: object[], deployOpen?: boolean }} a of `plannedApprovals` @returns {string[]} */
export function approvalLines({ comparison, blockers, deployOpen = false }, lang) {
  const { T, section, clean } = wordsIn(lang);
  const level = (l) => T(`approvals.level.${l ?? 'unknown'}`);
  const step = (s) => T(s.why ? 'approvals.stepUnknown' : 'approvals.step', {
    step: clean(s.step), result: T(`compare.result.${s.result}`), today: level(s.project), teamwain: level(s.teamwain), ...(s.why ? { why: T(`approvals.why.${s.why}`) } : {}),
  });
  const rows = comparison.list === 'ok' ? [...comparison.steps.map(step), ...comparison.frozen.map((f) => T(`approvals.frozen.${f.result}`, { name: clean(f.name) }))] : [];
  const verdict = blockers.length ? section('approvals.blocked', blockerTexts(blockers, T, clean)) : ['', T(deployOpen ? 'approvals.clearMerge' : 'approvals.clear')];
  return [...section('approvals.heading', rows), ...verdict, ...(deployOpen ? [T('approvals.deployOpen')] : [])];
}
