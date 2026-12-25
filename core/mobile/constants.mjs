// core/mobile/constants.mjs: shared names and limits of the mobile release core (T95c1, #912). Data only.
export const PLATFORMS = Object.freeze(['android', 'ios']);
export const isPlatform = (p) => PLATFORMS.includes(p);
export const SHA40 = /^[0-9a-f]{40}$/;
/** The version people see: two or three numbers without leading zeros. Anything else (`1.2.3-beta`) is asked about, never cut to size. */
export const VERSION_RE = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:\.(0|[1-9]\d{0,8}))?$/;
/** Highest build number accepted (the documented maximum of `versionCode` on Google Play; used for both platforms). */
export const MAX_BUILD = 2_100_000_000;
/** The address of the build service when the project sets none; a link is shown only when it leads there. */
export const SERVICE_URL = 'https://codemagic.io';
/** The tag of an attempt when the project sets no pattern: `v1.4.3-rc2`. */
export const TAG_PATTERN = 'v{version}-rc{n}';
/** The app of GitHub Actions itself (public id): it writes the tests, so it can never be the service that builds the app. */
export const ACTIONS_APP = Object.freeze({ id: 15368, slug: 'github-actions' });
/** The display names of the two workflows whose run watches the build, by the way of approving; a test keeps them equal to the templates. */
export const WATCH_RUN = Object.freeze({ reply: 'Mobile app - release a version', buttons: 'Mobile app - answer to a release' });
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
/** A `Date` or a full ISO time with a zone → milliseconds; anything else = `NaN` (`Date.parse` alone would read `1` as a year). */
export const timeOf = (x) => (x instanceof Date ? x.getTime() : typeof x === 'string' && TIME.test(x) ? Date.parse(x) : NaN);
export const isBuild = (n) => Number.isSafeInteger(n) && n >= 0 && n <= MAX_BUILD;
