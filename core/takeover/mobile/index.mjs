// core/takeover/mobile/index.mjs: the takeover of a mobile app that is already being built: how it is built today, where it goes, what is risky, what to ask (T95f1, #923).
// PURE: paths and functions that read go in, plain data go out. No network, no sign-in to a service, nothing of the project is run.
// `teamwain inspect` and `teamwain takeover plan` show it as the part about the mobile app (T95f2, #955).
// A recipe = { service, file, separate, incomplete, workflows }. A workflow = { id, name, line, trigger: { on, tags, branches, condition }, platforms, deliveries, buildNumber, groups, variables, … }.
//   platforms [] = not known · separate: Android and iPhone in builds of their own (null = not known; `separateSure: false` = only looks so) · buildNumber 'service' = the service counts it, the number in the project files is older
//   delivery { platform, to, draft, review, release? }: draft = a person releases it in the store, review = it is sent to the check of the store, release = (App Store) it goes out by itself after the check; null = not known
//   deliveries [] = the recipe does not show the app being sent anywhere · tests { unit, trial, ignored? }: true, false = surely none, null = not known; `ignored` = runs, but its failure does not stop the upload
import { deadlinesFor } from '#core/mobile/deadlines.mjs';
import { inIgnoredFolder } from '../parts.mjs';
import { fitsFile, newBudget } from './budget.mjs';
import { readCodemagic } from './codemagic.mjs';
import { readEas } from './eas.mjs';
import { readFastlane } from './fastlane.mjs';
import { once, shortened } from './limits.mjs';
import { proposalOf } from './proposal.mjs';
import { writtenSecrets } from './words.mjs';
import { YAML_LIMITS, YamlProblem } from './yaml-read.mjs';

export { mobileLines, proposalLines } from './report.mjs';

const RECIPES = Object.freeze([
  { service: 'codemagic', file: /(?:^|\/)codemagic\.ya?ml$/, parse: (text, near, budget) => readCodemagic(text, budget) },
  { service: 'eas', file: /(?:^|\/)eas\.json$/, parse: (text, near, budget) => readEas(text, budget) },
  { service: 'fastlane', file: /(?:^|\/)fastlane\/Fastfile$/, parse: (text, near, budget) => readFastlane(text, near('Deliverfile'), budget) },
]);
const MAX_RECIPES = 20;

function readRecipe({ service, parse }, file, { read, size, budget }) {
  const nothing = (problem) => ({ service, file, problem, separate: null, incomplete: true, workflows: [], secrets: [] });
  if ((size(file) ?? 0) > YAML_LIMITS.chars) return nothing('tooBig');
  const text = read(file);
  if (typeof text !== 'string') return nothing('unreadable');
  if (text.length > YAML_LIMITS.chars) return nothing('tooBig');
  if (!fitsFile(text, budget)) return nothing(null); // the other recipes used the budget up
  let cut = false;
  const near = (name) => {
    const other = read(file.replace(/[^/]+$/, name));
    if (typeof other !== 'string') return undefined;
    if (other.length > YAML_LIMITS.chars || fitsFile(other, budget)) return other;
    cut = true;
    return undefined;
  };
  const secrets = writtenSecrets(text, { code: service === 'fastlane' }); // also in a file that is damaged
  try {
    const recipe = parse(text, near, budget);
    return recipe ? { ...recipe, workflows: recipe.workflows.map((w) => ({ ...w, deliveries: once(w.deliveries) })), incomplete: recipe.incomplete || cut, file, problem: null, secrets } : { ...nothing('unreadable'), secrets };
  } catch (e) {
    if (!(e instanceof YamlProblem)) throw e;
    return { ...nothing(e.code === 'tooBig' ? 'tooBig' : 'unreadable'), line: e.line, secrets };
  }
}

/** Does the app reach the public without the tap of a person? true, false, or null = the recipe does not say. */
function skipsPerson(d) {
  if (d.to === 'unknown') return d.draft === true || d.held ? false : null;
  if (d.to === 'app-store') return d.review === false || d.release === false ? false : d.review && d.release ? true : null;
  if (!['production', 'open'].includes(d.to) || d.draft === true || d.held) return false;
  return d.draft === null ? null : true;
}

