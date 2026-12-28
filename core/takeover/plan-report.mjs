// core/takeover/plan-report.mjs — T94f1 (#920): the takeover plan in words for a person (locales/<lang>/takeover.json).
import { mobileLines, proposalLines } from './mobile/index.mjs';
import { approvalLines } from './approvals-report.mjs';
import { wordsIn } from './wording.mjs';

export const REASONS = ['config', 'vars', 'manifest', 'instructions', 'rules', 'compare', 'data'];
const KEPT = ['workflow', 'deployment', 'ai', 'other'];

/** A question; the commands are named in words. */
export const settingQuestion = (q, { T, question }) => question(q.code === 'commands' ? { ...q, items: q.items.map((k) => T(`plan.setting.commands.${k}`)) } : q);

/** A setting we know and from where; when the project says something else than the person, both. */
export const factLine = (f, { T, clean }) => T(f.found ? 'plan.factDiffers' : f.source === 'answer' ? 'plan.factSaid' : 'plan.fact', {
  name: T(`plan.setting.${f.key}`), value: clean([f.value].flat().join(', ')), source: clean(f.source), found: clean([f.found ?? ''].flat().join(', ')), foundIn: clean(f.foundIn),
});
/** What will run then: without our comparison (its name is taken) nothing at all. */
export const offKey = (compare) => (compare ? 'plan.off' : 'plan.offNoCompare');

/** @param {object} p result of `takeoverPlan` @param {(text: string) => string} [show] how a text of the project is shown @returns {string[]} */
export function planLines(p, lang, show) {
  const { T, some, section, question, blocker, clean } = wordsIn(lang, show);
  const end = [...(p.approvals ? approvalLines(p.approvals, lang) : []), '', T('plan.readOnly')];
  if (p.state !== 'ready') return [T('plan.title'), T(`plan.${p.state}`), ...end];
  const all = (paths) => paths.map(clean).join(', '); // what is added or collides is shown whole: the person decides about every file
  const grouped = (list, ids, key, show) => ids.map((id) => [id, list.filter((f) => f.why === id).map((f) => f.path)]).filter(([, files]) => files.length).map(([id, files]) => T(`${key}.${id}`, { files: show(files) }));
  return [
    T('plan.title'),
    ...section('plan.addHeading', grouped(p.add, REASONS, 'plan.add', all)),
    ...section('plan.conflictHeading', p.conflicts.map((c) => T(`plan.conflict.${c.way}`, { path: clean(c.path), to: all(c.to) }))),
    ...section('plan.staysHeading', grouped(p.stays, KEPT, 'plan.stays', some)),
    ...section('plan.factsHeading', p.facts.map((f) => factLine(f, { T, clean }))),
    ...section('questionsHeading', p.questions.map((q) => settingQuestion(q, { T, question }))),
    ...section('blockersHeading', p.blockers.map(blocker)),
    ...(p.mobile ? [...mobileLines(p.mobile, lang), ...proposalLines(p.mobile, lang)] : []),
    '',
    T(offKey(p.config?.takeover.compare !== 'off')),
    ...(p.later.length ? [T('plan.later', { count: p.later.length })] : []),
    ...end,
  ];
}
