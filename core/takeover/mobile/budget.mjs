// core/takeover/mobile/budget.mjs: how much of the recipes of one project is read (T95f1, #923). PURE.
// A short file can stand for a huge one: an alias of YAML or `extends` of EAS repeats one big mapping in every workflow. What is over the limit is left out and the recipe is "not whole".
// One budget is shared by all recipes of the project, so many files take no longer than a few.
/** `files` = characters of the files, `left` = values with repeated ones again, `lanes` = code of lanes with the lanes they call. */
const MAX = Object.freeze({ files: 600_000, left: 500_000, lanes: 3_000_000 });

export const newBudget = () => ({ ...MAX });

/** Takes a whole file from the budget; false = it does not fit and is not read, a smaller one after it still may be. */
export function fitsFile(text, budget) {
  if (text.length > budget.files) return false;
  budget.files -= text.length;
  return true;
}

/** Takes the size of `value` (all its texts and keys, repeated ones again) from the budget; false = it does not fit. No recursion: aliases can nest deeper than the stack. */
export function fits(value, budget) {
  const waiting = [value];
  while (waiting.length && budget.left > 0) {
    const v = waiting.pop();
    budget.left -= typeof v === 'string' ? v.length + 1 : 1;
    if (v === null || typeof v !== 'object') continue;
    for (const k of Object.keys(v)) { budget.left -= k.length; waiting.push(v[k]); }
  }
  return budget.left > 0;
}
