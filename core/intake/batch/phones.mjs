// core/intake/batch/phones.mjs — telephones that stand one behind another (T100e, #1120): "+49 171 2345678/0664 123 45 67, 603 123 456". Browser and Node. Pure.
// A rule for one number does not know where the next one starts, so a row is read from its first number: where can this one end, and does another one start there?

/** Digits of a whole telephone by the code of its country, the code included. */
const LENGTHS = { 1: 11, 31: 11, 33: 11, 34: 11, 41: 11, 44: 12, 48: 11, 351: 12, 420: 12, 421: 12 };
/** `[digits with the code, digits of a whole one]` of a telephone that starts with the code of a country; 0 = not such a telephone, not known. */
export function abroad(number) {
  const code = /^(?:\+|00)/.test(number) ? number.replace(/\D/g, '').replace(/^00/, '') : '';
  return [code.length, (code && [3, 2, 1].map((n) => LENGTHS[code.slice(0, n)]).find(Boolean)) || 0];
}
/** Letters and digits of a whole IBAN by its country. */
const IBANS = { AD: 24, AT: 20, BE: 16, BG: 22, BR: 29, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GR: 27, HR: 21, HU: 28, IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MT: 31, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24, SM: 27, TR: 26, UA: 29 };
export const isWholeIban = (number) => number.replace(/[^A-Z\d]/g, '').length >= (IBANS[number.slice(0, 2)] ?? Infinity);
/** Without a code: "603 123 456", "603123456", "603 123456", "777 12 34 56", "603/123 456"; a Polish one with the code of its town "22 507 47 67". */
const NINE = /^(?:[1-9]\d \d{3} \d{2} \d{2}|[2-9]\d{2}(?:([ .-]?)\d{3}\1\d{3}|[ .-]\d{6}|([ .-])\d{2}\2\d{2}\2\d{2}|\/\d{3} ?\d{3}))(?!\d)/;
/** The code of a country without its sign: "420 603 123 456". */
const NO_SIGN = /^42[01]([ .-])[2-9]\d{2}\1\d{3}\1\d{3}(?!\d)/;
const FIVE_PAIRS = /^0\d(?:[ .-]\d\d){4}(?!\d)/;
const LONG = /^(?:\+|00?)\d(?:[ ./-]?\(?\d+\)?)*/;
/** The text up to a bracket with a whole telephone in it: "0800 (603 123 456" is a bank and a telephone, but "+49 (0)171 2345678" is one. */
function toBracket(text) { const at = text.indexOf('(', 4); return at > 0 && (text.slice(0, at).replace(/\D/g, '').length > 8 || ends(text.slice(at + 1)).length) ? text.slice(0, at) : text; }
/** Where the telephone at the start of the text may end, the likely one first. */
function ends(text) {
  const nine = NINE.exec(text);
  if (nine) return [...(NO_SIGN.exec(text) ?? []).slice(0, 1), nine[0]].map((x) => x.length);
  const long = LONG.exec(toBracket(text.slice(0, 40)))?.[0];
  if (!long) return [];
  const at = [...long.matchAll(/\d(?!\d)\)?/g)].map((m) => m.index + m[0].length), known = abroad(long)[1], pairs = FIVE_PAIRS.exec(long);
  if (pairs) return [pairs[0].length]; // "01 23 45 67 89"
  return at.filter((end) => { const part = long.slice(0, end), [length] = abroad(part), all = length || part.replace(/\D/g, '').length; return known ? all === known : length ? all > 9 && all < 14 : all > 8 && all < 13; }).reverse();
}
const JOINT = /^\)?(?: ?[/,;|] ?| ?\(|-(?=\+?\d)| (?:a|i|and|und|oder|or|nebo|či|-|–) | )/;
/** "tel.0171…" starts behind a dot, "1.777 …" does not. */
const STARTS = /(?<![\p{L}\p{N},/+-])(?<!(?<!\p{L})\.)(?:\+|0|[2-9]|1(?=\d \d{3} \d\d \d\d(?!\d)))(?=\d)/gu;
/** An account, a personal number or one of a company, in front of a telephone, also a Polish account of 26 digits; an IBAN takes too much, it is cut to its length. */
const OTHER = /(?<![\p{L}\p{N}/+-])(?<!(?<!\p{L})\.)(?:[A-Z]{2}\d{2}(?: ?[A-Z\d]{4}){2,7}(?: ?[A-Z\d]{1,4})?|\d{2}([ -]?)\d{4}(?:\1\d{4}){5}|(?:\d{1,6}-\d{2,10}|\d{6,10})\/\d{4}|\d{6}\/\d{3}(?! \d{3} \d{3})|\d{8,10})(?!\d)/gu;
/** A group of three, or the end of "020-816904", is left behind it, so it probably ended somewhere else. */
const TORN = /^([ .-])\d{3}(?!\d)(?!\1\d{3}\1\d{3}(?!\d)|\1\d{6}(?!\d)|([.-])\d{3}\2\d{3}\2\d{3}(?!\d))|^-\d{6}(?!\d)/;
/** Banks whose code starts with a zero. Behind an account it is no start of a telephone ("2801234567/0800 (603 123 456)", "2801234567/0800 12 500"), and no telephone of a person starts like that. */
const BANK = /^\d{6}\/0(?:[1368]00|710)(?!\d)/;
/** A telephone in groups or with the code of a country ends here, so it is no account: "777 123456/0800 123 456". "12 123457/0800" is a count and an account, "000019-2000145399/0800" an account whose first part is filled up with zeros. */
const PHONE_END = /(?:(?<![\p{L}\p{N},/+-])(?<!(?<!\p{L})\.)(?:[2-9]\d{2}[ .-]\d{6}|0[1-9]\d{0,3}[ .-]\d{6,8})|(?:\+|(?<!\d)00(?!\d{0,4}-\d+$)(?=[1-9]))\d(?:[ .-]?\d){8,13})$/u;
const isPhoneEnd = (cell, at) => PHONE_END.test(cell.slice(Math.max(0, at - 24), at));
/** The telephone behind a number that ends here -> `{ from, more }`, or null; `more` = where other ends of the first number end ("603 123 456/457/604 111 222"). */
function nextTo(cell, at) {
  const found = [], tail = /^(?:\/\d{1,4}(?!\d)){0,3}/.exec(cell.slice(at, at + 20))[0], cuts = [...tail.matchAll(/\/\d+/g)].map((m) => at + m.index + m[0].length);
  for (const more of [at, ...cuts]) {
    const joint = BANK.test(cell.slice(Math.max(0, more - 6), more + 6)) && !isPhoneEnd(cell, more) ? null : JOINT.exec(cell.slice(more, more + 7)), from = more + (joint?.[0].length ?? 0), may = joint ? ends(cell.slice(from, from + 40)) : [];
    if (may.length) found.push({ from, more, torn: TORN.test(cell.slice(from + may[0])) });
  }
  return found.find((x) => !x.torn) ?? found[0] ?? null;
}
/** An account or a personal number behind a telephone: "603 123 456/2801234567/0800", "603 123 456/840216/6564"; "604111222/0800 123 456" are two more telephones. */
const BEHIND = /^\)?(?: ?\/ ?|-| \(?(?=\d+-|\d+\/\d+(?!\d| \d(?!\d*-))))(?!(?:[2-9]\d{8}|0\d{2,3}-\d{6,8})\/0\d{3} \d{3})((?:\d{1,6}-\d{2,10}|\d{6,10})\/\d{4}|\d{6}\/\d{3}(?! \d{3} \d{3}))(?!\d)/;
const accountBehind = (cell, at) => BEHIND.exec(cell.slice(at, at + 30));
/** Puts the accounts that stand from here on in the row -> where they end and the telephone behind them. */
function passAccounts(cell, start, row) {
  let to = start;
  for (let m; (m = accountBehind(cell, to)); ) { to += m[0].length; row.push({ from: to - m[1].length, to, kind: kindOf(m[1]) }); }
  const next = nextTo(cell, to);
  if (next?.more > to) row.push({ from: to + 1, to: next.more });
  return { next };
}
/** All telephones from here on, one behind another, and the accounts between them. */
function rowFrom(cell, start) {
  const row = [];
  for (let from = start; ;) {
    const may = ends(cell.slice(from, from + 40)), own = from + (may.find((e) => nextTo(cell, from + e) || accountBehind(cell, from + e)) ?? may[0]);
    row.push({ from, to: own });
    const { next } = passAccounts(cell, own, row);
    if (!next) return row;
    from = next.from;
  }
}
const kindOf = (number) => (/^\d{6}\//.test(number) ? 'id' : 'account');
/** The shape of an account or of a personal number, the slash of the next number behind it hides it from the rules for one number. */
const ACCOUNT = /^(?:(?:\d{1,6}-\d{2,10}|\d{6,10})\/\d{4}|\d{6}\/\d{3})$/;
const COUNT = /^ [1-9]\d \d{3} \d\d \d\d(?!\d)/;
/** Rows of a table: "10 200 25 10 20 300 15 10". */
const COUNTS = /^[1-9]\d \d{3} \d\d \d\d(?: [1-9]\d \d{3} \d\d \d\d)+(?!\d| \d| ?[/,;(-] ?\+?\d{3})/;
/** Two and more telephones in a row, or one and more behind another number -> `[{ from, to, kind }]`. */
export function phonesInRow(cell) {
  const out = [], ibans = [], free = (at) => ![...out, ...ibans].some((s) => at >= s.from && at < s.to), add = (row) => out.push(...row.map((s) => ({ kind: 'phone', ...s })));
  for (const m of cell.matchAll(OTHER)) {
    const text = m[0], slash = text.indexOf('/'), iban = /^[A-Z]/.test(text) && [...text.matchAll(/[A-Z\d](?![A-Z\d])/g)].map((x) => x.index + 1).find((end) => isWholeIban(text.slice(0, end)));
    if (/^\d{8}$/.test(text) && COUNT.test(cell.slice(m.index + 8))) continue; // an order and its counts
    if (!free(m.index) || (slash > 0 && isPhoneEnd(cell, m.index + slash))) continue; // "642 649942/0136 726 06 70" are two telephones
    if (/^[A-Z]/.test(text)) ibans.push({ from: m.index, to: m.index + (iban || text.length) }); // no telephone starts in it
    // "48704160/0137 480 50 08" is a number of a company and a telephone, "9129661088/0800/603 123 456" an account and a telephone
    const length = [iban || text.length, ...(slash > 7 ? [slash] : [])].find((n) => nextTo(cell, m.index + n) || accountBehind(cell, m.index + n));
    if (!length) continue;
    if (length === text.length && ACCOUNT.test(text)) out.push({ from: m.index, to: m.index + length, kind: kindOf(text) });
    const row = [], { next } = passAccounts(cell, m.index + length, row);
    add(next ? [...row, ...rowFrom(cell, next.from)] : row);
  }
  for (const m of cell.matchAll(STARTS)) {
    const row = free(m.index) && !COUNTS.test(cell.slice(m.index)) && ends(cell.slice(m.index, m.index + 40)).length ? rowFrom(cell, m.index) : [];
    if (row.length > 1) add(row);
  }
  return out;
}
