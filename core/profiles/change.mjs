// core/profiles/change.mjs — change of the profile of an existing project (T14k, issue #325; design docs/rozhodnuti/2026-12-14-poradce-a-profily.md § 7 and § 5b).
// Pure: a config and a target profile ID in, a plan out (no I/O, no network). The PR itself is opened by change-pr.mjs, the commands are bin/commands/profile.mjs.
// A change is ONLY a new `app` section of teamwain.config.json: no workflow file depends on the profile (design § 6). Only the building blocks (`.teamwain/blocks/`) do: `teamwain sync` after the merge replaces them (T89d2).
import { CATALOG, ENABLED_PHASE, UNSURE_PROFILE, appSection, isProfileId } from './catalog.mjs';
import { activeProfile } from './gate.mjs';

/** Hidden first line of the PR body: a person or the Dispatcher finds a profile-change PR by it (the text of the PR is never an instruction). */
export const CHANGE_MARK = '<!-- teamwain-profile-change v1 -->';
/** Branch of the change: the ID is a catalog value (checked), so the name can never carry anything else. */
export const branchFor = (id) => `teamwain/profile-${id}`;

const WEB = ['web-pwa', 'unsure'];
const NATIVE = ['android-kotlin', 'ios-swift'];
/** Profiles whose apps are published under a bundle ID / package name in a store (it cannot change after the release, § 7). */
const STORE_PROFILES = ['expo', 'flutter', ...NATIVE];

/** Manual steps of a profile as codes (texts: `profiles.change.check.<code>`). Order = the order of the checklist. */
const CHECKLIST = Object.freeze({
  unsure: ['pagesOn', 'decideLater'],
  'web-pwa': ['pagesOn'],
  'web-auth': ['supabaseAccount', 'supabaseSecrets'],
  expo: ['expoAccount', 'expoToken', 'storeAccounts'],
  flutter: ['flutterSdk', 'codemagicIos', 'storeAccounts'],
  'android-kotlin': ['androidSdk', 'signingKey', 'limitedDistribution'],
  'python-data': ['pythonVersion', 'secretsInEnv', 'dashboardHost'],
  'ios-swift': ['macNeeded', 'appleMembership', 'xcodeCloud', 'macosCost'],
});

/** The profile ID a config stands for: `unsure` when `app.undecided` is set (it is stored as `web-pwa` + `undecided`), else `app.profile`, else the default. */
export function currentProfile(config) {
  return config?.app?.undecided === true ? UNSURE_PROFILE : activeProfile(config);
}

/**
 * How hard is the move from → to (design § 7). Codes have texts `profiles.change.verdict.<code>`.
 *  same        nothing to do
 *  decide      unsure <-> web-pwa: only the label changes
 *  easy        web-pwa/unsure -> web-auth: no rewrite, add the Supabase template
 *  webDown     web-auth -> web-pwa/unsure: data stay in Supabase, the app has to stop using them
 *  rewriteUi   web-* -> expo: the UI is rewritten (DOM -> React Native), `src/core/**` and the data are kept
 *  expoToWeb   expo -> web-*: the Expo web build already exists
 *  newProject  anything to/from a native profile, or expo -> web-auth after a store release: a full rewrite of the UI, a new project in the same repository
 */
export function verdictOf(from, to) {
  if (from === to) return 'same';
  if (WEB.includes(from) && WEB.includes(to)) return 'decide';
  if (WEB.includes(from) && to === 'web-auth') return 'easy';
  if (from === 'web-auth' && WEB.includes(to)) return 'webDown';
  if ((WEB.includes(from) || from === 'web-auth') && to === 'expo') return 'rewriteUi';
  if (from === 'expo' && (WEB.includes(to) || to === 'web-auth')) return 'expoToWeb';
  return 'newProject';
}

/**
 * Plan of a change.
 * - risk `B` when the target is a profile of a later phase (native Swift: macOS minutes and a paid membership, § 5b "změna na ios-swift = risk B"), else `A`.
 * - `later` = the target is not built yet (decision D2): the PR says so loudly.
 * @returns {{ from: string, to: string, same: boolean, app: object, verdict: string, risk: 'A'|'B', later: boolean, checklist: string[] }}
 */
export function planChange(config, target) {
  if (!isProfileId(target)) throw new Error(`unknown profile id: ${JSON.stringify(String(target).slice(0, 40))}`);
  const from = currentProfile(config);
  const same = from === target;
  const later = CATALOG[target].phase > ENABLED_PHASE;
  const checklist = [...CHECKLIST[target], ...(STORE_PROFILES.includes(target) ? ['bundleId'] : []), 'profileVariable'];
  return Object.freeze({ from, to: target, same, app: appSection(target), verdict: verdictOf(from, target), risk: later ? 'B' : 'A', later, checklist });
}
