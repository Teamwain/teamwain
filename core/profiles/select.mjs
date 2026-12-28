// core/profiles/select.mjs — the selection rules R1-R6 of the advisor as ONE pure function (T14b, issue #316; design § 4).
// No I/O, no AI: the advisor in somebody else's chat is not trusted, these rules are (the validator re-evaluates them over `params`).
import {
  BUDGETS, CATALOG, DEFAULT_PROFILE, ENABLED_PHASE, LIMITS, MOBILE_DEVICES, NATIVE_ANDROID_HARDWARE, NATIVE_APPLE_ONLY, UNSURE_PROFILE,
} from './catalog.mjs';

/** The most conservative answers = what "I do not know" means: nothing shared, no store, no native, no money, nothing owned. Missing params fall back to these. */
export const DEFAULT_PARAMS = Object.freeze({
  audience: 'me', devices: Object.freeze([]), distribution: 'link', data: 'none', offline: 'no', visibility: 'public',
  has: Object.freeze({ mac: false, appleDev: false, googlePlay: false }), budget: '0', native: Object.freeze([]), unknown: 0,
  kind: 'app', experience: 'none', sameUi: false,   // T17a: Q1 kind (old blocks: app); T16a: Q9 "what do you already know", Q10 "the same look everywhere"; old result blocks without them mean none / false
});

const list = (v) => (Array.isArray(v) ? v : []);
const any = (items, set) => items.some((x) => set.includes(x));

/** Fill the gaps of `params` with DEFAULT_PARAMS (a new object; never mutates). */
export function withDefaults(params) {
  const p = params && typeof params === 'object' ? params : {};
  return {
    ...DEFAULT_PARAMS, ...p,
    devices: list(p.devices), native: list(p.native),
    has: { ...DEFAULT_PARAMS.has, ...(p.has && typeof p.has === 'object' ? p.has : {}) },
  };
}

/**
 * Which profile do the answers lead to? The first rule that applies wins (§ 4):
 *  R8 (T17a, checked FIRST: a tool is not an app) kind is `tool` or `dashboard`     -> python-data  (phase 2: `dashboard` is recommended as web-pwa, `tool` as unsure, always with a note why)
 *  R1 Apple-only native feature + a Mac + (Apple membership or 99 USD budget) -> ios-swift  (phase 2: recommended as expo until ENABLED_PHASE is raised, D2)
 *  R2 Android hardware feature and ONLY Android                               -> android-kotlin
 *  R7 Flutter experience OR wants the same UI everywhere, AND (store OR a mobile device) -> flutter  (T16a; phase 2: recommended as expo until ENABLED_PHASE is raised)
 *     Order of #351: web (R5) -> Expo (R3) -> Flutter (R7) -> Kotlin/Swift (R2/R1, only with an explicit native need). A beginner without Flutter experience never reaches R7.
 *  R3 store distribution or any native feature                                -> expo
 *  R4 shared or company data                                                  -> web-auth
 *  R6 more than 3 "I do not know" answers                                     -> unsure   (evaluated before R5: R5 is "everything else", so after it R6 could never apply)
 *  R5 everything else                                                         -> web-pwa
 * T48a (#545, decision of 17. 12. 2026): a BEGINNER never gets a native profile. R1, R2, R7 and the Expo branch of R3 apply only with `advanced: true` (the old rules, kept for
 * tests and for a future explicit "advanced" path; a stored `app.profile` is read by the config, not by these rules, so it is untouched). Without it R3 means: a store or native wish
 * -> the web app (`web-auth` with shared data) + the hint `storeLater` ("the store comes later, a step for advanced users").
 * T147 (#1329): with `sharedLater: true` an app with shared data starts as `web-pwa` (R3 and R4): it works at once with the data of one person and gets the shared ones at the end, from the last page of the wizard. The answer `data` stays as it was given.
 * `notes` are codes of hints for the person (texts: `profiles.note.<code>`), never decisions.
 * @param {object} rawParams advisor params (see advisor-result.mjs); missing parts mean the most conservative answer
 * @param {{ phase?: number, advanced?: boolean }} [o] phase: highest catalog phase that may be recommended (default ENABLED_PHASE); advanced: allow native profiles (default false = beginner)
 * @returns {{ profile: string, rule: 'R1'|'R2'|'R3'|'R4'|'R5'|'R6'|'R7'|'R8', notes: string[], deferredFrom?: string }}
 */
