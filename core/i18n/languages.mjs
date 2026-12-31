// core/i18n/languages.mjs — the ONE list of supported languages (T7c, issue #190). Adding a language = a new folder `locales/<code>/` + one entry here
// (a test pins that the list, the folders and the enum of `project.language` in the config schema agree).
export const LANGUAGES = Object.freeze(['en', 'cs', 'de']);
/** Language of a NEW project and the last link of every fallback chain (the language of GitHub). */
export const DEFAULT_LANGUAGE = 'en';
/** Language of an EXISTING config without `project.language`: today's behaviour (parity with the upstream factory). */
export const LEGACY_LANGUAGE = 'cs';
export const isLanguage = (v) => typeof v === 'string' && LANGUAGES.includes(v);
/** `undefined` when valid, else an error text (for `--language` and the wizard answer). */
export const languageProblem = (v) => (isLanguage(v) ? undefined : `language must be one of ${LANGUAGES.join('|')}, got ${JSON.stringify(v)}`);