/** Warnings of one workflow. `certain: false` = the recipe does not say it for sure, so a person has to look. */
function workflowWarnings(w) {
  const out = [];
  const add = (code, certain = true, items = []) => out.push({ code, workflow: w.id, line: w.line, certain, items });
  if (w.trigger.on.some((e) => ['branch', 'pullRequest'].includes(e))) add('everyChange');
  else if (w.trigger.on.includes('unknown')) add('everyChange', false);
  if (w.platforms.length > 1 && !w.apart) add('shared');
  const alone = w.deliveries.map(skipsPerson);
  if (alone.includes(true)) add('noPerson'); else if (alone.includes(null)) add('noPerson', false);
  const checked = w.deliveries.filter((d) => d.to === 'app-store').map((d) => d.review);
  if (checked.includes(true)) add('reviewAlone'); else if (checked.includes(null)) add('reviewAlone', false);
  const testers = w.deliveries.filter((d) => d.to === 'testflight').map((d) => d.review); // only the test of people outside of the team is checked by Apple
  if (testers.includes(true)) add('testersAlone'); else if (testers.includes(null)) add('testersAlone', false);
  if (w.unpinned.length) add('unpinned', true, w.unpinned);
  if (w.androidFirst && w.machine !== 'big') add('androidFirst', w.machine === 'small');
  if (!w.deliveries.length) return out;
  for (const [kind, none, ignored] of [['trial', 'noTrial', 'trialIgnored'], ['unit', 'noTests', 'testsIgnored']]) {
    if (w.tests[kind] !== true) add(w.tests.ignored?.includes(kind) ? ignored : none, w.tests[kind] === false);
  }
  return out;
}

const sdkOf = (d) => Number(/\biOS (\d+) SDK\b/.exec(d.requires)?.[1] ?? NaN);
/** Dates from which a store refuses older apps. iPhone: silent when every pinned Xcode is new enough. Android: what the app is built with is not in the recipe, so it is always "look". */
function deadlineWarnings(recipes, now) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return [];
  const flows = recipes.flatMap((r) => r.workflows);
  return ['android', 'ios'].flatMap((platform) => {
    const own = flows.filter((w) => w.platforms.includes(platform));
    if (!own.length) return [];
    return deadlinesFor({ platform, now }).flatMap((d) => {
      const old = own.filter((w) => w.xcode !== null && w.xcode < sdkOf(d));
      if (platform === 'ios' && !old.length && own.every((w) => w.xcode !== null)) return [];
      return [{ code: 'deadline', workflow: null, line: null, certain: old.length > 0, items: [], platform, from: d.from, requires: d.requires, source: d.source }];
    });
  });
}

function questionsOf(recipes, more) {
  const flows = recipes.flatMap((r) => r.workflows.map((w) => ({ w, id: w.id ?? `${r.file}:${w.line ?? 1}` })));
  const ask = (code, items) => (items.length ? [{ code, items: [...new Set(items)] }] : []);
  const where = (test) => flows.filter(({ w }) => test(w)).map(({ id }) => id);
  return [
    ...ask('unreadable', recipes.filter((r) => r.problem).map((r) => (r.line ? `${r.file}:${r.line}` : r.file))),
    ...ask('incomplete', recipes.filter((r) => !r.problem && r.incomplete).map((r) => r.file)),
    ...ask('trigger', where((w) => w.trigger.on.includes('unknown'))),
    ...ask('condition', where((w) => w.trigger.condition)),
    ...ask('platform', where((w) => w.platforms.length === 0)),
    ...ask('delivery', where((w) => w.deliveries.some((d) => d.platform === null || d.to === 'unknown' || (d.platform === 'android' && d.draft === null)))),
    ...ask('buildNumber', where((w) => w.deliveries.length > 0 && w.buildNumber === 'unknown')),
    ...more,
  ];
}

/**
 * @param {{ files: string[], read: (path: string) => string | undefined, size: (path: string) => number | undefined, now?: Date }} o the same input as `inspectProject`; without `now` no deadline is compared
 * @returns {{ found: boolean, recipes: object[], secrets: { file: string, line: number, name: string | null }[], warnings: object[], questions: { code: string, items: string[] }[], proposal: object | null, missing: string[] }}
 *   `proposal` = the value for `mobile.release` of the config, switched off; `missing` = codes of `settingsProblems` that a person still has to fill in; `more` = what did not fit (limits.mjs)
 */
export function takeoverMobile({ files, read, size, now }) {
  const all = files.filter((f) => !inIgnoredFolder(f)).flatMap((f) => RECIPES.filter((r) => r.file.test(f)).map((r) => [r, f]));
  const budget = newBudget();
  const recipes = all.slice(0, MAX_RECIPES).map(([r, f]) => readRecipe(r, f, { read, size, budget }));
  const secrets = recipes.flatMap(({ file, secrets: found }) => found.map((s) => ({ file, ...s })));
  const { proposal, missing, questions } = proposalOf(recipes);
  return shortened({
    found: all.length > 0,
    recipes: recipes.map(({ secrets: _, ...r }) => r),
    secrets,
    warnings: [...recipes.flatMap((r) => r.workflows.flatMap((w) => workflowWarnings({ ...w, apart: r.service === 'eas' }).map((x) => ({ file: r.file, ...x })))), ...deadlineWarnings(recipes, now)],
    questions: questionsOf(recipes, [...questions, ...(all.length > MAX_RECIPES ? [{ code: 'incomplete', items: all.slice(MAX_RECIPES).map(([, f]) => f) }] : [])]),
    proposal, missing,
  });
}