export function selectProfile(rawParams, { phase = ENABLED_PHASE, advanced = false } = {}) {
  const p = withDefaults(rawParams);
  const appleOnly = any(p.native, NATIVE_APPLE_ONLY);
  const appleReady = p.has.mac === true && (p.has.appleDev === true || p.budget === 'yearly99');
  const onlyAndroid = p.devices.length === 1 && p.devices[0] === 'android';
  const unknown = Number.isInteger(p.unknown) ? p.unknown : 0;
  const wantsFlutter = p.experience === 'flutter' || p.sameUi === true;
  const mobileOrStore = p.distribution === 'store' || any(p.devices, MOBILE_DEVICES);

  const shared = p.data === 'shared' || p.data === 'company', later = shared && p.sharedLater === true;
  const sharedApp = later ? DEFAULT_PROFILE : 'web-auth';

  const notes = [];
  let profile; let rule; let deferredFrom;
  if (p.kind === 'tool' || p.kind === 'dashboard') { profile = 'python-data'; rule = 'R8'; }
  else if (advanced && appleOnly && appleReady) { profile = 'ios-swift'; rule = 'R1'; }
  else if (advanced && any(p.native, NATIVE_ANDROID_HARDWARE) && onlyAndroid) { profile = 'android-kotlin'; rule = 'R2'; }
  else if (advanced && wantsFlutter && mobileOrStore) { profile = 'flutter'; rule = 'R7'; }
  else if (p.distribution === 'store' || p.native.length > 0) {
    // R3: advanced = Expo (the old rule); beginner = the web app (T48a), with shared data it is the one with login
    if (advanced) profile = 'expo'; else { profile = shared ? sharedApp : DEFAULT_PROFILE; notes.push('storeLater'); }
    rule = 'R3';
  }
  else if (shared) { profile = sharedApp; rule = 'R4'; }
  else if (unknown > LIMITS.unknownThreshold) { profile = UNSURE_PROFILE; rule = 'R6'; }
  else { profile = DEFAULT_PROFILE; rule = 'R5'; }

  if (later && profile === DEFAULT_PROFILE) notes.push('sharedLater');

  if (CATALOG[profile].phase > phase) {
    deferredFrom = profile;
    if (deferredFrom === 'python-data') {
      if (p.kind === 'dashboard') { profile = 'web-pwa'; notes.push('pythonDashboardDeferred'); } else { profile = UNSURE_PROFILE; notes.push('pythonToolDeferred'); }
    }
    else { profile = 'expo'; if (deferredFrom === 'flutter') notes.push('flutterDeferred'); else notes.push('nativeSwiftDeferred'); }
  }
  if (advanced && appleOnly && !appleReady) notes.push('appleNeedsMacAndMembership');
  const apple = p.devices.includes('iphone') || p.devices.includes('ipad');
  if (['expo', 'flutter'].includes(profile) && p.distribution === 'store' && apple && p.has.appleDev !== true && p.budget !== 'yearly99') notes.push('iosStoreNeedsMembership');
  if (profile === 'web-auth' && p.data === 'company') notes.push('companyEmailFirst');
  if (p.visibility === 'private' && ['web-pwa', 'web-auth', UNSURE_PROFILE].includes(profile)) notes.push('privateRepoNeedsPro');
  if (p.offline === 'full' && shared) notes.push('offlineFullIsHard');
  return Object.freeze({ profile, rule, notes: Object.freeze(notes), ...(deferredFrom ? { deferredFrom } : {}) });
}

// Hard check that the budget enum used by the rules is the catalog one (a renamed value must not silently disable R1).
if (!BUDGETS.includes('yearly99')) throw new Error('catalog BUDGETS lost the value used by rule R1');
