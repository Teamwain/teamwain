// core/rename/map.mjs — T63b+c (#607): the rename tovarna → Teamwain. ONE source of the rename table,
// used by the one-time rename of this repo, by `teamwain migrate` (core/rename/migrate.mjs) and by the guard
// test (core/rename/__tests__/old-names.test.mjs). No dual compatibility: the product reads only the new names.

/** The table of the issue, for people (README of the change, REPORT). The regexes below implement it. */
export const RENAME_TABLE = Object.freeze([
  ['product name in texts for people (továrna / tovarna / Tovarna)', 'Teamwain (category "AI harness")'],
  ['files tovarna.*.json, schemas/tovarna*', 'teamwain.*.json, schemas/teamwain*'],
  ['workflows tovarna-*.yml (and their uses: references)', 'teamwain-*.yml'],
  ['CLI bin/tovarna, npx tovarna, npm scripts', 'teamwain'],
  ['variables TOVARNA_*', 'TEAMWAIN_*'],
  ['labels tovarna:*, tovarna-*', 'teamwain:*, teamwain-*'],
  ['markers tovarna-profile v1 and similar', 'teamwain-profile v1'],
  ['state directory .tovarna/', '.teamwain/'],
  ['public repositories moodal-sro/tovarna*', 'teamwain/teamwain*'],
]);

export const OLD = 'tovarna';
export const NEW = 'teamwain';
export const NEW_DISPLAY = 'Teamwain';

/**
 * Occurrences that keep the old word on purpose (masked before any rule runs):
 * the development and the e2e repositories tovarna-dev and tovarna-e2e (their names do not change), ids and names of the
 * upstream that tovarna only quotes (incl. its task ids „TOVÁRNA T1 (#938)“), the owner's own Claude skill `tovarna-recenze` (not shipped here)
 * and the Czech adjective „tovární“ (factory-made, a common word, not the product).
 */
export const PRESERVE = Object.freeze([
  /tovarna-(?:dev|e2e)(?![\w-])/gi,
  /PmTovarnaBot/g,
  /\b(?:Z-)?TOVARNA-REPA-\d+/g,
  /\bVETO-ROZSIRENI-R1-TOVARNA\b/g,
  /\btovarna-deploy-\d{2}\b/g,
  /\btovarna-recenze\b/g,
  /TOVÁRNA(?= (?:T\d|#\d|Dispatcher))/gu,
  /(?<![\p{L}\p{N}_])[Tt]ov[aá]rn(?:í|ího|ímu|ím|ích|ími)(?![\p{L}\p{N}_])/gu,
]);

/** Rules for every text (code and prose), in order. */
export const RULES = Object.freeze([
  [/moodal-sro\/tovarna-start(?![\w-])/g, 'teamwain/teamwain-start'],
  [/moodal-sro\/tovarna(?![\w-])/g, 'teamwain/teamwain'],
  // Czech forms of the product noun (továrna, továrny, továrnu, továrnou, továrně; with or without diacritics) → „Teamwain“, not declined.
  [/(?<![\p{L}\p{N}_\-./])[Tt]ov[aá]rn(?:ou|[yuěe])(?![\p{L}\p{N}_-])/gu, NEW_DISPLAY],
  [/(?<![\p{L}\p{N}_\-./])[Tt]ovárna(?![\p{L}\p{N}_])/gu, NEW_DISPLAY],
  [/TOVARNA/g, 'TEAMWAIN'],
  [/Tovarna/g, NEW_DISPLAY],
  [/tovarna/g, NEW],
]);

/** CLI subcommands: `tovarna init` in prose is a command, so it stays lowercase. */
export const CLI_WORDS = Object.freeze(['init', 'sync', 'setup', 'template', 'ui', 'profile', 'routines', 'repomap', 'doctor', 'chat-ok', 'approval', 'touches-scope', 'dispatch', 'build', 'team', 'secrets', 'overview', 'migrate']);

// a bare lowercase `tovarna` in a sentence (not part of a path, name, label, command or code) is the product name.
const PROSE = new RegExp(`(?<![\\w\\-./@'"{$\\\\:])(?<!npx )tovarna(?![\\w\\-/@'"}\\\\]|[.:][\\w/])(?! (?:${CLI_WORDS.join('|')})\\b)`, 'g');
const INLINE_CODE = /(```[\s\S]*?```|`[^`\n]*`)/g;

const mask = (text, held) => PRESERVE.reduce((t, re) => t.replace(re, (m) => { held.push(m); return `\u0000${held.length - 1}\u0000`; }), text);
const unmask = (text, held) => text.replace(/\u0000(\d+)\u0000/g, (_, i) => held[Number(i)]);
const applyRules = (text) => RULES.reduce((t, [re, to]) => t.replace(re, to), text);
const prose = (text) => text.split(INLINE_CODE).map((part, i) => (i % 2 ? part : part.replace(PROSE, NEW_DISPLAY))).join('');

/**
 * Renames one text. `prose: true` (Markdown, HTML, locale catalogs) also turns a bare lowercase `tovarna` in a
 * sentence into „Teamwain“; code spans and fenced blocks keep the code form `teamwain`.
 * @param {string} text @param {{ prose?: boolean }} [opts] @returns {string}
 */
export function renameText(text, { prose: isProse = false } = {}) {
  const held = [];
  let t = mask(text, held);
  if (isProse) t = prose(t);
  return unmask(applyRules(t), held);
}

/** Renames a repo-relative path (posix); the preserved names stay. @param {string} path @returns {string} */
export const renamePath = (path) => renameText(path);

/** Prose files: the product name in sentences is „Teamwain“. */
export const isProsePath = (path) => /\.(md|html)$/i.test(path) || /^locales\/.+\.json$/.test(path);

/**
 * Historical records keep the old names (the issue: docs/rozhodnuti, their archive docs/archiv (T102), CHANGELOG entries; docs/plan.md as in the repo-names guard),
 * and this module with its migrate fixtures has to name the old forms.
 */
export const KEEP_PATHS = Object.freeze([/^docs\/rozhodnuti\//, /^docs\/archiv\//, /^docs\/plan\.md$/, /^CHANGELOG/i, /^release-notes/i, /^import\//, /^core\/rename\//, /^scripts\/release\/__tests__\/repo-names\.test\.mjs$/]);
export const isKept = (path) => KEEP_PATHS.some((re) => re.test(path));

/** Upstream parity data: the KEYS are upstream test names and stay, only the values are ours. */
export const VALUES_ONLY_PATHS = Object.freeze([/^docs\/testy-parita-(?:aliasy|vynechano)\.json$/]);
export const isValuesOnly = (path) => VALUES_ONLY_PATHS.some((re) => re.test(path));

/** Renames the string values of a JSON tree, keeping the keys. */
export const renameJsonValues = (node) => {
  if (typeof node === 'string') return renameText(node);
  if (Array.isArray(node)) return node.map(renameJsonValues);
  if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, renameJsonValues(v)]));
  return node;
};

/** Guard check: true when `text` still holds the old word in any form or position (the PRESERVE names excepted). */
export const hasOldName = (text) => /tov[aá]rn/i.test(mask(text, []));
