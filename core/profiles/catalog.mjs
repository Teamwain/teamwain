// core/profiles/catalog.mjs — the catalog of app profiles as DATA (T14b, issue #316; design: docs/rozhodnuti/2026-12-14-poradce-a-profily.md § 3).
// A profile = WHAT is built (goal + technology). WHO builds it (Claude / Codex) is the `adapters.sessions` axis and is not decided here.
// One source: IDs, rank, enums and limits live here only; the config schema, the validator and the rules import them (tests pin the schema against this file).
// IDs are frozen after T14b is merged. Texts for people are NOT here: `locales/<lang>/profiles.json` (`profiles.profile.<id>.title|summary`).

/** Schema id of the advisor result block, and the marker line that starts the block. */
export const RESULT_SCHEMA = 'teamwain-profile/1';
export const BLOCK_MARKER = '<!-- teamwain-profile v1 -->';

/** Profile of "I do not know yet" and the default profile of every project that has none. */
export const UNSURE_PROFILE = 'unsure';
export const DEFAULT_PROFILE = 'web-pwa';

/**
 * Highest catalog `phase` the advisor may recommend today (decision D2, 14. 12. 2026: native Swift is in the catalog as phase 2,
 * the advisor recommends Expo meanwhile; Flutter moved to phase 1 in T16d). Raise it when the phase 2 profiles are really built.
 */
export const ENABLED_PHASE = 1;

// Fixed enums of the advisor answers (§ 2). A parameter is always one of these values, never free text.
export const AUDIENCES = Object.freeze(['me', 'family', 'team', 'public']);
export const DEVICES = Object.freeze(['iphone', 'ipad', 'android', 'computer']);
export const DISTRIBUTIONS = Object.freeze(['link', 'store']);
export const DATA_MODES = Object.freeze(['none', 'shared', 'company']);
export const OFFLINE_MODES = Object.freeze(['no', 'read', 'full']);
export const VISIBILITIES = Object.freeze(['public', 'private']);
export const BUDGETS = Object.freeze(['0', 'once25', 'yearly99']);
export const NATIVE_FEATURES = Object.freeze(['healthkit', 'widgets', 'watch', 'bluetooth', 'nfc', 'background']);
/** Native features that only exist on Apple platforms (rule R1), and hardware / background features the Android profile exists for (rule R2). */
export const NATIVE_APPLE_ONLY = Object.freeze(['healthkit', 'widgets', 'watch']);
export const NATIVE_ANDROID_HARDWARE = Object.freeze(['bluetooth', 'nfc', 'background']);
/** What the person wants to END UP with (question Q1, T17a): an app (web / mobile) or a tool / automation / bot, or a dashboard with data. Old result blocks without it mean `app`. */
export const KINDS = Object.freeze(['app', 'tool', 'dashboard']);
export const HAS_KEYS = Object.freeze(['mac', 'appleDev', 'googlePlay']);
/** What the person already knows (question Q9, T16a): decides whether Flutter is offered (rule R7). `none` is also what "I do not know" means. */
export const EXPERIENCES = Object.freeze(['none', 'web', 'flutter', 'kotlin', 'swift', 'other']);
/** Mobile devices: a Flutter recommendation needs the store or at least one of them (rule R7). */
export const MOBILE_DEVICES = Object.freeze(['iphone', 'ipad', 'android']);

/** Limits of the advisor result block (§ 5). Display texts are shown only, never executed. */
export const LIMITS = Object.freeze({
  blockMaxBytes: 8192,        // the JSON of the block
  inputMaxBytes: 65536,       // the whole pasted text (a guard before any parsing)
  appNameMax: 40,
  textMax: 600,               // firstWin, why; the wizard counts with the same (LIMITS.text of wizard/js/model.js, a test)
  unknownMax: 11,             // number of questions (Q1 kind + Q2-Q9 + Q10 experience + Q11 same UI); old blocks with up to 10 stay valid
  unknownThreshold: 3,        // MORE "I do not know" answers than this = `unsure` (rule R6)
});

const profile = (p) => Object.freeze({ ...p, stack: Object.freeze(p.stack), accounts: Object.freeze(p.accounts), optionalAccounts: Object.freeze(p.optionalAccounts ?? []) });

/**
 * The catalog, ordered from the simplest to the most demanding profile (`rank` is the same order and decides "the simpler one", decision D3).
 * `technical` = what `teamwain.config.json` stores (`app.profile`): `unsure` is technically `web-pwa` + `app.undecided: true` (§ 3.6).
 * `phase` 2 = in the catalog, not recommended yet (D2). `requiresMac`: the preview exists only on a Mac (§ 3.4).
 */
