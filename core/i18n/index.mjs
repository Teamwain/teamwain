// core/i18n/index.mjs — message catalogs and `t()` (T7c, issue #190). Pure apart from reading `locales/<lang>/<area>.json` once per file.
//   t('setup.question.language', { name: 'x' }, 'cs')  -> text of the key in that language, `{name}` replaced.
// Key = `<area>.<name>`: the first segment is the catalog FILE (`locales/<lang>/<area>.json`), the rest is a flat key inside it (dots allowed).
// Lookup chain: the language -> `en` -> the key itself (visible, never a throw) + the key is recorded in `missingKeys()` (tests assert it is empty).
// Rule "who reads it": only text for people outside development goes to a catalog; developer errors (`throw new Error(...)`) and logs stay English in the code.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DEFAULT_LANGUAGE, LEGACY_LANGUAGE, LANGUAGES, isLanguage } from './languages.mjs';

export { DEFAULT_LANGUAGE, LEGACY_LANGUAGE, LANGUAGES, isLanguage, languageProblem } from './languages.mjs';
export const LOCALES_DIR = resolve(import.meta.dirname, '..', '..', 'locales');

const cache = new Map(); // `${dir}|${lang}|${area}` -> object | null
const missing = new Set();

function catalog(lang, area, dir) {
  const id = `${dir}|${lang}|${area}`;
  if (!cache.has(id)) {
    const file = join(dir, lang, `${area}.json`);
    cache.set(id, existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
  }
  return cache.get(id);
}

/** `{name}` -> `vars.name`; a placeholder without a value stays visible (`{name}`), never `undefined`. */
export const interpolate = (text, vars = {}) => text.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (m, k) => (Object.hasOwn(vars, k) && vars[k] != null ? String(vars[k]) : m));

/** Text of a key in a language (`lang` default = `en`), falling back to `en`, then to the key. @param {{ dir?: string }} [o] `dir` = catalog root (tests) */
export function t(key, vars = {}, lang = DEFAULT_LANGUAGE, { dir = LOCALES_DIR } = {}) {
  const i = key.indexOf('.');
  const area = i > 0 ? key.slice(0, i) : '';
  const name = key.slice(i + 1);
  if (area && /^[a-z][a-z0-9-]*$/.test(area)) {
    for (const l of new Set([isLanguage(lang) ? lang : DEFAULT_LANGUAGE, DEFAULT_LANGUAGE])) {
      const text = catalog(l, area, dir)?.[name];
      if (typeof text === 'string') return interpolate(text, vars);
    }
  }
  missing.add(key);
  return key;
}

/** `t` bound to a language: `const tr = translator('cs'); tr('init.languageNote', { language })`. */
export const translator = (lang, o) => (key, vars) => t(key, vars, lang, o);

/** Keys that were asked for and found nowhere (sorted). The tests assert `[]`; at runtime the key shows in the output instead. */
export const missingKeys = () => [...missing].sort();
export const resetMissing = () => missing.clear();
export const clearCatalogCache = () => cache.clear();

/**
 * The language of a project. Order: `project.language` of the config -> `--language` -> (an existing config without it = `cs`, a new project = `en`).
 * @param {{ config?: object, flag?: string }} [o] `config` = a parsed config (its absence = a new project)
 */
export function pickLanguage({ config, flag } = {}) {
  const configured = config?.project?.language;
  if (isLanguage(configured)) return configured;
  if (isLanguage(flag)) return flag;
  return config ? LEGACY_LANGUAGE : DEFAULT_LANGUAGE;
}
