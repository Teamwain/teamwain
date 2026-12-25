// core/takeover/replay/by-part.mjs — T94g2 (#922): the comparison of one old PR for each part a project hands over on its own, and which part may be handed over. PURE.
// `compare` (decide.mjs) gives ONE result with the first reason; a difference in one part must not hide a difference in another, so every part is asked again here.
import { compare } from './decide.mjs';

/** The parts in the order they are handed over. */
export const PARTS = Object.freeze(['checks', 'approval', 'merge', 'deploy']);
/** What GitHub keeps no comparable record of: never "same", never "ready". */
const NOT_COMPARABLE = Object.freeze(['deploy']);
/** MERGED PRs a part needs before it may be called ready; a project sets its own number in `takeover.readyPulls`. */
export const DEFAULT_READY_PULLS = 10;
/** The signature of the reviewer in place of a person: old PRs can never show it, only a run side by side can. */
const SIGNATURE = 'veto';
/** No finished test on record: all an unmerged PR may lack without holding a part back. Anything else unknown, above all a failed read, could hide "looser". */
const FORGIVEN = Object.freeze(['noTests', 'runningTests']);

const CHECK_STOPS = Object.freeze(['redTests', 'runningTests']);
const CHECK_GAPS = Object.freeze(['noCheckWatch', 'noTests', 'tests']);
const LABEL = 'readyLabel'; // the verdict of the reviewer
/** Worst first for a part: "unknown" stands before "stricter", so that a known difference never hides a missing fact. */
const WORST = Object.freeze(['looser', 'unknown', 'stricter', 'same']);

const say = (result, ...reasons) => ({ result, reasons });
const worst = (all) => {
  const result = WORST.find((r) => all.some((x) => x.result === r));
  return say(result, ...new Set(all.filter((x) => x.result === result).flatMap((x) => x.reasons)));
};

/** Without `redCheckWatch` the captain does not look at checks at all, so what they say here neither stops a PR nor lets it through. */
function withoutChecks(teamwain) {
  const stops = teamwain.stops.filter((s) => !CHECK_STOPS.includes(s));
  return { ...teamwain, stops, missing: ['noCheckWatch', ...teamwain.missing.filter((m) => !CHECK_GAPS.includes(m))], mayMerge: stops.length ? 'no' : 'unknown' };
}

function checksPart({ stops, missing }, { merged }) {
  const gaps = missing.filter((m) => CHECK_GAPS.includes(m));
  if (gaps.length) return say('unknown', ...gaps);
  const [stop] = stops.filter((s) => CHECK_STOPS.includes(s));
  if (!stop) return say('same');
  if (merged) return say('stricter', stop);
  return stop === 'runningTests' ? say('unknown', stop) : say('same', stop);
}

/** Would both ask a person? Read from the recorded approvals, whether or not the PR was merged in the end. */
function personPart(approval, { merged, approvals, byTrusted }) {
  if (approval === 'unknown') return say('unknown', 'risk');
  if (!approvals) return say('unknown', 'approvals');
  if (approval === 'none') return approvals.person ? say('looser', 'noPersonNeeded') : say('same');
  if (approvals.counts) return say('same');
  if (approval === 'veto') return say('unknown', 'veto');
  if (!merged) return say('same', 'waitsForPerson');
  return byTrusted === false ? say('stricter', 'waitsForPerson') : say('unknown', 'whoApproved');
}

function approvalPart({ stops, missing, approval }, reality) {
  const label = missing.includes('labels') ? say('unknown', 'labels')
    : missing.includes(LABEL) ? say('unknown', LABEL)
      : stops.includes(LABEL) && reality.merged ? say('stricter', LABEL) : say('same');
  return worst([label, personPart(approval, reality)]);
}

function mergePart(teamwain, reality) {
  if (!reality.merged) { // why it was not merged may lie in any part, so the whole decision answers
    const whole = compare(teamwain, reality);
    // `compare` names a missing or running test before it looks at the approvals; unread ones have to be said here, or the missing test alone would be forgiven.
    return whole.result === 'unknown' && !reality.approvals ? say('unknown', ...new Set([...whole.reasons, 'approvals'])) : whole;
  }
  const own = (codes) => codes.filter((c) => ![...CHECK_STOPS, ...CHECK_GAPS, LABEL, 'risk'].includes(c));
  const [stops, gaps] = [own(teamwain.stops), own(teamwain.missing)];
  if (stops.length) return say('stricter', ...stops);
  return gaps.length ? say('unknown', ...gaps) : say('same');
}

/**
 * @param {ReturnType<typeof import('./decide.mjs').decide>} decided
 * @param {Parameters<typeof compare>[1]} reality
 * @param {{ watched: boolean }} o `watched` = the config names the checks the captain watches
 * @returns {Record<string, { result: string, reasons: string[] }>} one answer for each of PARTS
 */
export function compareParts(decided, reality, { watched }) {
  const teamwain = watched ? decided : withoutChecks(decided);
  return { checks: checksPart(teamwain, reality), approval: approvalPart(teamwain, reality), merge: mergePart(teamwain, reality), deploy: say('unknown', 'deploy') };
}

/**
 * The summary of every part. Ready = enough MERGED PRs, all of them read, nothing looser and nothing unknown; `waits` says what is missing (`waiting` = in how many PRs).
 * The one exception: a PR the project closed without merging often has no finished test on record. That gap alone (FORGIVEN) would hold the part back forever, so it is only listed (`unmergedUnknown`).
 * An approval the reviewer would sign (`liveOnly`) blocks approval from any PR: no number of old PRs answers it. Merging does not wait for it a second time when the PR was not merged.
 * @param {{ number: number, merged: boolean, parts: ReturnType<typeof compareParts> }[]} rows
 * @param {{ readyPulls: number, complete: boolean }} o
 */
export function summarizeParts(rows, { readyPulls, complete }) {
  const merged = rows.filter((r) => r.merged).length;
  return PARTS.map((part) => {
    const count = (result) => rows.filter((r) => r.parts[part].result === result).length;
    const counts = { looser: count('looser'), stricter: count('stricter'), unknown: count('unknown'), same: count('same') };
    const unknown = rows.filter((r) => r.parts[part].result === 'unknown');
    const signed = (r) => part === 'approval' && r.parts[part].reasons.includes(SIGNATURE);
    const harmless = part === 'merge' ? [...FORGIVEN, SIGNATURE] : FORGIVEN;
    const forgiven = (r) => !r.merged && r.parts[part].reasons.every((reason) => harmless.includes(reason));
    const waiting = {
      looser: counts.looser,
      liveOnly: unknown.filter(signed).length,
      unknown: unknown.filter((r) => !forgiven(r) && !(signed(r) && r.parts[part].reasons.length === 1)).length,
    };
    const waits = NOT_COMPARABLE.includes(part) ? ['notComparable'] : [
      ...(complete ? [] : ['incomplete']),
      ...(merged < readyPulls ? ['fewPulls'] : []),
      ...Object.keys(waiting).filter((r) => waiting[r] > 0),
    ];
    return {
      part, pulls: rows.length, merged, differences: counts.looser + counts.stricter, counts, ready: waits.length === 0, waits, waiting,
      unmergedUnknown: unknown.filter(forgiven).length,
      list: rows.filter((r) => r.parts[part].result !== 'same').map((r) => ({ number: r.number, ...r.parts[part] })),
    };
  });
}
