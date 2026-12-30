// core/connections/sample-pay.mjs — CH11: the starter app has a sample pay button (hidden until somebody fills in a payment link), so nearly every first step says that it stays as it is. That sentence is no payment work and must not hold the step.
// Turned round after a review (S1): the sentence is left out only when nothing in the whole rest of the step LOOKS like payment work to the lists below. A list of words cannot know every wording: it is the first net, the review of the change is the next one. Two locks: the sentence has one known shape ([the button] + [stays] + [hidden / unchanged], or [leave / do not touch] + [the button])
// and ends its paragraph; and the rest names no money, bank, gate, card, payment file or another button, and no later "it" that can mean this one. In doubt the mention counts: that costs one question, a missed one would start payment work without a person.
// Input: lower case without diacritics (start.mjs `plain`), without the lines the person confirmed and the fixed sections.

/** The files of the starter app that make the payments (templates/starter-app/{web,expo}; a test compares them). A step that changes one of them is always asked about. The one source of the list. */
export const PAYMENT_FILES = Object.freeze(['src/ui/config.ts', 'src/core/payments.ts', 'src/ui/PayButton.tsx']);
/** Does the step change such a file, wherever the app lies in the project? */
export const touchesPayment = (paths) => paths.some((p) => PAYMENT_FILES.some((f) => `/${p}`.toLowerCase().endsWith(`/${f.toLowerCase()}`)));

