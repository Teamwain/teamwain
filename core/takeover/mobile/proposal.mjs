// core/takeover/mobile/proposal.mjs: settings of `mobile.release` (core/mobile/settings.mjs) that fit how the app is built today (T95f1, #923). PURE.
// Only what the recipe says for sure is filled in, and it is always switched off; the rest is a question or a code in `missing`.
import { PLATFORMS, TAG_PATTERN } from '#core/mobile/constants.mjs';
import { releaseSettings, settingsProblems } from '#core/mobile/settings.mjs';
import { workspaceMatcher } from '../workspaces.mjs';
import { CODEMAGIC_APP } from './codemagic.mjs';

/** Only letters, `*` and `?`: brackets and `!` mean something else in every service. */
const SIMPLE = /^[\w./*?-]{1,100}$/;
const tagOf = (pattern) => pattern.replace('{version}', '1.4.2').replace('{n}', '1');

/** A pattern of our tags that starts this workflow, or null. */
function tagPatternOf(tags) {
  if (!tags.length || !tags.every((t) => typeof t.pattern === 'string' && SIMPLE.test(t.pattern) && t.include !== null)) return null;
  const starts = (tag) => tags.some((t) => t.include && workspaceMatcher([t.pattern])(tag)) && !tags.some((t) => !t.include && workspaceMatcher([t.pattern])(tag));
  const candidates = [TAG_PATTERN, ...tags.filter((t) => /^[\w./-]+\*$/.test(t.pattern)).map((t) => `${t.pattern.slice(0, -1)}{version}-rc{n}`)];
  return candidates.find((p) => starts(tagOf(p))) ?? null;
}

/** What a green check of this workflow proves about the phone (`delivery` of core/mobile/checks.mjs); undefined = nothing for sure. */
function deliverySetting(w, platform) {
  if (w.deliveries.some((d) => d.platform === null)) return undefined;
  const values = new Set(w.deliveries.filter((d) => d.platform === platform).map((d) => {
    if (platform === 'ios') return d.to === 'firebase' || (d.to === 'testflight' && d.review === false) ? 'testers' : null;
    if (d.draft === true && d.to !== 'unknown') return 'draft';
    return d.draft === false && !d.held && ['internal', 'closed', 'open', 'firebase', 'link'].includes(d.to) ? 'testers' : null;
  }));
  return values.size === 1 ? [...values][0] ?? undefined : undefined;
}

/** The workflow that releases the phone: started by a tag, else one that sends the app somewhere. More than one = a question. */
function pick(workflows, platform) {
  const own = workflows.filter((w) => w.platforms.includes(platform));
  const tagged = own.filter((w) => w.trigger.on.includes('tag'));
  if (tagged.length) return tagged;
  const known = own.filter((w) => w.deliveries.some((d) => d.to !== 'unknown')); // one that only may send the app is the second choice
  return known.length ? known : own.filter((w) => w.deliveries.length > 0);
}

/** @param {object[]} recipes from `takeoverMobile` @returns {{ proposal: object | null, missing: string[], questions: { code: string, items: string[] }[] }} */
export function proposalOf(recipes) {
  const services = recipes.filter((r) => r.service !== 'fastlane'); // fastlane is a tool the services use
  const used = services.length ? services : recipes;
  if (used.length === 0) return { proposal: null, missing: [], questions: [] };
  if (used.length > 1) return { proposal: null, missing: [], questions: [{ code: 'severalRecipes', items: used.map((r) => r.file) }] };
  const [recipe] = used;
  if (recipe.problem) return { proposal: null, missing: [], questions: [] };
  const questions = [];
  const ask = (code, items) => { if (!questions.some((q) => q.code === code && String(q.items) === String(items))) questions.push({ code, items }); };
  const idOf = (w) => w.id ?? `${recipe.file}:${w.line ?? 1}`;
  const known = PLATFORMS.filter((p) => recipe.workflows.some((w) => w.platforms.includes(p)));
  const checks = {};
  const patterns = [];
  for (const platform of known) {
    const found = pick(recipe.workflows, platform);
    if (found.length !== 1) { ask(found.length ? 'whichWorkflow' : 'noRelease', found.length ? found.map(idOf) : [platform]); continue; }
    const [w] = found;
    const byTag = w.trigger.on.includes('tag') ? tagPatternOf(w.trigger.tags) : null;
    patterns.push(byTag);
    if (!byTag) ask('tag', [idOf(w)]);
    if (recipe.service !== 'codemagic') continue; // how the other services name their check is not known
    if (!w.name) { ask('checkName', [idOf(w)]); continue; }
    const delivery = deliverySetting(w, platform);
    checks[platform] = { name: w.name, ...(delivery ? { delivery } : {}) };
  }
  const tagPattern = patterns.length && patterns.every((p) => p !== null && p === patterns[0]) ? patterns[0] : null;
  if (!tagPattern && patterns.length && patterns.every(Boolean)) ask('tag', known);
  const proposal = {
    enabled: false,
    ...(known.length ? { platforms: known } : {}),
    ...(tagPattern ? { tagPattern } : {}),
    service: { ...(recipe.service === 'codemagic' ? { app: { ...CODEMAGIC_APP } } : {}), checks },
  };
  // the same check as before a real release; without a platform or a tag nothing may be filled in silently by a default
  const missing = settingsProblems(releaseSettings({ mobile: { release: { ...proposal, enabled: true, platforms: known, tagPattern: tagPattern ?? '' } } }));
  return { proposal, missing, questions };
}
