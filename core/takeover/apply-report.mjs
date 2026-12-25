// core/takeover/apply-report.mjs — T94k (#966): what `takeover apply` would write or wrote, in words for a person (locales/<lang>/takeover.json).
import { REASONS, factLine, offKey, settingQuestion } from './plan-report.mjs';
import { wordsIn } from './wording.mjs';

/** What to say when writing failed: that nothing was written only when it is true. @param {{ left?: string[] }} e error of `writeTakeover` (`applyPlan` writes nothing) */
export function failureLine({ left = [] }, lang) {
  const { T, clean } = wordsIn(lang);
  return left.length ? T('apply.leftBehind', { files: left.map(clean).join(', ') }) : T('apply.nothing');
}

/** @param {object} r result of `applyPlan` @param {{ written: boolean }} o @returns {string[]} */
export function applyLines(r, lang, { written }) {
  const { T, some, section, question, blocker, clean } = wordsIn(lang);
  if (r.refusal) {
    const { code, blockers = [], questions = [], paths = [] } = r.refusal;
    const why = [...blockers.map(blocker), ...questions.map((q) => settingQuestion(q, { T, question })), ...paths.map(clean)];
    return [T(`apply.refused.${code}`), ...why.map((l) => `- ${l}`), ...(blockers.some((b) => b.code === 'secrets') ? [T('apply.checkedSecrets')] : []), T('apply.nothing')];
  }
  const all = (paths) => paths.map(clean).join(', ');
  const groups = REASONS.map((why) => [why, r.files.filter((f) => f.why === why).map((f) => f.path)]).filter(([, files]) => files.length);
  const conflict = (c) => T(c.way === 'question' ? 'apply.withoutOurs' : `plan.conflict.${c.way}`, { path: clean(c.path), to: all(c.to) });
  const left = r.left.map(({ path, keys }) => clean(keys.length ? `${path} (${keys.join(', ')})` : path)).join(', ');
  const whole = !r.unread.length && !r.left.length && !r.blank.length && !r.owners.length; // only then may we say that nothing became milder
  return [
    T(written ? 'apply.titleDone' : 'apply.title'),
    ...section(written ? 'apply.writtenHeading' : 'plan.addHeading', groups.map(([why, files]) => T(`plan.add.${why}`, { files: all(files) }))),
    ...section('plan.conflictHeading', r.conflicts.map(conflict)),
    ...section('apply.rulesHeading', [
      factLine(r.approver, { T, clean }),
      ...r.owners.map((o) => T('apply.owners', { path: clean(o.path), items: all(o.patterns) })),
      ...(r.used.length ? [T('apply.used', { files: all(r.used) })] : []),
      ...(r.unread.length ? [T('apply.unread', { files: all(r.unread) })] : []),
      ...(left ? [T('apply.left', { items: left })] : []),
      ...(r.used.length && whole ? [T('apply.notMilder')] : []),
      T('apply.approval'), T('apply.github'), T('apply.byReading'),
      ...(r.blank.length ? [T('apply.blank', { files: all(r.blank) })] : []),
    ]),
    ...section('apply.byHandHeading', [
      ...(r.ignored.length ? [T('apply.ignored', { files: all(r.ignored) })] : []),
      ...r.uncovered.map((u) => T('apply.uncovered', { path: clean(u.path), files: all(u.files) })),
      ...(r.tests.length ? [T('apply.tests', { files: some(r.tests) })] : []),
      T('apply.pin', { ref: r.ref }),
    ]),
    '',
    T(offKey(r.compare)),
    T(written ? 'apply.after' : 'apply.confirm'),
  ];
}
