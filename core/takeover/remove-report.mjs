// core/takeover/remove-report.mjs — T94h1 (#921): the removal in words for a person (locales/<lang>/takeover.json).
import { MANIFEST_FILE } from '#core/init/manifest.mjs';
import { wordsIn } from './wording.mjs';

const KEPT = ['originals', 'edited', 'unknown', 'project', 'blocked', 'unsure'];
/** Settings of the AI that name scripts to run. */
const AI_SETTINGS = /^\.claude\/settings.*\.json$/;
/** Files of the project that name something of Teamwain can be hundreds: so many are shown, then their number. `--json` has all. */
export const MAX_NAMED = 10;
const OUTSIDE = ['labels', 'environments', 'secrets', 'variables', 'rulesets'];

/** @param {object} p result of `removalPlan`, or of `applyRemoval` with `applied` @returns {string[]} */
export function removeLines(p, lang, { applied = false } = {}) {
  const { T, section, clean } = wordsIn(lang);
  const all = (paths) => paths.map(clean).join(', '); // shown whole: the person decides about every file
  const some = (paths) => (paths.length > MAX_NAMED ? T('remove.some', { files: all(paths.slice(0, MAX_NAMED)), count: paths.length }) : all(paths));
  const title = T(applied ? 'remove.titleDone' : 'remove.title');
  if (p.state !== 'ready') return [title, T('remove.none')];
  const kept = KEPT.map((why) => [why, p.keep.filter((k) => k.why === why).map((k) => k.path)]).filter(([, paths]) => paths.length);
  // one line for the files that stay because of the same file(s)
  const grouped = (list) => Object.entries(Object.groupBy(list, (k) => all(k.by))).map(([, same]) => [some(same[0].by), same]);
  const needed = grouped(p.keep.filter((k) => k.why === 'needed'));
  const maybe = grouped(p.keep.flatMap((k) => (k.why === 'maybe' ? [k] : k.maybeBy ? [{ path: k.path, by: k.maybeBy }] : [])));
  const hooks = p.keep.some((k) => k.why === 'needed' && k.by.some((from) => AI_SETTINGS.test(from)));
  const files = !applied && !p.manifest ? [...p.remove, MANIFEST_FILE] : p.remove;
  return [
    title,
    ...section(applied ? 'remove.doneHeading' : 'remove.filesHeading', files.length ? files.map(clean) : [T('remove.nothing')]),
    ...section(applied ? 'remove.restoredHeading' : 'remove.restoreHeading', (p.restore ?? []).map(clean)),
    ...section('remove.failedHeading', (p.failed ?? []).map(clean)),
    ...section('remove.keepHeading', [
      ...kept.map(([why, paths]) => T(`remove.keep.${why}`, { files: all(paths) })),
      ...needed.map(([by, list]) => T('remove.keep.needed', { by, files: all(list.map((k) => k.path)) })),
      ...maybe.map(([by, list]) => T('remove.keep.maybe', { by, files: all(list.map((k) => k.path)) })),
      ...(hooks ? [T('remove.keep.hooks')] : []),
      ...(p.mentions.length ? [T('remove.keep.mentions', { files: some(p.mentions) })] : []),
      ...(p.manifest ? [T(`remove.manifest.${p.manifest}`, { file: MANIFEST_FILE })] : []),
    ]),
    ...section('remove.unreadHeading', [
      ...(p.unread.length ? [T('remove.unread.files', { files: all(p.unread) })] : []),
      ...(p.complete ? [] : [T('remove.unread.incomplete')]),
    ]),
    ...section('remove.outsideHeading', !p.outside ? [] : [
      ...(p.outside.usedBy.length ? [T('remove.outside.usedBy', { files: all(p.outside.usedBy) })] : []),
      ...OUTSIDE.filter((k) => p.outside[k].length).map((k) => T(`remove.outside.${k}`, { items: all(p.outside[k]) })),
      ...(p.outside.ai ? [T('remove.outside.ai', { provider: clean(p.outside.ai) })] : []),
      T('remove.outside.app'),
    ]),
    ...section('remove.runningHeading', [
      ...(p.running.scheduled.length ? [T('remove.running.scheduled', { files: all(p.running.scheduled) })] : []),
      ...(p.running.staying.length ? [T('remove.running.staying', { files: all(p.running.staying) })] : []),
      ...(p.outside && p.running.server ? [T('remove.running.server')] : []), // nothing is deleted = the installation lives on, so nothing is to be stopped or closed
      ...(p.outside ? [T('remove.running.pulls')] : []),
    ]),
    '',
    T(applied ? 'remove.after' : 'remove.readOnly'),
  ];
}
