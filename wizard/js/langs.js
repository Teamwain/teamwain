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
  /** T149: prepositions and conjunctions of the 16 languages that must not stand in the name of a project ("prehled-dovolenych-pro"). As nameFrom sees them: Latin letters without accents, three at least (shorter ones never get into a name; ja, zh-TW and ko have none). Words that mean a thing in another language ("door", "men", "off") are left out. */
  var SMALL_WORDS = ('and because but for from into nor onto over per than through under until upon via when while with within without have need want would like small little ' // en
    + 'aby ale ani bez behem jako kdyz kvuli mezi nad nebo okolo pod podle pokud pres pro proti protoze pred pri vedle mam mame chci chceme potrebuji potrebuju potrebujeme maly mala male malou pisu ' // cs
    + 'albo dla gdy lub miedzy oraz przed przez przy chce chcemy potrzebuje potrzebujemy ' // pl
    + 'aber auf aus bei beim bis fur gegen mit nach oder ohne seit uber und unter vom von vor weil wenn zum zur zwischen ein eine einen ich habe wir haben mochte brauche kleine kleinen kleines ' // de
    + 'aan als bij maar met naar naast tot tussen uit van voor zonder heb hebben wil willen nodig ' // nl
    + 'att eller efter fra fran inden mellan mellem mellom och till uden utan uten ved har behover vill vil trenger onsker liten smal ' // da, nb, sv
    + 'avec aux chez dans depuis des entre mais par pour sans sous sur vers avons veux voulons besoin petit petite petits petites ' // fr
    + 'como con cuando desde del hacia hasta para pero por segun sin sobre tengo tenemos quiero queremos necesito necesitamos pequeno pequena pequenos pequenas ' // es
    + 'agli alla alle allo dagli dal dalla dei degli della delle dello nei nel nella senza sul sulla tra abbiamo voglio vogliamo vorrei piccola piccolo piccoli piccole ' // it
    + 'ate com das dos nas nos pela pelo sem tenho temos quero precisamos ' // pt-BR
    + 'etta ilman kanssa kuin kun mutta seka tai varten haluan haluamme tarvitsen tarvitsemme pieni pienen').split(' '); // fi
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

  /** Who chose something in this browser, without writing down who it was: a short mark of the GitHub name. Two people of one browser differ, the name cannot be read back. */
  function markOf(login) { var h = 2166136261, s = String(login || '').toLowerCase(), i; if (!s) return ''; for (i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

  return { markOf: markOf, LANGS: LANGS, LANG_NAMES: LANG_NAMES, PROJECT_LANGS: PROJECT_LANGS, SMALL_WORDS: SMALL_WORDS, projectLang: projectLang, pickLang: pickLang, options: options };
});
