// core/doctor/checks-build-recipe.mjs: `build-recipe` check (T95c3, #927): the recipe of the phone builds of a Flutter project (`codemagic.yaml`), read-only.
//  1. A version that is not exact, a build on every change, Android and iPhone in one workflow = a warning (what each costs is in the message).
//  2. A date from which a store refuses older apps (core/mobile/deadlines.mjs, one source). iPhone: compared with the pinned Xcode, silent when it is new enough, a warning when it is not.
//     Android: what the app is built with is not in this file, so a date still ahead is only a note, and a date already past says nothing (it would stay there for ever).
// A missing or unreadable file is reported by `app-profile`, not here.
import { recipeProblems, xcodeMajor } from '#adapters/build-codemagic/lib/recipe.mjs';
import { deadlinesFor } from '#core/mobile/index.mjs';
import { readText, stateOf } from '#core/init/fs-safe.mjs';
import { FLUTTER_FILES } from './checks-app-profile.mjs';
import { info, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

const ID = 'build-recipe';
const KEY = Object.freeze({ unpinned: 'doctor.buildRecipe.unpinned', 'every-change': 'doctor.buildRecipe.everyChange', shared: 'doctor.buildRecipe.shared' });
/** The Xcode a deadline asks for: Xcode N carries the iOS N SDK. */
const sdkOf = (deadline) => Number(/\biOS (\d+) SDK\b/.exec(deadline.requires)?.[1] ?? NaN);

function deadlineFindings(text, now, t) {
  if (!(now instanceof Date)) return [];
  const show = (d) => ({ date: d.from, requires: d.requires, source: d.source });
  const xcode = xcodeMajor(text);
  const ios = xcode === null ? [] : deadlinesFor({ platform: 'ios', now }).filter((d) => sdkOf(d) > xcode);
  const android = deadlinesFor({ platform: 'android', now }).filter((d) => !d.applies);
  return [
    ...ios.map((d) => warn(ID, t('doctor.buildRecipe.deadlineIos', { ...show(d), xcode }))),
    ...android.map((d) => info(ID, t('doctor.buildRecipe.deadlineAndroid', show(d)))),
  ];
}

export function checkBuildRecipe(facts) {
  if (facts.config?.app?.profile !== 'flutter' || typeof facts.root !== 'string') return [];
  const file = FLUTTER_FILES.codemagic;
  let text;
  try { if (stateOf(facts.root, file) !== 'file') return []; text = readText(facts.root, file); } catch { return []; }
  const t = trOf(facts);
  return [
    ...recipeProblems(text).map((p) => warn(ID, t(KEY[p.code], { file, workflow: p.workflow, detail: p.detail }))),
    ...deadlineFindings(text, facts.now, t),
  ];
}
