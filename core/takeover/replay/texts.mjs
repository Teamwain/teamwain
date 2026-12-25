// core/takeover/replay/texts.mjs — T94g1 (#911), T94g2 (#922): the replay in words for a person (locales/<lang>/takeover.json, `compare.*`).
// Only numbers of PRs and our own words get here: a title or a comment of a PR never does.
import { t } from '#core/i18n/index.mjs';
import { PARTS } from './by-part.mjs';
import { RESULTS } from './decide.mjs';

/** A reason used both as a stop and as missing data reads differently when nobody knows. */
const READS_DIFFERENTLY = Object.freeze(['runningTests', 'readyLabel', 'scope']);

const words = (lang) => (key, vars) => t(`takeover.compare.${key}`, vars, lang);
export const reasonText = (code, result, lang) => words(lang)(result === 'unknown' && READS_DIFFERENTLY.includes(code) ? `unknownReason.${code}` : `reason.${code}`);
const reasonsText = ({ reasons, result }, lang) => reasons.map((r) => reasonText(r, result, lang)).join('; ');

/** What limits every answer; the same under the summary and under one PR. */
function remarks(report, T) {
  return [
    T('limits'),
    ...report.notes.map((n) => T(`note.${n}`)),
    ...(report.failedReads ? [T('failedReads', { count: report.failedReads })] : []),
  ];
}

/** Watched checks that were not on the head at all: nothing stops because of them, a person only gets to know. */
function missingLines({ pulls }, T) {
  const all = new Map();
  for (const p of pulls) for (const name of p.missingChecks) all.set(name, [...(all.get(name) ?? []), `#${p.number}`]);
  return [...all].map(([name, numbers]) => T('missingCheck', { name, pulls: numbers.length === pulls.length && pulls.length > 1 ? T('allPulls') : numbers.join(', ') }));
}

/** Differences and unknowns of a part, one line for the same result with the same reasons. */
function groups({ list, pulls }, T, lang) {
  const all = new Map();
  for (const x of list) {
    const key = `${x.result} ${x.reasons.join(' ')}`;
    all.set(key, { ...x, numbers: [...(all.get(key)?.numbers ?? []), x.number] });
  }
  return [...all.values()].sort((a, b) => RESULTS.indexOf(a.result) - RESULTS.indexOf(b.result)).map((g) => `  - ${T('group', {
    result: T(`result.${g.result}`), reasons: reasonsText(g, lang), pulls: g.numbers.length === pulls && pulls > 1 ? T('allPulls') : g.numbers.map((n) => `#${n}`).join(', '),
  })}`);
}

/** Too few merged PRs: how many closed ones were looked through and why no more, so that a person knows what to change. A comparison cut short does not know. */
function fewPulls({ complete, stoppedBy, readyPulls, found }, merged, T) {
  const known = complete && ['all', 'limit', 'max'].includes(stoppedBy);
  return T(known ? `waits.fewPulls.${stoppedBy}` : 'waits.fewPulls', { merged, needed: readyPulls, found });
}

function partLines(p, report, T, lang) {
  const head = T('part', { name: T(`partName.${p.part}`), pulls: p.pulls, merged: p.merged, differences: p.differences, looser: p.counts.looser, stricter: p.counts.stricter, unknown: p.counts.unknown });
  if (p.waits.includes('notComparable')) return ['', T('partNotComparable', { name: T(`partName.${p.part}`), pulls: p.pulls })];
  const waits = p.waits.map((w) => (w === 'fewPulls' ? fewPulls(report, p.merged, T) : T(`waits.${w}`, { count: p.waiting[w] }))).join('; ');
  return ['', head, `  ${p.ready ? T('ready') : T('notReady', { waits })}`, ...groups(p, T, lang), ...(p.unmergedUnknown ? [`  ${T('unmergedUnknown', { count: p.unmergedUnknown })}`] : [])];
}

/** One PR: the answer of every part. @returns {string[]} */
function pullLines(report, T, lang) {
  const [row] = report.pulls;
  if (!row) return [T('titlePull', { number: report.pull }), T('incompletePull')];
  const risk = row.teamwain.risk === 'unknown' ? '?' : row.teamwain.risk;
  return [
    T('titlePull', { number: row.number }),
    T('pull', { state: T(row.merged ? 'merged' : 'closed'), risk }),
    ...PARTS.map((part) => {
      const { result, reasons } = row.parts[part];
      return T(result === 'same' ? 'pullPartSame' : 'pullPart', { name: T(`partName.${part}`), result: T(`result.${result}`), reasons: reasonsText({ result, reasons }, lang) });
    }),
    ...missingLines(report, T), ...remarks(report, T), T('readOnly'),
  ];
}

/** @param {Awaited<ReturnType<typeof import('./replay.mjs').replay>>} report @returns {string[]} */
export function compareLines(report, lang) {
  const T = words(lang);
  if (report.pull) return pullLines(report, T, lang);
  const { counts, pulls } = report;
  const silent = pulls.filter((p) => p.result === 'same' && p.merged && p.mergedByTrusted && !p.recordedApproval).length;
  const outside = pulls.filter((p) => p.teamwain.outside > 0).map((p) => `#${p.number}`);
  const width = Math.max(...RESULTS.map((r) => T(`result.${r}`).length)) + 2;
  return [
    ...(report.complete ? [] : [T('incomplete')]),
    T('title', { repo: report.repo, pulls: pulls.length, found: report.found, calls: report.calls }), '',
    ...RESULTS.map((r) => `  ${T(`result.${r}`).padEnd(width)}${String(counts[r]).padStart(4)}`),
    ...report.parts.flatMap((p) => partLines(p, report, T, lang)),
    ...(outside.length ? ['', T('outside', { count: outside.length, pulls: outside.join(', ') })] : []),
    '', ...missingLines(report, T), ...remarks(report, T),
    ...(silent ? [T('silent', { count: silent })] : []),
    T('readOnly'),
  ];
}
