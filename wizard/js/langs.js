// wizard/js/langs.js — the languages of the wizard (T92r, #1052): the ONE list, which of them the page starts in and which a project can have.
// Pure (no DOM, no network, no storage); the same file runs in the browser (window.WizardLangs) and in the tests and scripts/wizard (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WizardLangs = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** T92r (#1052): the languages of the website (site/content/locales.json) in its order. LANGS = the ones with a complete locales/<code>/wizard.json; a project can be only in PROJECT_LANGS, Teamwain has no texts for the others. Tests compare all three. */
  var LANG_NAMES = { en: 'English', cs: 'Čeština', da: 'Dansk', de: 'Deutsch', es: 'Español', fr: 'Français', it: 'Italiano', nl: 'Nederlands', nb: 'Norsk', pl: 'Polski', 'pt-BR': 'Português (Brasil)', fi: 'Suomi', sv: 'Svenska', ja: '日本語', 'zh-TW': '繁體中文', ko: '한국어' };
  var LANGS = ['en', 'cs', 'da', 'de', 'es', 'fr', 'it', 'nl', 'nb', 'pl', 'pt-BR', 'fi', 'sv', 'ja', 'zh-TW', 'ko'];
  var PROJECT_LANGS = ['en', 'cs', 'de'];
  function projectLang(lang) { return PROJECT_LANGS.indexOf(lang) >= 0 ? lang : 'en'; }
  /** A language of the browser -> our code: every Portuguese is `pt-BR`, both written forms of Norwegian are `nb`, only traditional Chinese is `zh-TW` (simplified = ''). */
  function langOf(tag) {
    var t = String(tag || '').toLowerCase().split(/[-_]/);
    if (t[0] === 'zh') return t.indexOf('hans') < 0 && /,(hant|tw|hk|mo)\b/.test(t.join()) ? 'zh-TW' : '';
    return { no: 'nb', nn: 'nb', pt: 'pt-BR' }[t[0]] || t[0];
  }
  /** The first language of the page: the remembered one, else the first one of the browser we have, else English. */
  function pickLang(saved, wanted, langs) {
    return [saved].concat((wanted || []).map(langOf)).filter(function (l) { return (langs || LANGS).indexOf(l) >= 0; })[0] || 'en';
  }
  /** The options of a `<select>`, each language in its own words. */
  function options(lang) {
    return LANGS.map(function (l) { return '<option value="' + l + '" lang="' + l + '"' + (l === lang ? ' selected' : '') + '>' + LANG_NAMES[l] + '</option>'; }).join('');
  }

  return { LANGS: LANGS, LANG_NAMES: LANG_NAMES, PROJECT_LANGS: PROJECT_LANGS, projectLang: projectLang, pickLang: pickLang, options: options };
});
