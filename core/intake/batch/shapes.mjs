// core/intake/batch/shapes.mjs — what says who somebody is by its shape alone (T100e, #1120): contacts, personal numbers, accounts, addresses. Browser and Node.
// Dates, prices, sizes and numbers of orders have shapes of their own and stay; a number behind a word like "IČO" or "Sort code" goes whatever it looks like.
import { knownHeader } from '../xlsx/cells.mjs';
import { abroad, isWholeIban, phonesInRow } from './phones.mjs';
import { commonWord } from './vocabulary.mjs';

/** Dates look like phone numbers; they are looked for first and stay. */
export const DATE = /(?<![\d./-])(?:\d{1,2}[./-] ?\d{1,2}[./-] ?\d{2,4}|\d{4}[./-]\d{1,2}[./-]\d{1,2})(?!\d|[./-]\d)/g;
/** Behind an amount; the "£" of "55633783 £850" belongs to the next one. */
const CURRENCY = String.raw` ?(?:Kč|CZK|€|EUR|\$|USD|£|GBP|zł|PLN|kr)(?![\p{L}\d])`;
/** Is an amount from here on: "850 Kč", "12 850,50 Kč"? "3783 850 Kč" is a number and an amount behind it. */
const AMOUNT = String.raw`(?:\d+|\d{1,3}(?: \d{3})+)(?:,\d{1,2})?`;
/** What says behind an amount that it was paid; "601 111 222 korun" alone stays hidden, so it is no CURRENCY. */
const PAID_IN = String.raw`(?:${CURRENCY}| ?korun[ay]?(?![\p{L}\d])| ?,-)`;
/** A price is no phone number: "120 500 000 Kč", "123.456.789,00"; "601 111 222,602 333 444" and "601 111 222 EUROMONT" are none. */
const PRICE = String.raw`(?!,\d{1,2}(?!\d)|${CURRENCY}| ?,-)`;
/** In front of a phone number: no part of a longer number or a code, but "tel.603…" is one. */
const PHONE_FROM = String.raw`(?<![\p{L}\p{N},/+-])(?<!(?<!\p{L})\.)(?<!(?<!\d ?)[€$£] ?)`;
const phone = (body, after = '') => new RegExp(PHONE_FROM + body + after + PRICE, 'gu');
/** The words in front of a number of a person or a company, and of an account; `NO` = "no.", "č." and the like behind them. */
const NO = String.raw`(?: ?(?:no|nr|num|number|nummer|číslo|č|n°|nº|id))?[.:#]{0,2} {0,2}`;
const ID_WORDS = 'IČO?|DIČ|IČ DPH|NIP|REGON|PESEL|KRS|CIF|NIF|DNI|SIRET|SIREN|CVR|KVK|BSN|CPR|CPF|CNPJ|SSN|UTR|HRB|RČ|r\\. ?č|rodné číslo|tax id|tax|company reg|Org\\.? ?nr|USt-?Id(?:-?Nr)?|Steuer(?:nummer|-?Nr)|St\\.-?Nr|P\\.? ?IVA|partita iva|codice fiscale|personnummer';
const ACCOUNT_WORDS = 'sort code|account|acct|acc|a/c|účet|účtu|konto(?:nummer|-?nr)?|BLZ|bankleitzahl|routing|compte|cuenta|conta|conto|rekening(?:nummer)?|numer konta|tilinumero';
const NUMBER = String.raw`(?:[A-Z]{2,3}[ -]?)?(?:\d{1,6}-\d{7,10}(?:/\d{1,6})*(?!\d)|\d{6,14}(?:[/-](?!\d{3}[ .-]?\d{3}[ .-]?\d{3})\d{1,6})*|\d(?:[ ./-]?\d){4,15}(?![ ./-]?\d)${PRICE})[A-Z]?(?![\p{L}\p{N}])`;
/** A number of a passport may have letters anywhere in it: "C01X00T47". */
const PASS_WORDS = 'passport|(?:cestovní )?pas|občanský průkaz|občanka|číslo (?:pasu|OP)|OP č|(?:Reisepass|(?:Personal)?ausweis)(?:-?(?:Nr|nummer))?|paszport|paspoort|passeport|pasaporte|passaporto';
const SIZE = String.raw`(?!\d+ ?[x×] ?\d)`; // "Pás 1200x800" is a size
const PASS = String.raw`${SIZE}(?=(?:[A-Z]*\d){3})[A-Z0-9]{7,10}`;
/** Is it the number of a document of a person? "Pás" is also a belt, so only such a value counts behind it. */
export const isPass = (value) => new RegExp(`^(?:[A-Z]{0,3}[ -]?\\d(?: ?\\d){5,13}|${PASS})(?![\\p{L}\\p{N}]|${CURRENCY})`, 'iu').test(value.trim());
/** "OP" is also a step of the work, so only the number of an identity card counts behind it. */
export const isCard = (value) => new RegExp(`^(?:\\d{8,9}|[A-Z]{1,3} ?\\d{6,8})(?![\\p{L}\\p{N}]|${CURRENCY})`, 'u').test(value.trim());
/** Only the value behind the words is hidden: the group `v`. */
const behind = (words, value) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?<v>${value})`, 'giu');
const BIRTH = String.raw`(?:nar\.?|naroz(?:en(?:[aoyýáéi]|ého|ému|ým|ou)?|\.)|dat(?:um|\.)? nar(?:ození|\.)|born|d\.?o\.?b\.?|date of birth|birth ?date|geb\.?|geboren|geburtsdatum|née? le|date de naissance|nacid[oa]|fecha de nacimiento|nat[oa] il|data di nascita|nascid[oa]|data de nascimento|geboortedatum|ur\.|urodz(?:on[ya]|\.)|data urodzenia|född|født|fødselsdato|syntynyt|syntymäaika|生年月日|생년월일|出生日期)[ :：]{0,3}(?:(?:dne|on|am|em|el|op|den)[ :]{1,3})?`;
const PHONE_WORDS = 'tel|telefon|phone|mob|mobil|mobile|cell|fax|handy|gsm|tlf|puh';
/** "01-23-45-67-89"; they go whole, because a part that is taken first would leave the rest to nobody. */
const PAIRS = String.raw`\d{2}(?:-\d{2}){2,4}(?:-\d)?(?!\d)(?:[ /]\d{6,10}(?!\d)${PRICE})?`;
/** "1,250.00 GBP", "12/05/2026", and "2 pcs" only behind a sort code alone or with its whole account: "5563 37 pcs" may be a piece of one. */
const NO_ACCOUNT = String.raw`(?!\d{4}-\d\d-\d\d(?!\d)|\d{1,3}(?:,\d{3})+\.\d\d(?!\d)|\d{1,2}/\d{1,2}/(?:19|20)\d\d(?!\d)|(?<=(?:(?<!\d[ -]?)(?:\d[ -]?){5}|(?:\d[ ,;|/–-]{0,3}){13})\d[ ,;|/–-]{1,3})\d{1,3} ?(?:pcs|ks|kus[yů]?|stk|stück)(?![\p{L}\p{N}]))`;
/** Behind a sort code stands the number of the account, written in many ways: every group of digits goes, up to a date or a size. */
const ACCOUNT_END = String.raw`(?:(?:[ /-]|[ ,;|/–-]{1,3}(?=\d{4}))${NO_ACCOUNT}\d{1,10}(?!\d|\. ?\d|,\d{1,2}(?!\d)| ?[x×] ?\d))*(?!\d)`;
/** The account may stand behind what stays there: "40-11-22 12/05/2026 12345678", "40-11-22 678,- 12345678" (the price is taken out by then, see PAID). */
const STAYS = String.raw`(?:\d{1,2}/\d{1,2}/(?:19|20)\d\d|\d{4}-\d\d-\d\d|\d{1,3}(?:,\d{3})*[.,]\d\d|\d{1,3} ?(?:pcs|ks|kus[yů]?|stk|stück)|\u0002+)(?![\p{L}\p{N}])`;
const BEHIND_STAYS = new RegExp(String.raw`^(?:[ ,;|/–-]{0,3}${STAYS})+[ ,;|/–-]{1,3}(?!${STAYS}|${AMOUNT}${PAID_IN})(?=(?:\d[ -]?){4})(?<v>\d{1,10}(?!\d|\. ?\d|,\d{1,2}(?!\d)| ?[x×] ?\d)${ACCOUNT_END})`, 'iu');
/** A Polish telephone with the code of its town looks like four counts in a row of a table ("10 200 25 10"), so it counts behind a word, beside another telephone alone in its cell, or in front of a date (its end was always hidden there). Without that code only beside a telephone or in front of a date with slashes, which hid it before too: "120 50 20" are three counts. */
const TOWN = String.raw`[1-9]\d \d{3} \d{2} \d{2}`;
const TOWNS = new RegExp(String.raw`(?<![\p{L}\d.,/+-])(?<town>[1-9]\d )?[1-9]\d{2} \d{2} \d{2}(?!\d|[ -]\d)${PRICE}`, 'gu'), BETWEEN = /^[ ,;/()]{0,3}(?:\u0002+[ ,;/()]{1,3})?$/;
/** The number of an order; behind a whole account it is no second one: "20-15-85 55633783, 2026-05-12, 2026-0147". */
const ORDER = /^20\d\d-\d{3,4}(?!\d|-)/;
/** Any number or document behind a whole Polish account or a telephone without the sign of its country: "52109010140000074666955509, 22-831-77-02", "…, dowód ABC123456", "420.603.123.456, 831 77 02". Nobody can say what it is, so it goes, also the word in front of a document; dates and what was found are taken out by then. */
const isPolishAccount = (s, cell) => s.kind === 'account' && digits(cell.slice(s.from, s.to)) === 26, isBare = (s, cell) => s.kind === 'phone' && /^42[01][ .-]?\d/.test(cell.slice(s.from, s.to));
/** Behind a label ("Konto:") these two hide the whole value, as every number we do not know there: what follows them is written in too many ways to be told apart. */
export const hidesAll = (s, cell) => isPolishAccount(s, cell) || isBare(s, cell);
const BEHIND_WHOLE = new RegExp(String.raw`(?<![\p{L}\p{N}]|[€$£] ?)(?:\p{Lu}{1,3}[ -]?)?\d(?:[ ./-]?\d){4,40}(?![ ./-]?\d|,\d{1,2}(?!\d)|${PAID_IN})\p{Lu}?(?![\p{L}\p{N}])`, 'gu');
/** Looked for before the dates, because they look like one. */
const FIRST = [
  ['phone', behind(`(?:${PHONE_WORDS}|whatsapp|viber)(?: \\d(?=[:. ]))?${NO}`, PAIRS)],
  ['account', /(?<![\p{L}\d]|\d-)\d{2}([ -]?)\d{4}(?:\1\d{4}){5}(?!\d)/gu], // a Polish account: "47 3852 8341 6762 6322 4769 2540"
  ['phone', behind(`(?:${PHONE_WORDS}|volat|volejte|call)${NO}`, String.raw`(?:48 [4-9]\d{2} \d{3} \d{3}|${TOWN}(?: ${TOWN})*)(?!\d)`)],
  ['account', behind(`sort[ -]code(?: ?\\([^()]{1,12}\\))?${NO}`, String.raw`\d{2}[ -]?\d{2}[ -]?\d{2}${ACCOUNT_END}`)],
  ['account', behind(`(?:${ACCOUNT_WORDS})${NO}`, String.raw`\d{2}-\d{2}-\d{2}${ACCOUNT_END}`)],
  ['id', behind(BIRTH, String.raw`(?:\d{1,2}[./ -]{1,2}(?:\d{1,2}|\p{L}{3,10})[./ -]{1,2}\d{2,4}|\p{L}{3,9} \d{1,2},? \d{4}|\d{4}[./-]\d{1,2}[./-]\d{1,2}|\d{4} ?[年년] ?\d{1,2} ?[月월] ?\d{1,2} ?[日일]?|(?:19|20)\d\d)(?!\d)`)],
];
/** Ends of web addresses. "order.no" is a number of an order, not a page in Norway. */
const ENDS = 'cz|sk|de|at|ch|com|net|org|eu|info|biz|pl|fr|es|it|pt|br|nl|be|lu|se|dk|no|fi|ie|hu|jp|kr|tw|uk|us|ca|au|io|app|dev|shop|store|online|site|email|cloud';
const MONTHS = 'ledna|února|března|dubna|května|máje|června|července|srpna|září|října|listopadu|prosince|januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember';
/** Right behind a number: it goes on as a price, a date, a time or a count, so it is no number of a house ("Oslo 12 500 Kč", "Tichá 12. 5. 2026"). */
export const GOES_ON = new RegExp(String.raw`^(?:[\p{L}\p{N}]|[.,/:'’-]\d|,-|\. ?(?:\d|${MONTHS})| ?(?:${MONTHS}|january|february|march|may|june|july|october|december|mm|cm|m|km|kg|g|t|l|ks|kus|kusy|kusů|h|hod|hodin|dní|dny|let|x|%|Kč|CZK|€|EUR|\$|USD|£|GBP|zł|PLN|kr|pcs|Stk|Stück|Uhr)(?![\p{L}\p{N}]))`, 'iu');
/** Streets named after a day: "28. října 1234/5"; "28. října 2026" and "28. října 14:00" are dates. */
const DAY_STREET = String.raw`\d{1,2}\. ?(?:${MONTHS})`;
const SHAPES = [
  // from the start of the word only, else a thousand digits are read again from each of them; so two addresses stuck together go as one
  ['email', /(?<![\p{L}\p{N}._%+-])(?:[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+)+/gu],
  ['link', /(?:https?:\/\/|www\.)[^\s"'<>]+/gi],
  ['link', new RegExp(String.raw`(?<![\p{L}\p{N}@._/-])(?!(?:order|art|ref|inv|acc|obj|tel|phone)\.no)(?=[\p{N}-]*\p{L})[\p{L}\p{N}][\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.(?:${ENDS})(?![\p{L}\p{N}-])(?:/[^\s"'<>]*)?`, 'giu')],
  ['link', /(?<![\p{L}\p{N}._%+@-])@(?=\p{L})[\p{L}\p{N}._-]{3,40}(?<![.-])/gu], // and one that starts with its sign: "@jannovak"
  ['account', /(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?(?![\p{L}\p{N}])/gu], // IBAN
  ['account', /(?<!\d)(?:\d{4}[ -]){3}\d{1,7}(?!\d)/g], // a card
  ['account', /(?<![\d/-])(?:\d{1,6}-\d{2,10}|\d{6,10})\/\d{4}(?!\d|\/(?!\d{3}[ .-]?\d{3}))/g, (v) => !/^\d{6}\/\d{4}$/.test(v)],
  ['id', /(?<![\d/-])\d{6}\/\d{3,4}(?!\d|\/(?!\d{3}[ .-]?\d{3}))/g],
  ['id', /(?<![\d/-])\d{2,3}\/\d{3}\/\d{4,5}(?![\d/])/g], // a German tax number
  ['id', behind(`(?:${ID_WORDS})${NO}`, NUMBER)],
  ['id', behind(`OP${NO}`, `\\d{8,9}(?!\\d|${CURRENCY})`)], // an identity card; "OP 10" is a step of the work
  ['id', behind(`(?:${PASS_WORDS})${NO}`, `(?:${NUMBER}|${PASS}(?![\\p{L}\\p{N}]))`)],
  ['id', behind(`(?:VAT|TVA|MwSt|USt)(?: ?(?:reg|registration))?[. ]*(?:no|nr|number|id)${NO}`, NUMBER)],
  ['id', behind(`(?:VAT|TVA)${NO}`, String.raw`[A-Z]{2} ?\d(?:[ ./-]?\d){5,12}(?!\d)`)],
  ['account', behind(`(?:${ACCOUNT_WORDS})${NO}`, NUMBER)],
  ['id', /(?<![\p{L}\p{N}-])(?:\d{3}-\d{2}-\d{4}|\d{6}[-+A]\d{3,4}[0-9A-Z]?|\d{8}-?[A-HJ-NP-TV-Z]|\d{3}\.\d{3}\.\d{3}-\d{2}|\d{6}-\d{7}|[A-Z]\d{9}|[A-Z]{2}\d{8,12}|[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z])(?![\p{L}\p{N}-])/gu],
  ['phone', /(?<![\p{L}\p{N},/-])(?<!(?<!\p{L})\.|\d:)(?<!\d (?=00\d ))(?:\+|00|\(0?)\d[\d ()/.-]{6,18}\d(?!\d)/gu],
  ['phone', /(?<![\p{L}\p{N},/-])(?<!(?<!\p{L})\.|\d:)(?<!(?<!\d)\d{2,3} (?=0\d(?!\d|(?: \d\d){4}(?!\d))|0\d\d \d{3}(?!\d| \d{4})))0\d{1,4}(?:[ /.-]?\d{2,4}){2,5}(?![\d-])/gu, (v) => v.replace(/\D/g, '').length >= 8],
  ['phone', phone(String.raw`42[01]([ .-])[2-9]\d{2}\1\d{3}\1\d{3}`, String.raw`(?!\d)`)], // the code of a country without its sign
  ['phone', phone(String.raw`\(?\d{3}\)?[ -]\d{3}[ -]\d{3,4}`, String.raw`(?![\d-]| \d{3})`)],
  ['phone', phone(String.raw`\d{3}\.\d{3}\.\d{3,4}`, String.raw`(?!\d|\.\d)`)],
  ['phone', phone(String.raw`\d{3}([ .-])\d{2}\1\d{2}\1\d{2}`, String.raw`(?!\d|[ .-]\d)`)],
  ['phone', phone(String.raw`\d{3}/\d{3} ?\d{3}`, String.raw`(?![\d/]| \d{3})`)],
  ['phone', phone(String.raw`\d{3}[ -]\d{6}`, String.raw`(?!\d|[ -]\d| ?(?:ks|kus|kusů|pcs|st|stk|stück|kg|g|m|mm|cm|l)(?!\p{L}))`)],
  ['phone', new RegExp(String.raw`(?<=^[\s(]*)${TOWN}(?=[\s).,;]*$)`, 'gu')],
  ['id', /(?<![\p{L}\p{N},/-])(?<!(?<!\p{L})\.)\d{9,16}(?![\p{L}\p{N}-])/gu],
  ['phone', behind(`(?:${PHONE_WORDS})${NO}`, String.raw`\(?\d[\d ()/-]{4,16}\d(?!\d)`)],
  // on a messenger there is a telephone or a nickname; the nickname has a letter in it and comes after all the numbers, it must not take the first digits of one
  ['phone', behind(`(?:whatsapp|viber)${NO}`, String.raw`\(?\d[\d ()/.-]{4,16}\d(?!\d)${PRICE}`), (v) => digits(v) > 6],
  ['link', behind(String.raw`(?:skype|instagram|whatsapp|messenger|viber|discord|linkedin)[ :]{1,3}`, String.raw`@?(?=[\p{L}\p{N}._-]*[\p{N}._])(?=[\p{N}._-]*\p{L})[\p{L}\p{N}][\p{L}\p{N}._-]{2,40}(?<![.-])`)],
  ['address', new RegExp(String.raw`(?<![\p{L}\p{N}.,/-])${DAY_STREET} (?:\d{1,5}/\d{1,5}[a-z]?|(?!(?:19|20)\d\d(?!\d))\d{1,4}[a-z]?(?![:.,]\d| ?(?:ks|kusů|kusy|kus|hod|h|st|stück|uhr|kč|eur|€|kg|g|m|mm|cm|%)(?!\p{L})))(?![\p{L}\p{N}/])`, 'giu')],
  ['address', /(?<![\p{L}\p{N}])(?:[A-Z]{1,2}\d[A-Z\d]? \d[ABD-HJLNP-UW-Z]{2}|[A-Z]\d[A-Z] \d[A-Z]\d)(?![\p{L}\p{N}])/gu], // a British and a Canadian postcode
  // a house number in front, a street that starts with a small letter
  ['address', /(?<![\p{L}\p{N}])\d{1,5}[a-z]? (?:\p{Lu}[\p{L}'.]+ ){1,4}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Way|Court|Square|Close|Boulevard|Blvd)(?!\p{L})\.?/gu],
  ['address', /(?<![\p{L}\p{N}])\d{1,4}(?: ?(?:bis|ter))?,? (?:rue|avenue|av\.|boulevard|bd|place|chemin|allée|impasse|route|quai) [^,;\t]{2,40}/giu],
  ['address', /(?<!\p{L})(?:ulice|ul\.|nám\.|náměstí|tř\.|calle|c\/|via|viale|piazza|rua|avenida|al\.|os\.) ?\p{L}(?:[^,;\t\d]|\d{1,2}\. ?(?=\p{L})){1,40}?\d+(?!\d| \d{3} ?(?:Kč|CZK|€|EUR|zł|PLN))[a-z]?(?:\/\d+[a-z]?)?/giu],
  ['address', /〒 ?\d{3}-\d{4}(?!\d)|(?:東京都|北海道|(?:京都|大阪)府|\p{Script=Han}{2,3}県)[^\s,、]{2,40}|\p{Script=Han}{2,3}[縣市][^\s,，]{0,20}[路街道][^\s,，]{0,20}號?|[가-힣]{1,6}(?:시|도|구) ?[가-힣0-9 ]{0,20}[가-힣]{1,8}[로길] ?\d+(?:-\d+)?/gu],
  // a Japanese postcode without its sign looks like a number of an order ("2026-0147"), so only among Japanese words
  ['address', /(?<![\p{N}\p{Script=Latin}.,/_-])\d{3}-\d{4}(?![\p{N}-])/gu, (v, cell) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(cell)],
  // names in scripts without capital letters: before a polite word, or a short word of its own that starts with a usual surname
  ['name', /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー]{1,8}(?:[ 　][\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー]{1,6})?(?= ?(?:様|さん|氏|殿|先生|小姐|女士))/gu],
  ['name', /(?<!\p{L})[가-힣]{2,4}(?= ?(?:님|씨|선생|대표|과장|대리|부장|사원))/gu],
  ['name', /(?<!\p{L})(?:佐藤|鈴木|高橋|田中|伊藤|渡辺|渡邊|山本|中村|小林|加藤|吉田|山田|佐々木|山口|松本|井上|木村|林|斎藤|斉藤|清水|山崎|森|池田|橋本|阿部|石川|前田|藤田|小川|後藤|岡田|長谷川|村上|近藤|石井)[ 　]?[\p{Script=Han}\p{Script=Hiragana}]{1,3}(?!\p{L})/gu],
  ['name', /(?<!\p{L})[陳林黃張李王吳劉蔡楊許鄭謝郭洪曾邱廖賴周徐蘇葉莊呂江何蕭羅高潘簡朱鍾游彭詹胡施沈余盧梁趙顏柯翁魏孫戴][ 　]?\p{Script=Han}{1,2}(?!\p{L})/gu],
  ['name', /(?<!\p{L})[김이박최정강조윤장임한오서신권황안송류홍전고문양손배백허유남심노하곽성차주우구민진지엄채원천방공현함변염여추][가-힣]{2}(?!\p{L})/gu],
];
/** A postcode with a town; the town has to be a word we do not know ("2026 Objednávka" is none). */
const POSTCODE = /(?<![\p{L}\p{N}.,/-])(?:\d{3} \d{2}|\d{5}(?:-\d{3,4})?|\d{2}-\d{3}|\d{4} ?[A-Z]{2}|\d{4}) +(\p{Lu}[\p{L}'-]+)(?: (?:\p{Lu}[\p{L}'-]+|nad|pod|am|an der|sur|de|la|\d{1,2}(?!\d| \d{3}(?!\d)|[.,/:-]\d|\. ?\d)))*/gu;

const NEXT = String.raw`\+?\d{3}(?:[ .-]?\d{3}){2,3}(?!\d)${PRICE}|\d{3}(?:[ .-]\d{2}){3}(?!\d)|\d{2}(?:-\d{2}){2,4}(?!\d)`;
/** One more telephone right behind a number that is hidden; behind a telephone also only its other end ("603 123 456/457"). */
const NEXT_PHONE = new RegExp(`^(?:\\)? ?[/,] ?(?<v>${NEXT})|(?:-|(?: ?/ ?| \\()(?!20\\d\\d))(?<w>\\d{6,10})(?![\\p{L}\\d]|[./-]\\d))`, 'u'), NEXT_END = new RegExp(String.raw`^ ?\/ ?(?<v>\d{1,4}(?:\/\d{1,4}){0,3}(?!\d)(?:(?![ .,/-]\d)|(?=[,/] ?\d{3}[ .-]?\d{3})))`, 'u');
/** The slash behind a price is no part of the number behind it: "849 CZK/501 615 045". */
const PRICE_SLASH = new RegExp(`(?<=\\d${PAID_IN})/(?=[\\d+(])`, 'gu');
const NEED_DIGITS = new Set(['account', 'id', 'phone']);
const digits = (s) => s.replace(/\D/g, '').length;
/** Stands where a price or a date was: no letter, no digit and no sign. */
const PAID = '\u0002';
/** A telephone in two groups has no bank behind its slash: "0664 5984212/4642 Kč". */
const PHONE_SLASH = /^(?:0[1-9]\d{1,3} \d{6,8}|[2-9]\d{2} \d{6})\/$/;
/** An account or a personal number that is whole in front of its last slash. */
const BANKED = /^(?:(?:\d{1,6}-\d{2,10}|\d{6,10})\/\d{4}|\d{6}\/\d{3})\/$/;
/** The start of a telephone behind another number: "20-15-85 55633783 0905 826 [913 605 Kč]", "(00420 697 574 [376 430 609 Kč]"; behind the slash of an account stands its bank. */
const TORN_PHONE = /(?:(?:^00|(?:[/;,(-] ?|\d{4} )(?:00)?)42[01] (?:\d{3} ){1,2}|(?:^|(?<!\d{6})\/ ?|[;,(-] ?|\d{4} )0[1-9]\d\d (?:\d{3} )?|(?:\d{4}-|\/\d{4} )[2-9]\d\d (?:\d{3} )?)$/;
/** Does the group behind still belong to the number? One more pair of "60 31 23 45 850 €", the other end in "603 123 456/457 850 €", the bank in "9129661088/0800 CZK". When nobody can say, it does: rather a smaller price than a piece of a number. */
function goesOn(whole, rest) {
  const number = whole.replace(/^\(/, ''); // "(01 23 45 67 89 850,-)"
  if (/^\d+,\d{1,2}(?!\d)/.test(rest)) return false;
  if (/^42[01]([ .-])[2-9]\d{2}\1\d{3}\1$/.test(number) && /^\d{3} [1-9]/.test(rest)) return true; // "420 603 123 [456 850 Kč]"
  if (/^48 [4-9]\d{2} \d{3} $/.test(number) && /^\d{3} [1-9]/.test(rest)) return true;
  const next = /^\d+/.exec(rest)?.[0].length, glued = /(\d+)\/$/.exec(number), last = /([ .-])(\d{2,3})([ .-])$/.exec(number);
  if (/(?:(?<!\d)0\d{3} \d{3} \d\d|(?:(?<!\d ?)|(?<=\d{6} |-\d\d ))0\d(?: \d\d){1,3}) $/.test(number) && next === 2) return true; // "20-15-85 55633783; 0664 123 45 [67 850 Kč]"
  if (next === 3 && TORN_PHONE.test(number)) return true;
  if (next === 3 && /(?<!\d ?)\d{6}\/$/.test(number)) return true; // a personal number of nine digits
  if (glued && BANKED.test(number)) return false; // "499187/3986/9787 €"
  if (glued) return (next > 1 && next === glued[1].length) || (next === 4 && glued[1].length > 5) && !(rest[0] !== '0' && PHONE_SLASH.test(number));
  if (next !== 2 || !last || last[1] !== last[3]) return false;
  if (/^0\d(?:\D\d\d)+\D$/.test(number)) return digits(number) < 10; // "01 23 45 67 89"
  const [length, known] = abroad(number), all = length || digits(number); // no number is so long that one more pair would fit behind the last length
  if (known) return all < known;
  return length || number[0] === '0' ? all < (length ? 12 : 11) : last[2].length === 2 && all < 8;
}
/** Can the number be whole without what stands behind it? */
function isWhole(number, kind) {
  if (kind === 'account' && /^[A-Z]{2}\d\d/.test(number)) return isWholeIban(number);
  const all = digits(number), [length, known] = abroad(number);
  if (kind === 'account' && /^\d\d[ -]\d\d[ -]\d\d(?!\d)/.test(number)) return all === 6 || all > 13 || /\d{6}$|^\S{8}(?:-\d+){2,}$/.test(number); // a sort code alone, or with its account
  return length ? length >= (known || 10) : all > (number[0] === '0' && kind !== 'id' ? 8 : kind === 'phone' && /^\d\d-/.test(number) ? 5 : 7);
}
const PAYS = new RegExp(String.raw`(?<![\d.,])\d[\d /]*(?:,\d{1,2})?${PAID_IN}`, 'gu'), priceOnly = (money) => new RegExp(`^[ /,]*(?:[€$£] ?\\d[\\d ,.]*|${AMOUNT}${money})$`, 'u');
const PRICE_ONLY = priceOnly(CURRENCY), PAID_ONLY = priceOnly(PAID_IN);
/** Only what was paid, with a currency. */
export const isPrice = (text) => PRICE_ONLY.test(text.trim());
/** Where a price may start in the text, which ends with it: behind a number that is whole without it. Nobody pays "420 232 701 100 167 CZK", a telephone is in it. */
const startsOf = (text) => [...text.matchAll(/[ /](?=[\d€$£])/g)].map((m) => m.index + 1).filter((at) => PAID_ONLY.test(text.slice(at).trim()) && digits(text.slice(at).replace(/,\d+/, '')) < 10);
/** The end of a value in a shape we do not know, without the price behind it ("AB123456 12 500 Kč"). */
export const beforePrice = (value) => startsOf(value).find((at) => digits(value.slice(0, at)) > 5 && !goesOn(value.slice(0, at), value.slice(at))) ?? value.length;
/** What stands behind the last price of a text. */
const SINCE_PRICE = new RegExp(`(?<=^|${PAID_IN})(?!.*${PAID_IN})`, 'su');
/** "22 781 29 33 [63 176 Kč]" is no "22" in front of "781 29 33 63". */
const POLISH = /^[1-9]\d \d{3} \d\d \d\d$/;
/** The cell without the prices that a number would run into ("603 123 456 850 Kč"): they are found first, so that no rule for a number has to know them. */
function withoutPrices(cell) {
  let out = cell, last = 0;
  for (const m of cell.matchAll(PAYS)) {
    const end = m.index + m[0].length, from = Math.max(last, m.index - 60, end - 120), ways = []; // two numbers and a price are shorter
    for (const at of startsOf(cell.slice(from, end)).map((n) => from + n)) {
      const front = out.slice(from, at).replace(/[ /,–-]+$/, '');
      if (digits(front.slice(front.search(SINCE_PRICE))) < 5) continue; // only another price stands in front of it
      const { found } = numbersIn(front), number = found.find((s) => NEED_DIGITS.has(s.kind) && s.to === front.length);
      if (number && /(?<!\p{L})[ELPS] $/u.test(front.slice(0, number.from)) && /^\d{3} \d/.test(cell.slice(at))) continue; // steel "S 235" in front of a phone number
      if (!number || goesOn(cell.slice(from + number.from, at), cell.slice(at)) || !((number.next && /^\d{1,4}(?:\/\d{1,4})*$/.test(front.slice(number.from))) || isWhole(front.slice(number.from), number.kind))) continue;
      const before = front.slice(0, number.from).trimEnd(), torn = /\d{3}$/.test(before) && !found.some((s) => s.to === before.length); // "603 [123 456 792]"
      ways.push({ at, start: from + number.from, stop: from + front.length, size: digits(front.slice(number.from)), torn });
    }
    // the largest price, unless one more whole number would be in it: "603 123 456, 792 983 613 850 Kč", "603 123 456/604 111 222 850 Kč"
    const fits = (a) => !ways.some((b) => b.at > a.at && b.size > 8 && !b.torn && !(b.start === a.start + 3 && POLISH.test(out.slice(a.start, a.stop)) && !/\d ?$/.test(out.slice(0, a.start))) && b.start >= a.start && (b.start > a.start || a.size < 5)), way = ways.find(fits);
    if (!way) continue;
    out = out.slice(0, way.stop) + PAID.repeat(end - way.stop) + out.slice(end);
    last = end;
  }
  return out;
}
/** "12.34.5678" has the shape of a date, but no such day exists. */
const canBeDate = (v) => { const [a, b, c] = v.match(/\d+/g).map(Number), [d, m] = /^\d{4}/.test(v) ? [c, b] : [a, b]; return Math.min(d, m) <= 12 && Math.max(d, m) <= 31; };
/** What has a shape of its own in one cell, and the dates in it; `free(from, to)` = nothing of that is there. */
export const shapesIn = (cell) => numbersIn(/\d/.test(cell) ? withoutPrices(cell) : cell);
function numbersIn(cell) {
  const found = [], dates = [];
  const over = (list, from, to) => list.filter((s) => from < s.to && to > s.from);
  const free = (from, to) => !over(found, from, to).length && !over(dates, from, to).length;
  const put = (kind, m, next = false) => {
    const text = (m.groups?.v ?? m[0]).trimEnd(), from = m.index + (m.groups?.v ? m[0].length - m.groups.v.length : 0), end = from + text.length;
    let to = end;
    // a number that runs on into a date or another number ends in front of it, it is never let go as a whole
    for (const s of over([...found, ...dates], from, to)) if (s.from > from && ['id', 'phone', 'account'].includes(kind)) to = Math.min(to, from + cell.slice(from, s.from).replace(/[^\p{L}\p{N}]+$/u, '').length);
    if (to > from && free(from, to) && (to === end || digits(cell.slice(from, to)) > 4)) found.push({ kind, from, to, next });
  };
  const numbers = /\d/.test(cell);
  let split = cell.replace(PRICE_SLASH, ';');
  if (numbers) for (const [kind, re] of FIRST) for (const m of cell.matchAll(re)) put(kind, m);
  for (const s of found) if (s.kind === 'account' && !isPolishAccount(s, cell)) { const more = BEHIND_STAYS.exec(cell.slice(s.to)); if (more && !(digits(cell.slice(s.from, s.to)) > 13 && ORDER.test(more.groups.v))) put('account', { 0: more[0], index: s.to, groups: more.groups }); }
  for (const m of split.matchAll(DATE)) if (canBeDate(m[0]) && free(m.index, m.index + m[0].length)) dates.push({ from: m.index, to: m.index + m[0].length });
  for (const d of dates) split = split.slice(0, d.from) + PAID.repeat(d.to - d.from) + split.slice(d.to); // no number goes on through a date: "0664 210 32 05 12/05/2026 603 123 456"
  if (numbers) for (const s of phonesInRow(split)) put(s.kind, { 0: cell.slice(s.from, s.to), index: s.from });
  for (const [kind, re, ok = () => true] of SHAPES) if (numbers || !NEED_DIGITS.has(kind)) for (const m of (NEED_DIGITS.has(kind) ? split : cell).matchAll(re)) if (ok(m[0], cell)) put(kind, m);
  // "603 123 456/604 111 222", "603 123 456/457": more numbers behind a slash or a comma
  if (numbers) for (const s of found) if (NEED_DIGITS.has(s.kind)) { const rest = cell.slice(s.to), m = NEXT_PHONE.exec(rest) ?? (s.kind === 'phone' || (s.kind === 'id' && digits(cell.slice(s.from, s.to)) >= 9) ? NEXT_END.exec(rest) : null); if (m) put('phone', { 0: m[0], index: s.to, groups: { v: m.groups.v ?? m.groups.w } }, true); }
  if (numbers) for (const m of split.matchAll(TOWNS)) if (/^ \u0002/.test(split.slice(m.index + m[0].length)) && (m.groups.town || /^ \d{1,2}(?:\/|\. )/.test(cell.slice(m.index + m[0].length))) || found.some((s) => (m.groups.town ? NEED_DIGITS.has(s.kind) : s.kind === 'phone' || (s.kind === 'id' && digits(cell.slice(s.from, s.to)) === 9)) && (s.to <= m.index ? BETWEEN.test(split.slice(s.to, m.index)) : BETWEEN.test(split.slice(m.index + m[0].length, s.from))))) put('phone', m);
  const whole = found.reduce((end, s) => (s.to < end && hidesAll(s, cell) ? s.to : end), Infinity);
  if (whole < Infinity) {
    let rest = '', at = whole;
    for (const t of found.filter((s) => s.from >= whole).sort((a, b) => a.from - b.from)) { rest += split.slice(at, t.from) + PAID.repeat(t.to - t.from); at = t.to; }
    for (const m of (rest + split.slice(at)).matchAll(BEHIND_WHOLE)) if (!ORDER.test(m[0])) put('id', { 0: m[0], index: whole + m.index });
  }
  for (const m of cell.matchAll(POSTCODE)) if (!commonWord(m[1]) && !knownHeader(m[1])) put('address', m);
  return { found, dates, free };
}