export const CATALOG = Object.freeze({
  unsure: profile({ id: 'unsure', rank: 0, phase: 1, technical: 'web-pwa', requiresMac: false, stack: ['vite', 'preact', 'typescript', 'pwa'], preview: 'pages-url', accounts: ['github'] }),
  'web-pwa': profile({ id: 'web-pwa', rank: 1, phase: 1, technical: 'web-pwa', requiresMac: false, stack: ['vite', 'preact', 'typescript', 'pwa'], preview: 'pages-url', accounts: ['github'] }),
  'web-auth': profile({ id: 'web-auth', rank: 2, phase: 1, technical: 'web-auth', requiresMac: false, stack: ['vite', 'preact', 'typescript', 'pwa', 'supabase'], preview: 'pages-url', accounts: ['github', 'supabase'] }),
  expo: profile({ id: 'expo', rank: 3, phase: 1, technical: 'expo', requiresMac: false, stack: ['expo', 'react-native', 'typescript'], preview: 'expo-go', accounts: ['github', 'expo'] }),
  // phase 1 since T16d (#426): the starter (T16b), the app-build job and iOS through Codemagic (T16c) exist, so the advisor may recommend it (rule R7). Codemagic (iOS without a Mac) is an optional account.
  flutter: profile({ id: 'flutter', rank: 4, phase: 1, technical: 'flutter', requiresMac: false, stack: ['dart', 'flutter'], preview: 'web', accounts: ['github', 'codemagic'], optionalAccounts: ['codemagic'] }),
  'android-kotlin': profile({ id: 'android-kotlin', rank: 5, phase: 1, technical: 'android-kotlin', requiresMac: false, stack: ['kotlin', 'jetpack-compose', 'gradle'], preview: 'apk', accounts: ['github'] }),
  'ios-swift': profile({ id: 'ios-swift', rank: 6, phase: 2, technical: 'ios-swift', requiresMac: true, stack: ['swift', 'swiftui', 'xcode'], preview: 'simulator', accounts: ['github', 'apple-developer'] }),
  // T17a: a tool / automation / bot / dashboard, not an app. Phase 1 since T17d (#435): the starter (T17b), the scheduled run (T17c) and the Streamlit dashboard exist, so the advisor recommends it (rule R8).
  // `preview: 'none'` (a script has nothing to open); a dashboard host (Streamlit Community Cloud) is an optional account, never required.
  'python-data': profile({ id: 'python-data', rank: 7, phase: 1, technical: 'python-data', requiresMac: false, stack: ['python'], preview: 'none', accounts: ['github', 'streamlit'], optionalAccounts: ['streamlit'] }),
});

/** All profile IDs, simplest first (the order of the advisor texts). */
export const PROFILE_IDS = Object.freeze(Object.values(CATALOG).sort((a, b) => a.rank - b.rank).map((p) => p.id));
/** The IDs `app.profile` of the config may hold (`unsure` is never stored: it is `web-pwa` + `undecided`). One source for the config schema enum. */
export const CONFIG_PROFILE_IDS = Object.freeze([...new Set(PROFILE_IDS.map((id) => CATALOG[id].technical))]);

export const isProfileId = (v) => typeof v === 'string' && Object.hasOwn(CATALOG, v);
/** The simpler of two profile IDs (decision D3: on a disagreement the simpler profile wins). */
export const simplerProfile = (a, b) => (CATALOG[a].rank <= CATALOG[b].rank ? a : b);

/** `app` section of the config for a decided profile: `unsure` is stored as the default profile + `undecided: true`. */
export function appSection(id) {
  if (!isProfileId(id)) throw new Error(`unknown profile id: ${JSON.stringify(id)}`);
  return id === UNSURE_PROFILE ? { profile: DEFAULT_PROFILE, undecided: true } : { profile: CATALOG[id].technical };
}

/** Semantic checks of a parsed `app` section that the minimal schema cannot say. Returns error texts (empty = fine); `undefined` section = fine (today's behaviour). */
export function appConfigProblems(app) {
  if (app === null || typeof app !== 'object' || Array.isArray(app)) return []; // missing = fine; a wrong type is the schema's error (T14d: parseProjectConfig calls this after the schema)
  const out = [];
  if (app.undecided === true && app.profile !== DEFAULT_PROFILE) out.push(`app.undecided is only valid with profile ${DEFAULT_PROFILE}, got ${JSON.stringify(app.profile)}`);
  return out;
}