const any = (...parts) => `(?:${parts.join('|')})`;
const BUTTON = any(
  // cs: "ukazkove tlacitko platby", "stavajici platebni tlacitko", "tlacitko zaplatit"
  `(?:(?:ukazkov|vzorov|stavajic|existujic|soucasn|puvodn|dosavadn|skryt)\\w* ){0,2}${any('tlacitk\\w+ (?:pro |na |k )?(?:platb\\w*|placeni|zaplaceni|zaplatit|platit)', 'platebni\\w* tlacitk\\w+')}(?: (?:ze|v) (?:sablon\\w+|starter\\w*))?`,
  // en: "the starter's sample pay button", "the existing payment button"
  "(?:the |this )?(?:(?:starter(?:'?s)?|template(?:'?s)?|app'?s|sample|demo|example|existing|current|original|hidden) ){0,3}(?:pay|payment|payments|checkout) button",
  // de: "der beispiel-bezahlknopf", "die vorhandene zahlungsschaltflache", "der knopf zum bezahlen"
  `(?:(?:der|den|die|das) )?(?:(?:vorhanden|bestehend|bisherig|versteckt|ausgeblendet)\\w* )?(?:(?:beispiel|muster|demo)[- ]?)?${any('(?:be)?zahl(?:en|ungs?)?[- ]?(?:knopf|button|schaltflache)', '(?:knopf|button|schaltflache) (?:zum |zur |fur (?:die )?)?(?:bezahlen|zahlung(?:en)?)')}`,
);
const CS_STATE = any('skryt\\w*', 'neviditeln\\w*', 'nezmenen\\w*', 'nedotcen\\w*', 'beze? zmen\\w*', 'stejn\\w*', '(?:tak,? )?(?:jak|jako) (?:je|jsou|byl\\w*|dosud|ted|dnes)');
const EN_STATE = any('hidden', 'invisible', 'unchanged', 'untouched', 'the same', 'as (?:it|they) (?:is|are|was|were)', 'as is');
const DE_STATE = any('ausgeblendet', 'versteckt', 'verborgen', 'unsichtbar', 'unverandert', 'unberuhrt', 'gleich', '(?:so,? )?wie (?:er|es|sie|bisher)(?: (?:ist|war|sind))?');
const states = (state, and) => `${state}(?:,? (?:${and} )?${state})?`;
/** "Leave the button" says nothing more only when the clause ends right there: "leave the pay button on" is another wish. */
const BARE = `${any(`(?:po)?nech(?:te|ej|ejte|at)? ${BUTTON}`, `${BUTTON} (?:po)?nech(?:te|ej|ejte|at)?`, `(?:leave|keep) ${BUTTON}`, `(?:lass(?:e|en sie)?|belass(?:e|en sie)?|behalte(?:n sie)?) ${BUTTON}`, `${BUTTON} (?:lassen|belassen|behalten)`)}(?=\\s*\\)?\\s*(?:[.!?;\\n]|$))`;
const SHAPES = any(
  BARE,
  `${BUTTON} ${any('(?:musi |ma )?zusta(?:va|ne|vaji|nou|t)', 'je i nadale')}(?: (?:nadale|dal|porad|stale|zatim))?,? ${states(CS_STATE, 'a')}`,
  `${BUTTON} ${any('se ne(?:z)?meni', 'nemen(?:te|it)?', `nech(?:te|ej|at)? ${states(CS_STATE, 'a')}`)}`,
  `(?:po)?nech(?:te|ej|ejte|at|ava|avame)? ${BUTTON},? ${states(CS_STATE, 'a')}`,
  `${any('nemen(?:te|it)?', 'neupravuj(?:te)?', 'neupravovat', 'nesahej(?:te)? na', 'nesahat na')} ${BUTTON}`,
  `${BUTTON} ${any('(?:still )?(?:stays|remains)', '(?:must|should|will|has to) (?:stay|remain)', 'is (?:left|kept)')} ${states(EN_STATE, 'and')}`,
  `${BUTTON} ${any('does not change', 'is not (?:changed|touched)')}`,
  `(?:leave|keep) ${BUTTON} ${states(EN_STATE, 'and')}`,
  `(?:do not|don't|dont) (?:change|touch|modify) ${BUTTON}`,
  `${BUTTON} ${any('bleibt', 'muss', 'soll')}(?: (?:weiterhin|auch|noch))?,? ${states(DE_STATE, 'und')}(?: bleiben)?`,
  `${BUTTON} wird nicht (?:geandert|verandert|angefasst)`,
  `(?:lass(?:e|en sie)?|belass(?:e|en sie)?) ${BUTTON} ${states(DE_STATE, 'und')}`,
  `${BUTTON} ${any('nicht (?:andern|verandern|anfassen)', `${states(DE_STATE, 'und')} lassen`)}`,
  `(?:andere|andern sie|verandere|verandern sie) ${BUTTON} nicht`,
);
const HERE = '(?: (?:v tomto kroku|in this step|in diesem schritt))?';
/** Before it: the start of the sentence, or a new clause; "check that" is a criterion of the task. */
const LEAD = /(?:^[\s\-*#>\d.)[\]]*(?:\[[ x]\] )?|[,;:(]\s*(?:(?:a|ale|and|but|und|aber) )?| (?:a|and|und|ale|but|aber|-|–|—) |(?:over(?:te|it)?|zkontroluj(?:te)?|check|verify|prufe),? (?:ze|that|dass) )$/;
/** After it: the end of the paragraph or of the item of a list. Only the way to check it may stand there in brackets; a bracket the sentence stands in closes first. */
const TAIL = /^\s*(?:\((?:test|obrazek|picture|bild)(?:: ?\/[\w/-]*)?\)\s*)?(\)\s*)?\.?[^\S\n]*(?:$|\n(?=\s*(?:$|\n|[-*#]|\d+[.)])))/;
/** A condition, or words that turn it round ("fix this: the pay button stays hidden"), in the same sentence before it. */
const TWIST = /\b(?:dokud|do te doby|nez|kdyz|pokud|jakmile|until|till|before|unless|once|when|while|if|bis|bevor|solange|wenn|sobald|falls|oprav\w*|chyb\w*|problem\w*|pravda|zrus\w*|fix\w*|bug|error|wrong|true|stop|fehler\w*|beheb\w*|falsch|stimmt)\b/;
const SUM = '(?:\\d[\\d .,]*(?:kc|czk|korun\\w*|eur\\w*|€|usd|dollars?|gbp|pounds?|\\$|£)|[$€£] ?\\d)', AMOUNT = `(?:${SUM}|castk\\w*|amount|betrag\\w*)`, NEAR = '[^.!?\\n]{0,40}?';
/** Payment work that names neither a payment nor a card: services, and words for paying somebody. The one list for both places that ask (here and TOPICS.payment in start.mjs). An amount or a deposit alone is none: a quote counts with them. */
export const PAY_WORK = Object.freeze([
  'klarna\\w*', 'mollie', 'apple ?pay', 'google ?pay', `iban ${NEAR}(?:qr|${AMOUNT})`, `(?:qr|${AMOUNT}) ${NEAR}iban`, 'subscriptions?', 'predplat\\w*', 'abo(?:s|nnement\\w*)?', `charg(?:e|es|ing) ${NEAR}${SUM}`, 'donat(?:e|es|ions?)',
  'sumup', 'adyen', 'the ?pay', 'barion', 'revolut\\w*', 'venmo', 'square (?:payments?|reader|terminal|pos)', '(?:connect|via|through|with|use|integrate|napoj\\w*|propoj\\w*|pres|verbinde\\w*|uber|mit) square(?! (?:root|met|f[eo]+t|image|button|shape|corner|grid|tile|format))',
  'uhrad\\w*', `qr ${NEAR}(?:prevod\\w*|platb\\w*|${AMOUNT})`, `(?:prevod\\w*|prevest|preved\\w*) (?:castk\\w*|${NEAR}(?:penez\\w*|na ucet|${SUM}))`, `dob(?:it|ij|ij\\w*|iti) ${NEAR}(?:kredit\\w*|zustat\\w*|ucet|${AMOUNT})`, `(?:kredit\\w*|zustat\\w*) ${NEAR}dob(?:it|ij\\w*)`, '(?:z|do) penezenky', `penezen(?:k|c)\\w* ${NEAR}(?:kredit\\w*|zustat\\w*|${SUM})`, 'strh(?:n|av)\\w*',
  `top(?:s|ping|ped)?[ -]?up ${NEAR}(?:wallet|credits?|balance|account|${AMOUNT})`, `deduct\\w* ${NEAR}(?:wallet|balance|account|${AMOUNT})`, `(?:collect|tip|transfer|(?<!\\b(?:a|the|with|of|no) )deposit)(?:s|ing)? (?:\\w+ ){0,3}${SUM}`, '(?:from|into|to) (?:\\w+ )?wallet', 'tip jar',
  'begl(?:eich|ich)\\w*', `belast(?:e|en|et) ${NEAR}(?:kund\\w*|kart\\w*|konto\\w*|${AMOUNT})`, `(?:guthaben|konto) ${NEAR}(?:aufzuladen|aufgeladen|aufladt)`, `lad(?:e|en|t) ${NEAR}guthaben`, 'aufladen', 'trinkgeld\\w*',
]);
/** Signs of money that moves, or of a service that moves it. A price, a tax, a deposit in an offer or an amount is none: a calculator counts with them. */
const MONEY = new RegExp(`\\b(?:${[...PAY_WORK,
  'penez\\w*', 'peniz\\w*', 'bran(?:a|u|y|e|ou|am|ami)', 'bank\\w*', 'iban', 'strh(?:n|av)\\w*', 'inkas\\w*', '(?:vyb[ei]r|uctuj|strhav)\\w* (?:\\w+ ){0,3}(?:\\d[\\d ]*(?:kc|czk|korun\\w*|eur\\w*|€)|castk\\w*)', 'kartou', '(?:z|na) kart[yu]', '(?:cisl\\w*|udaj\\w*) (?:\\w+ )?kart\\w*', 'platebni\\w*', 'predplat\\w*', 'pokladn\\w*', 'koupit', 'nakoup\\w*', 'poplat\\w*',
  'money', 'funds', 'gateway\\w*', 'charg(?:e|es|ed|ing)', 'cards?', 'account number', 'purchas\\w*', 'buy\\w*', 'billing', 'refund\\w*', 'subscri\\w*', 'checkout', 'fees?', 'donat\\w*', 'paid', 'pay', 'pays', 'paying',
  'geld\\w*', 'abbuch\\w*', 'buch(?:t|en) (?:\\w+ ){0,6}ab', 'einzieh\\w*', 'zieh(?:t|en) (?:\\w+ ){0,6}ein', 'konto\\w*', 'kauf(?:en|t)', 'kasse\\w*', 'lastschrift\\w*', 'uberweis\\w*', 'gebuhr\\w*', '(?:mit|per|von) (?:\\w+ )?karte', '\\w*bezahl\\w*', '\\w*zahlung\\w*',
  'payment\\w*', 'paybutton\\w*', 'stripe\\w*', 'paypal\\w*', 'gopay\\w*', 'comgate\\w*', 'klarna\\w*', 'apple ?pay', 'google ?pay', 'src/ui/config\\b',
].join('|')})(?![a-z0-9])`);
/** Another name of the button. One with a name of its own in quotes is another button ("Add"), unless the name is about paying. */
const ANY_BUTTON = /\b(?:tlacit\w*|\w*button\w*|\w*knopf\w*|\w*schaltflache\w*)/;
const QUOTED = /\b(?:tlacitk\w*|buttons?|knopf\w*|schaltflache\w*) ["„“‚‘'`«»]{1,3}([^"„“”‚‘’'`«»\n]{1,40})["“”‘’'`«»]{1,3}|["„“‚‘'`«»]{1,3}([^"„“”‚‘’'`«»\n]{1,40})["“”‘’'`«»]{1,3}[ -](?:tlacitk\w*|buttons?|knopf\w*|schaltflache\w*)/g;
const PAY_NAME = /plat|plac|pay|zahl|checkout|kup|koup|nakup|buy|kauf|order|objedn|bestell|darov|donat|spend/;
/** An "it" with nothing before it that it could mean: at most three words from the start of the sentence, or right behind a verb that changes something. */
const IT = /^(?:\S+ ){0,3}(?:ho|jej|mu|nej|nemu|nim|ihn|ihm)\b|^(?:\S+ ){0,3}(?:it|er)\b/;
const TURNS_IT = /\b(?:zapn|zapin|zapoj|zprovozn|zviditeln|zobraz|ukaz|odkry|odhal|aktiv|povol|spust|pridej|pridat|dopln|vloz|propoj|napoj|zmen|uprav|nahrad|enabl|show|display|reveal|unhide|activat|turn|switch|connect|link|chang|add|replac|make|put|launch|einblend|blend|zeig|mach|schalt|aktivier|freischalt|einschalt|verbind|verknupf|ander|ersetz)\w* (?:\w+ ){0,2}(?:ho|jej|mu|nej|it|ihn|ihm)\b|\b(?:ho|jej|ihn) (?:\w+ ){0,2}(?:zapn|zapoj|zprovozn|zviditeln|zobraz|ukaz|odkry|aktiv|povol|spust|propoj|napoj|zmen|uprav|einblend|zeig|aktivier|freischalt|einschalt|verbind|verknupf)\w*/;
/** The same without the word "it": "Enable that", "Mach sie sichtbar", or a sentence without a subject ("Po prihlaseni se ukaze"). */
const NAMELESS = /\b(?:mach|zeig|blend|schalt|aktivier|verbind|verknupf|ander|ersetz)e? sie\b|\b(?:zapn|zprovozn|zviditeln|zobraz|ukaz|odkry|aktiv|povol|spust|propoj|enabl|show|display|reveal|activat|connect|chang|zeig|aktivier)\w* (?:this|that|to|tohle|das)$|^(?:\S+ ){0,3}(?:se )?(?:ukaze|zobrazi|objevi|zapne|aktivuje|zpristupni)$|\bgo(?:es)? live\b|\b(?:hid(?:e|es|ing)|block(?:s|ing)?|disabl(?:es|ing)) it\b|\b(?:ihn|sie|ho|jej) (?:\w+ ){0,2}(?:versteck|verbirg|ausblend|sperr|blockier|skry|schova|blokuj)\w*|\b(?:skry|schova|blokuj)\w* (?:ho|jej)\b|^(?:\S+ ){0,3}wird (?:sichtbar|aktiv\w*|eingeblendet)$/;
const sentences = (text) => text.split(/[.!?](?=\s|$)|\n/).map((s) => s.replace(/^[\s\-*#>\d.)([\]]*(?:x\] )?/, '')).filter(Boolean);
const unquoted = (text) => text.replace(/["`*„“”‚‘«»]/g, '').replace(/’/g, "'");
const isAboutIt = (s) => [IT, TURNS_IT, NAMELESS].some((r) => r.test(s));

/** The text without the mentions that the sample pay button stays as it is; the whole text when anything else in it may be payment work. */
export function withoutSamplePay(text) {
  const bare = unquoted(text), shape = new RegExp(`(?<![\\w-])${SHAPES}${HERE}(?![\\w-])`, 'g');
  let first = -1, isPlain = true;
  const rest = bare.replace(shape, (found, at) => {
    if (!isPlain) return found;
    const before = bare.slice(bare.lastIndexOf('\n', at - 1) + 1, at).split(/[.!?](?=\s)/).pop(), tail = TAIL.exec(bare.slice(at + found.length));
    if (!tail || (tail[1] && !/\([^()]*$/.test(before)) || !LEAD.test(before) || TWIST.test(before) || sentences(before).some(isAboutIt)) { isPlain = false; return found; }
    if (first < 0) first = at + found.length;
    return ' ';
  });
  if (first < 0 || !isPlain) return text;
  const others = unquoted(text.replace(QUOTED, (all, a, b) => (PAY_NAME.test(a ?? b) ? all : ' '))).replace(shape, ' ');
  return MONEY.test(rest) || ANY_BUTTON.test(others) || sentences(bare.slice(first)).some(isAboutIt) ? text : rest;
}
