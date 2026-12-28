// core/i18n/typography.mjs — the small marks of a language that nobody should have to type (site/content/LANGUAGES.md): a space that must not break, the French spaces, a real apostrophe.
// Used by the website when it reads a text (site/build/load.mjs) and by the wizard when its site is put together (scripts/wizard/stage.mjs). The files keep ordinary spaces.
// It is here and not in site/, because the public repo has the wizard but not the website.
const NBSP = '\u00a0', NARROW = '\u202f';
/** A preposition or a conjunction of one letter never stays alone at the end of a line. */
const oneLetter = (letters) => [new RegExp(`(?<=^|[\\s(„«])([${letters}${letters.toUpperCase()}]) (?=\\S)`, 'gmu'), `$1${NBSP}`];

const RULES = {
  cs: [oneLetter('ksvzouai')],
  pl: [oneLetter('wziaou')],
  fr: [[/ (?=[;!?])/g, NARROW], [/ (?=:(?:\s|$))/gm, NBSP], [/« /g, `«${NBSP}`], [/ »/g, `${NBSP}»`]],
};
const APOSTROPHE = [/(?<=\p{L})'(?=\p{L})|(?<=^|\s)'(?=s\s)/gmu, '’']; // "l'IA"; Dutch "'s ochtends"

/** @param {string} locale @param {string} source the language the texts are written in first: its files are quoted elsewhere word for word, so it stays as it is */
export function typeset(text, locale, source = 'en') {
  if (locale === source) return text;
  const words = (part) => [...(RULES[locale] ?? []), APOSTROPHE].reduce((t, [from, to]) => t.replace(from, to), part);
  // `code` stays as it is; the words before it are read with its first backtick, so a letter on its own holds on to the code too
  return text.split(/(`[^`]*`)/).map((part, i, all) => (i % 2 ? part : i + 1 < all.length ? words(`${part}\``).slice(0, -1) : words(part))).join('');
}

/** The same for every string of a value; the keys stay. */
export function typesetAll(value, locale, source) {
  if (typeof value === 'string') return typeset(value, locale, source);
  if (Array.isArray(value)) return value.map((v) => typesetAll(v, locale, source));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, typesetAll(v, locale, source)]));
  return value;
}
