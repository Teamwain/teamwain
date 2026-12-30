// "Have it repaired" (T168, #1370): the address of a filled-in idea in the project of the app. Pure: no database, no network, no key. The administrator, signed in to GitHub, reads it there and sends it.
// What a colleague wrote is read by the AI that builds, so it always goes as a quotation: every line behind `> `, all of it in a block of code longer than any row of backticks inside.
export const GITHUB = 'https://github.com';
/** The same as FEEDBACK_FORM and FEEDBACK_LIMITS in web/src/core/feedback.ts (a test compares them); a Worker does not load TypeScript. */
export const IDEA = Object.freeze({ template: 'new-idea.yml', field: 'idea', labels: 'teamwain:idea', titlePrefix: 'Idea: ', urlMax: 7000, shrinkStep: 100 });
const FACT_MAX = 80;

const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}(?:_[A-Za-z0-9]{1,38})?\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
/** `owner/name` of a project on GitHub; `owner/..` would lead to another address. */
export const isRepo = (value) => typeof value === 'string' && REPO.test(value);

/** The sign of an e-mail: as typed, wide, or as it stands in an address of a page (`%40`, also encoded again as `%2540`); the dot too. */
const SIGN = '[@＠﹫]', AT = `(?:${SIGN}|%(?:25)*40)`, DOT = '(?:\\.|%(?:25)*2e)', PART = '[^\\s@＠﹫<>()[\\]"`,;:/?=&]';
/** With spaces around the sign only what ends as a domain does: "we meet @ 5" and "100 @ 40.50" are no e-mails, and neither is the file in "error @ main.js:10". */
const FILE = '(?:[\\p{L}\\p{N}-]{1,63}\\.){1,8}(?:[cm]?js|jsx|tsx?|css|html?|json|php|vue)(?![\\p{L}\\p{N}.-])';
const EMAILS = [`${PART}{1,64}${AT}${PART}{1,190}${DOT}[\\p{L}\\p{N}-]{2,}`, `${PART}{1,64}\\s*${SIGN}\\s*(?!${FILE})(?:[\\p{L}\\p{N}-]{1,63}\\.){1,8}\\p{L}[\\p{L}\\p{N}-]{1,62}`].map((shape) => new RegExp(shape, 'giu'));
/** The sender is known exactly, so spaces around the sign and the dots hide nothing. */
const exactly = (email) => new RegExp(email.split('@').map((part) => part.replace(/[^\w]/g, '\\$&').replaceAll('\\.', `\\s*${DOT}\\s*`)).join(`\\s*${AT}\\s*`), 'gi');
/** What a browser would show as the sign, a dot, a space or nothing at all (`&#64;`, `&nbsp;`, `&#8203;`) is written as such, so that it cannot hide an e-mail; every other entity stays as the colleague wrote it. */
const NAMED = { commat: '@', period: '.', nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', shy: '', zwj: '', zwnj: '', lrm: '', rlm: '', zerowidthspace: '' };
const shown = (text) => text.replace(new RegExp(`&(?:amp;)*(?:#(\\d{1,8})|#x([\\da-f]{1,7})|(${Object.keys(NAMED).join('|')}));?`, 'gi'), (all, dec, hex, name) => {
  if (name) return NAMED[name.toLowerCase()];
  const code = dec ? Number(dec) : parseInt(hex, 16), char = code <= 0x10ffff ? String.fromCodePoint(code) : '';
  return /^(?:[@＠﹫.\s]|\p{Cf}|\p{Default_Ignorable_Code_Point})$/u.test(char) ? char : all;
});
/** Text of somebody else without what nobody sees (it could carry a hidden order), without e-mails, and without marks of a hidden comment: the factory looks for its own marks anywhere in the text. */
function harmless(value, email) {
  let text = shown(String(value ?? '').toWellFormed()).replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, '\n').replace(/(?![\n\t])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '');
  if (email) text = text.replace(exactly(email), '[e-mail]');
  for (const shape of EMAILS) text = text.replace(shape, '[e-mail]');
  return text.replace(/<(?=!)/g, '< ').replace(/--(?=!?>)/g, '-- ');
}
/** The name or the version of an app: one short line that cannot leave its `code`. */
const line = (value, email) => [...harmless(value, email).replace(/[\s`]+/g, ' ').trim()].slice(0, FACT_MAX).join('');
const fact = (value, email) => `\`${line(value, email) || '?'}\``;

/** A quotation nothing gets out of. */
export function quote(text) {
  const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return [`${fence}text`, ...text.split('\n'), fence].map((line) => `> ${line}`).join('\n');
}

/** @typedef {{ name?: string|null, at: string, text: string, email?: string }} Report `email` = of the sender, it is left out everywhere */
/** What the AI is asked to do, with the first `n` characters of the report; one text for the address and for copying. */
function taskOf(m, version, t) {
  const all = [...harmless(m.text, m.email)], facts = [[t('repairApp'), m.name], [t('repairAt'), m.at], [t('repairVersion'), version]].map(([label, value]) => `- ${label}: ${fact(value, m.email)}`).join('\n');
  return { size: all.length, first: (n) => `${t('repairTask')}\n\n${facts}\n\n${quote(all.slice(0, n).join(''))}\n${n < all.length ? `\n${t('repairCut')}\n` : ''}` };
}
/** The whole task for copying by hand, when the project of the app is not known. @param {Report} m @param {string} version @param {(key: string) => string} t */
export const repairText = (m, version, t) => { const task = taskOf(m, version, t); return task.first(task.size); };

/**
 * The address, '' when the project of the app is not known. A long text is cut (and it is said) until the address fits.
 * @param {Report} m @param {string} repo of the app the report is about @param {string} version that runs now @param {(key: string) => string} t texts of the office
 */
export function repairUrl(m, repo, version, t) {
  if (!isRepo(repo)) return '';
  const task = taskOf(m, version, t), title = IDEA.titlePrefix + line(m.name, m.email);
  const address = (n, more) => {
    const idea = task.first(n), asked = [['template', IDEA.template], ['labels', IDEA.labels], ['title', title], [IDEA.field, idea], ...(more ? [['body', idea]] : [])]; // `body` = for a project without the form
    return `${GITHUB}/${repo}/issues/new?${asked.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
  };
  let n = task.size, url = address(n, true);
  if (url.length > IDEA.urlMax) url = address(n, false); // the words of the colleague go before the help for a project without the form
  while (url.length > IDEA.urlMax && n > 0) { n = Math.max(0, n - IDEA.shrinkStep); url = address(n, false); }
  return url;
}
