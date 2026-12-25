// core/intake/xlsx/cells.mjs — addresses, value types, the kind of a column and the pattern of a formula (T73a). Pure.
export const colNumber = (letters) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
export function colLetters(n) {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export function address(ref) {
  const m = /^([A-Z]{1,3})([0-9]{1,7})$/.exec(ref ?? '');
  return m ? { col: colNumber(m[1]), row: Number(m[2]) } : null;
}

const REF = /(?<![A-Za-z0-9_.])(\$?)([A-Z]{1,3})(\$?)([0-9]{1,7})(?![A-Za-z0-9_(!])/g;
/**
 * Cuts a formula into [plain, token, plain, …]; a token is a "string", a 'sheet name'! or a [column] of a table (a quote
 * inside a name is no string). One pass: a name or a column that does not close is not tried again from inside its own run.
 */
export function splitFormula(formula) {
  const parts = [];
  const end = formula.length;
  let from = 0, noName = 0, noColumn = 0;
  for (let i = 0; i < end; i++) {
    const open = formula[i];
    let to = -1;
    if (open === '"' || (open === "'" && i >= noName)) {
      let j = i + 1;
      for (; j < end; j++) {
        if (formula[j] !== open) continue;
        if (formula[j + 1] !== open) break;
        j++;
      }
      if (open === '"') to = Math.min(j + 1, end);
      else if (j < end && formula[j + 1] === '!') to = j + 1;
      else noName = j;
    } else if (open === '[' && i >= noColumn) {
      let j = i + 1;
      while (j < end && formula[j] !== ']' && formula[j] !== '[') j += formula[j] === "'" ? 2 : 1;
      if (formula[j] === ']') to = j + 1;
      else noColumn = j;
    }
    if (to < 0) continue;
    parts.push(formula.slice(from, i), formula.slice(i, to));
    from = to;
    i = to - 1;
  }
  parts.push(formula.slice(from));
  return parts;
}
/** Outside of "strings" and 'sheet names': `=B2*C2` in D2 and `=B3*C3` in D3 give one pattern. */
export function formulaPattern(formula, row, col) {
  return splitFormula(formula).map((part, i) => (i % 2 ? part : part.replace(REF, (_, ac, c, ar, r) =>
    `R${ar ? r : `[${Number(r) - row}]`}C${ac ? colNumber(c) : `[${colNumber(c) - col}]`}`))).join('');
}
/** Text constants of a formula may be personal data: hidden unless values were asked for. */
export const hideStrings = (formula) => splitFormula(formula).map((part, i) => (i % 2 && part[0] === '"' && part !== '""' ? '"…"' : part)).join('');

/** Excel number format -> 'date' | 'money' | 'percent' | null. */
export function formatKind(id, code = '') {
  if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return 'date';
  if ((id >= 5 && id <= 8) || id === 42 || id === 44) return 'money';
  if (id === 9 || id === 10) return 'percent';
  // `[$-405]` is only the language of the format, `[$Kč-405]` is a currency
  const plain = code.replace(/\[\$-[^\]]*\]/g, '');
  const bare = plain.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
  if (/Kč|CZK|€|EUR|\$|£/i.test(plain)) return 'money';
  if (/[ydhs]|m{3}/i.test(bare)) return 'date';
  return bare.includes('%') ? 'percent' : null;
}

const HEADER_KINDS = [
  ['email', /e-?mail/i],
  ['phone', /telefon|phone|mobil|\btel\b/i],
  ['name', /jm[eé]no|p[rř][ií]jmen|name|zam[eě]stnan|z[aá]kazn[ií]k|osoba|kontakt|kunde|mitarbeiter/i],
  ['address', /adres|address|anschrift|ulice|street|m[eě]sto/i],
  ['amount', /cena|[cč][aá]stka|price|amount|total|celkem|plat|mzda|preis|betrag|summe/i],
  ['count', /po[cč]et|mno[zž]stv|count|qty|quantity|anzahl|menge|stav/i],
];
/** The word that replaces a sample value: from the header first, then from the shape of the values. */
export function columnKind(header, type, values) {
  if (values.some((v) => v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))) return 'email';
  const hit = HEADER_KINDS.find(([, re]) => re.test(header))?.[0];
  if (hit) return hit;
  return { number: 'number', money: 'amount', percent: 'percent', date: 'date', boolean: 'boolean' }[type] ?? 'text';
}
/**
 * Common words of tables (cs, en, de): the ONLY names of a file that may be shown without the person asking (columns, and in
 * private.mjs also sheets, ranges, macros). Before adding one: it must say nothing about a person, so no first name or
 * usual surname (May, August, Day, Stock, Price, Lohn) or town (Löhne), and no name of a month.
 */
const BASIC_WORDS = 'id|datum|date|n[aá]zev|k[oó]d|pozn[aá]mka|stav|status|typ|polo[zž]ka|item|zbo[zž][ií]|artikel|jm[eé]no|p[rř][ií]jmen[ií]|name|z[aá]kazn[ií]k|kontakt|e-?mail|telefon|phone|adresa|address|cena|[cč][aá]stka|amount|total|celkem|po[cč]et|mno[zž]stv[ií]|qty|quantity|anzahl|menge|preis|betrag';
const KNOWN_WORDS = [
  BASIC_WORDS,
  'rok|m[eě]s[ií]c|hodiny|sazba|plat|platy|mzda|mzdy|odm[eě]na|odm[eě]ny|dph|sleva|sou[cč]et|jednotka|popis|kategorie|[cč][ií]slo|firma|dodavatel|odb[eě]ratel|klient|klienti|odd[eě]len[ií]|faktura|faktury|objedn[aá]vka|objedn[aá]vky|splatnost|zaplaceno|z[aá]kazn[ií]ci|zam[eě]stnanec|zam[eě]stnanci|doch[aá]zka|p[rř]ehled|souhrn|cen[ií]k|ceny|sklad|polo[zž]ky|nastaven[ií]|rozpo[cč]et|n[aá]klady|v[yý]nosy|v[yý]daje|p[rř][ií]jmy|data',
  'year|month|hours|salary|salaries|wage|wages|tax|vat|discount|unit|description|category|number|company|supplier|customer|customers|client|clients|department|invoice|invoices|order|orders|paid|employee|employees|attendance|summary|overview|settings|budget|costs|revenue|inventory|prices|items|notes',
  'jahr|monat|stunden|gehalt|geh[aä]lter|steuer|mwst|rabatt|summe|einheit|beschreibung|nummer|lieferant|kunde|kunden|abteilung|rechnung|rechnungen|bestellung|bestellungen|bezahlt|mitarbeiter|[uü]bersicht|einstellungen|kosten|preise|daten|notiz',
].join('|');
const HEADER_WORD = new RegExp(`^(?:${KNOWN_WORDS})$`, 'iu');
/** The whole cell must be the name: "Kontakt Jana" or a surname like "Stavinoha" is not one. */
export const knownHeader = (text) => HEADER_WORD.test(text.trim());
const FORM_WORD = new RegExp(`^(?:${BASIC_WORDS}|price)$`, 'iu');
/** A label of a form ("Jméno" above "Telefon"). Only the basic words: "Výnosy" above "Náklady" are rows of a table. Never decides what is shown. */
export const formLabel = (text) => FORM_WORD.test(text.trim());
