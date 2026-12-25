// core/takeover/report.mjs — T94b (#903): the inspection in words for a person (locales/<lang>/takeover.json): what we found, what we do not know, what slows the takeover down.
import { mobileLines } from './mobile/index.mjs';
import { wordsIn } from './wording.mjs';

/** Parts and automations shown one per line; the rest is a number. */
const SHOWN_LINES = 10;

/** @param {object} r result of `inspectProject` @param {(text: string) => string} [show] how a text of the project is shown @returns {string[]} */
export function reportLines(r, lang, show) {
  const { T, some, section, question, blocker, clean } = wordsIn(lang, show);
  const place = (path) => (path === '.' ? T('root') : clean(path));
  const part = (p) => T('part', {
    path: place(p.path), stack: p.stack, commands: Object.keys(p.commands).length ? [...new Set(Object.values(p.commands))].join(', ') : T('none'), tests: T(p.tests ? 'yes' : 'no'),
  });
  const words = (ids, group) => ids.map((id) => (id === 'unknown' || group ? T(`${group ?? 'trigger'}.${id}`) : id)).join(', ');
  const capped = (lines, key) => (lines.length > SHOWN_LINES ? [...lines.slice(0, SHOWN_LINES), T(key, { count: lines.length - SHOWN_LINES })] : lines);
  const workflows = [...r.workflows].sort((a, b) => Number(a.purposes.includes('unknown')) - Number(b.purposes.includes('unknown'))); // the ones we understand first
  const found = [
    ...capped(r.parts.map(part), 'moreParts'),
    ...r.deployments.map((d) => T('deployment', { target: d.target, files: some(d.files) })),
    ...r.data.map((d) => T('data', { store: d.store, files: some(d.files) })),
    ...capped(workflows.map((w) => T('workflow', { path: clean(w.path), triggers: words(w.triggers), purposes: words(w.purposes, 'purpose') })), 'moreWorkflows'),
    ...(r.aiFiles.length ? [T('aiFiles', { count: r.aiFiles.length, files: some(r.aiFiles.map((f) => f.path)) })] : []),
    ...(r.ignoredManifests.length ? [T('ignored', { files: some(r.ignoredManifests) })] : []),
  ];
  return [
    T('title'),
    T(`kind.${r.kind}`, { parts: r.parts.length }),
    T(r.complete ? 'files' : 'filesPartial', { count: r.fileCount }),
    ...(r.unseen ? [T('unseen', { folders: some(r.unseen) })] : []),
    ...(r.skippedFolders.length ? [T('skipped', { folders: some(r.skippedFolders) })] : []),
    ...section('foundHeading', found),
    ...section('questionsHeading', r.questions.map(question)),
    ...section('blockersHeading', r.blockers.map(blocker)),
    ...(r.mobile ? mobileLines(r.mobile, lang) : []),
    '',
    T('readOnly'),
  ];
}
