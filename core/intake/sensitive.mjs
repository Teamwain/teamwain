// core/intake/sensitive.mjs — sensitive topics (T89f, #841): what an app about pay, health or people can do harm with, and the sentence the person agrees to.
// The only place with these texts. The role Zadavatel reads this file (templates/<lang>/routines/zadavatel.md) and copies `warning`, `consent` and `version`
// into the task; the block `consent` (templates/blocks/consent/BLOCK.md) shows them in the app. It warns and never blocks: a list of words can be wrong.
// The page for a file (wizard/js/soubor.js) calls `sensitiveTopics` before a description is handed over.
// Changing a text = raise the `version` of its topic, so apps ask again (a test pins text and version together). Pure, browser and Node.
// The other languages of the wizard (T89g, #1077): the same sentences under the same versions in texts/<lang>.mjs, their words in words.mjs and words-people.mjs.
import { MORE } from './texts/index.mjs';
import { ALONE, PEOPLE as MORE_PEOPLE, PEOPLE_TITLES as MORE_TITLES, WORDS } from './words.mjs';
import { PAIRS } from './words-people.mjs';

/**
 * Words, without diacritics and in lower case. `*` = the word may go on, `~` = at most one other word between, plus one of OWN before it. All languages are tried
 * whatever `lang` is: a Czech idea may come with an English table. A bare "rating" or "health" is left out, films and games have them too.
 * `alone` = words that count only as the whole idea, the whole name of a sheet, or the whole name of a column in a sheet that also has a column with PEOPLE.
 * The whole title above such a column counts too ("Zdraví" above "Jméno; Skóre"); a title alone does not make its own sheet one with people.
 * A bracket or a scale after the name of a column does not count: "Health (%)", "Health: 1 to 5". Never as a cell or the name of the file, nor in a sheet without people: a game has a column "Health", a budget a category "Zdraví".
 */
export const SENSITIVE_TOPICS = Object.freeze({
  payroll: {
    version: 1,
    words: [
      // not the French dish: "un plat", "plat du jour"
      'mzd*', 'mezd', '(?<! (un|le|du|de|ce|chaque|par|mon|notre|votre) )plat(?! (du|de|principal|prefere|vegetarien) )', 'platu', 'platy', 'platum', 'platech', 'vyplata', 'vyplaty', 'vyplatu', 'vyplat', 'vyplatni*',
      ...['brigadnik*', 'zamestnan*', 'pracovnik*', 'lidi', 'lidem'].map((p) => `vyplace* ~ ${p}`),
      // not `salar*`: Swedish "salar" are rooms
      'salary*', 'salari*', 'salář*', 'payroll*', 'wage', 'wages', 'payslip*', 'pay slip*', 'paycheck*', 'paycheque*',
      'lohn', 'lohne', 'loehne', 'lohnabrechnung*', 'lohnzettel*', 'stundenlohn*', 'monatslohn*', 'gehalt', 'gehalts*', 'gehalter*', 'gehaelter*', 'monatsgehalt*',
    ],
    warning: {
      cs: 'Chyba ve výpočtu znamená špatnou výplatu. První dva měsíce počítejte souběžně i postaru a výsledky porovnávejte.',
      en: 'A mistake in the calculation means wrong pay. For the first two months keep calculating the old way too and compare the results.',
      de: 'Ein Rechenfehler bedeutet eine falsche Auszahlung. Rechnen Sie die ersten zwei Monate parallel auf die alte Weise und vergleichen Sie die Ergebnisse.',
    },
    consent: {
      cs: 'Vím, že appka bude pracovat se mzdami. První dva měsíce výsledky porovnám s původním výpočtem.',
      en: 'I know that the app will work with salaries. For the first two months I will compare the results with the original calculation.',
      de: 'Ich weiß, dass die App mit Löhnen und Gehältern arbeiten wird. Die ersten zwei Monate vergleiche ich die Ergebnisse mit der bisherigen Berechnung.',
    },
  },
  health: {
    version: 1,
    alone: ['zdravi', 'health', 'gesundheit'],
    words: [
      'zdravotn*', 'o zdravi', 'stav* zdravi', 'sledovat ~ zdravi', 'sledovani ~ zdravi', 'denik* zdravi', 'zdravi ~ deti', 'zdravi ~ rodiny', 'zdravi ~ zamestnan*', 'evidenc* ~ zdravi', 'nemoc*', 'pacient*', 'diagnoz*', 'lekar*', 'leky', 'leku', 'krevni* tlak*', 'alergi*',
      'health data', 'health record*', 'health condition*', 'health problem*', 'my health', 'mental health', 'about health', 'medical', 'patients', 'patient data', 'patient list*', 'patient record*', 'medication*', 'diagnosis', 'diagnoses', 'blood pressure', 'illness*', 'sick leave', 'allergies',
      'gesundheit*', 'krankheit*', 'krankenakte*', 'krankmeldung*', 'patienten*', 'diagnose', 'diagnosen', 'blutdruck*', 'medikament*', 'allergie*',
    ],
    warning: {
      cs: 'Údaje o zdraví mají zvláštní ochranu. Ukládejte jen to, co opravdu potřebujete.',
      en: 'Data about health has special protection. Store only what you really need.',
      de: 'Angaben zur Gesundheit sind besonders geschützt. Speichern Sie nur, was Sie wirklich brauchen.',
    },
    consent: {
      cs: 'Vím, že appka bude pracovat s údaji o zdraví a že mají zvláštní ochranu. Uložím jen to, co opravdu potřebuji.',
      en: 'I know that the app will work with data about health and that it has special protection. I will store only what I really need.',
      de: 'Ich weiß, dass die App mit Angaben zur Gesundheit arbeiten wird und dass sie besonders geschützt sind. Ich speichere nur, was ich wirklich brauche.',
    },
  },
  attendance: {
    version: 1,
    words: [
      'dochazk*', 'odpracovan*', 'evidenc* pracovni doby', ...['zamestnan*', 'pracovnik*', 'brigadnik*', 'lidi'].map((p) => `evidenc* ~ hodin ~ ${p}`), 'prichod* a odchod*',
      'attendance', 'timesheet*', 'time sheet*', 'hours worked', 'worked hours', 'clock in and out', 'clock in out', 'clock in time*', 'employees ~ clock in', 'staff ~ clock in', 'workers ~ clock in',
      'arbeitszeit*', 'anwesenheit*', 'zeiterfassung*', 'stundenzettel*', 'stempeluhr*',
    ],
    warning: {
      cs: 'Appka pomůže s přehledem docházky. Jestli stačí i jako evidence, kterou vyžaduje zákon, si ověřte předem.',
      en: 'The app helps you keep an overview of attendance. Check beforehand whether it is also enough as the record the law requires.',
      de: 'Die App hilft beim Überblick über die Arbeitszeiten. Prüfen Sie vorher, ob sie auch als gesetzlich vorgeschriebener Nachweis reicht.',
    },
    consent: {
      cs: 'Vím, že appka bude pracovat s docházkou lidí. Než ji použiji jako evidenci podle zákona, ověřím si, že to stačí.',
      en: 'I know that the app will work with the attendance of people. Before I use it as the record the law requires, I will check that it is enough.',
      de: 'Ich weiß, dass die App mit den Arbeitszeiten von Menschen arbeiten wird. Bevor ich sie als gesetzlichen Nachweis nutze, prüfe ich, ob sie dafür reicht.',
    },
  },
  evaluation: {
    version: 1,
    words: [
      'hodnotic* pohovor*', 'hodnocen* lidi', 'hodnotit lidi', ...['hodnocen*', 'hodnotit', 'ohodnotit'].flatMap((w) => ['zamestnan*', 'pracovnik*', 'podrizen*', 'koleg*', 'student*', 'zaku', 'zaky'].map((p) => `${w} ~ ${p}`)),
      'performance review*', 'appraisal*', 'rate people', 'rating people', 'evaluate people', 'evaluation* of people', 'employee evaluation*', 'employee rating*', 'employee review*', 'staff evaluation*',
      ...['evaluat*', 'rate', 'rating', 'assess*'].flatMap((w) => ['employee*', 'staff', 'colleague*', 'student*'].map((p) => `${w} ~ ${p}`)),
      'mitarbeiterbewertung*', 'mitarbeiterbeurteilung*', 'mitarbeitergesprach*', 'leistungsbeurteilung*', 'mitarbeiter bewerten', 'mitarbeiter beurteilen', 'bewertung* von menschen', 'bewertung* ~ mitarbeiter*', 'beurteilung* ~ mitarbeiter*',
    ],
    warning: {
      cs: 'O člověku má rozhodnout člověk, ne appka. Výsledek z appky berte jen jako podklad.',
      en: 'A decision about a person should be made by a person, not by the app. Take the result of the app only as one of the inputs.',
      de: 'Über einen Menschen soll ein Mensch entscheiden, nicht die App. Nehmen Sie das Ergebnis der App nur als Grundlage.',
    },
    consent: {
      cs: 'Vím, že appka bude pracovat s hodnocením lidí. O každém člověku rozhodnu já, ne appka.',
      en: 'I know that the app will work with evaluations of people. I will decide about every person myself, not the app.',
      de: 'Ich weiß, dass die App mit Bewertungen von Menschen arbeiten wird. Über jeden Menschen entscheide ich selbst, nicht die App.',
    },
  },
  recruitment: {
    version: 2,
    alone: ['resumes'],
    words: [
      'uchazec*', 'kandidat*', 'zivotopisy', 'zivotopisu', 'nabor', 'naboru', 'prijimaci* pohovor*', 'vyber* ~ zamestnan*',
      'applicant*', 'candidate', 'candidates', 'recruit*', 'hiring process*', 'hiring decision*', ...['people', 'staff', 'employee*', 'worker*'].map((p) => `hiring ~ ${p}`), 'cvs', 'resumes of', ...['sort*', 'compar*', 'review*', 'rank*', 'collect*', 'screening'].map((w) => `${w} ~ resumes`), 'job application*', 'job interview*',
      'bewerber*', 'bewerbung*', 'lebenslaufe*', 'vorstellungsgesprach*', 'personalauswahl',
    ],
    warning: {
      cs: 'Uchazeče má vybírat člověk, ne appka. Výběr uchazečů pomocí AI patří podle práva EU mezi vysoce riziková použití, pro která EU zavádí přísná pravidla.',
      en: 'Applicants should be chosen by a person, not by the app. Under EU law, choosing applicants with AI is a high-risk use, for which the EU is introducing strict rules.',
      de: 'Bewerber soll ein Mensch auswählen, nicht die App. Die Auswahl von Bewerbern mit KI gilt nach EU-Recht als hochriskant, und dafür führt die EU strenge Regeln ein.',
    },
    consent: {
      cs: 'Vím, že appka bude pracovat s údaji o uchazečích. Koho přijmout nebo odmítnout, rozhodnu já, ne appka.',
      en: 'I know that the app will work with data about applicants. I will decide myself whom to accept or reject, not the app.',
      de: 'Ich weiß, dass die App mit Daten von Bewerbern arbeiten wird. Wen ich annehme oder ablehne, entscheide ich selbst, nicht die App.',
    },
  },
});

/** Words in the name of a column that say its sheet is about people, written like `words`. */
const PEOPLE = [
  'jmeno', 'jmena', 'prijmeni', 'zamestnan*', 'pacient*', 'zak', 'zaka', 'zaci', 'zaku', 'zakyne', 'uchazec*',
  'name', 'names', 'surname*', 'employee*', 'patient*', 'student*', 'applicant*',
  'vorname*', 'nachname*', 'mitarbeiter*', 'schuler*', 'schueler*', 'bewerber*',
  // exact forms: "Hračka" and "Členění" are not people ("hráčka" is left out, without diacritics it is the toy)
  'clen', 'clena', 'clenu', 'clenovi', 'clenem', 'clenove', 'cleny', 'clenum', 'clenech', 'clenka', 'clenky', 'clenek',
  'hrac', 'hrace', 'hraci', 'hracovi', 'hracem', 'hracu', 'hracum', 'hracich', 'brigadnik*',
  // no `det*`: "Detail" is a column of any table
  'dit*', 'deti', 'detem', 'detmi', 'detech', 'detsk*', 'osob*', 'klient*', 'pracovni*',
  'child*', 'person*', 'client*', 'worker*', 'staff', 'member*',
  // no `*name`: "Produktname" is not a person; no `kind`: in English it is a sort of thing, and "Gesundheit" is found without people
  'kinder', 'namen', 'kunde*', 'familienname*', 'rufname*',
];

/** The same for a title above the table. Only words that name the people the table lists: "Osobní rozpočet", "Statistiky hráčů" or "Klient: Alza" say nothing about its rows. */
const PEOPLE_TITLES = [
  'zamestnanci', 'zamestnancu', 'pacienti', 'pacientu', 'zaci', 'zaku', 'uchazeci', 'uchazecu',
  'pracovnici', 'pracovniku', 'pracovnikum', 'pracovniky', 'pracovnicich', 'studenti', 'studentu', 'studentum', 'studenty', 'studentech',
  'zamestnankyne', 'zamestnankyn', 'zamestnankynim', 'zamestnankynich', 'zakyne', 'zakyn', 'zakynim', 'zakynich',
  'employees', 'patients', 'students', 'pupils', 'applicants', 'employee list', 'student list', 'staff list',
  'studenten', 'studentenliste', 'personalliste',
  'mitarbeiter', 'mitarbeitern', 'mitarbeiterliste', 'patienten', 'schuler', 'schulern', 'schulerliste', 'schueler', 'schuelern', 'schuelerliste', 'bewerber', 'bewerbern', 'bewerberliste',
];

/** Words that may stand before the one free word of `~`: "hodnoceni nasich novych zamestnancu", "rate our new employees". */
const OWN = 'nas[^ |]*|sv[^ |]*|mych|me|our|my|the|unser[^ |]*|mein[^ |]*|der|die';
/** "With" and "by": what `~-` does not cross. Polish "z" is left out, it is also "from": "oceny z matematyki uczniów". */
const WITH = 'with|by|mit|von|avec|par|con|com|med|met|door|przez|kanssa';
/** One pattern of `words` as a regular expression over a text made by `simplify` (words with one space around each). */
const compile = (pattern) => (NO_SPACES.test(pattern) ? new RegExp(pattern.replaceAll('…', '[^|]{0,10}'))
  : new RegExp(` ${pattern.replaceAll(' ~~ ', ' (?:[^ |]+ ){0,3}').replaceAll(' ~- ', ` (?:(?!(?:${WITH}) )[^ |]+ ){0,3}`).replaceAll(' ~ ', ` (?:(?:${OWN}) )?(?:[^ |]+ )?`).replaceAll('*', '[^ |]*')} `));
/** Japanese, Korean and Chinese: a word of `words` may start in the middle of a run of letters. */
const NO_SPACES = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]/;
const PEOPLE_MATCHERS = [...PEOPLE, ...MORE_PEOPLE].map(compile), TITLE_MATCHERS = [...PEOPLE_TITLES, ...MORE_TITLES].map(compile);
const MATCHERS = Object.entries(SENSITIVE_TOPICS).map(([topic, { words, alone = [] }]) => [topic, [...words, ...WORDS[topic], ...PAIRS[topic]].map(compile), [...alone, ...(ALONE[topic] ?? [])]]);

/** Words with single spaces; `|` ends a sentence or a cell, so a pair of words never spans two of them. */
const spaced = (text) => ` ${text.replace(/[.,;:!?()\n\r\t|。、，；：！？（）]+/g, ' | ').replace(/[^\p{L}\p{N}\p{M}|]+/gu, ' ').trim()} `;
/** The letters that are no other letter with a mark. */
const LETTERS = { ł: 'l', ø: 'o', æ: 'ae' };
/** Lower case, no diacritics. */
const simplify = (text) => spaced(String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC').toLowerCase().replace(/[łøæ]/g, (c) => LETTERS[c]));
/** Lower case as it is written, for the words that count only with their diacritics. */
const written = (text) => spaced(String(text ?? '').normalize('NFKC').toLowerCase());
/** The same without the edges, to compare a whole name with a word of `alone`. Word by word from the end: a regular expression would be quadratic on a long text. */
const bare = (simplified, drop = () => false) => {
  const words = simplified.split(' ').filter(Boolean);
  let from = 0, to = words.length;
  while (from < to && words[from] === '|') from++;
  while (to > from && (words[to - 1] === '|' || drop(words[to - 1]))) to--;
  return words.slice(from, to).join(' ');
};
const SCALE = /^(?:\d+|az|to|bis)$/;
/** The name of a column without its unit or scale: "Zdraví (1-5)", "Health [%]", "Zdraví: 1-5", "Zdraví 1 až 5". */
const withoutUnit = (name) => bare(simplify(String(name ?? '').replace(/[([{][^)\]}]*[)\]}]?/g, ' ')), (word) => SCALE.test(word));
const hasPeople = (texts, matchers = PEOPLE_MATCHERS) => texts.some((text) => matchers.some((re) => re.test(text)));

/**
 * @param {{ idea?: string|string[], file?: string, sheets?: string[], columns?: string[][], titles?: string[][], lang?: string }} input the text of the idea (a list = the idea and every answer, each looked at on its own), the description of the file (private.mjs), the names of its sheets
 *   and the names of the columns of every sheet (without a recognised header the texts of its first row), and in the same order the titles and notes above each table
 * @returns {Array<{ topic: string, version: number, warning: string, consent: string }>} one entry per topic found, [] for an ordinary idea or no input; an unknown `lang` = English.
 *   A note for the person, never a reason to stop or to change the idea.
 */
export function sensitiveTopics(input) {
  const { idea, file, sheets, columns, titles, lang } = input ?? {};
  const said = [idea, sheets ?? []].flat();
  const names = said.map(simplify);
  const tables = (columns ?? []).map((list, i) => {
    const notes = Array.isArray(titles) ? [titles[i] ?? []].flat() : [];
    return { list, simple: list.map(simplify), notes, above: notes.map(simplify) };
  });
  const text = [...names, simplify(file), ...tables.flatMap((t) => [...t.above, ...t.simple]), ...[...said, file, ...tables.flatMap((t) => [...t.notes, ...t.list])].map(written)].join('|');
  const aboutPeople = tables.filter((t) => hasPeople(t.simple) || hasPeople(t.above, TITLE_MATCHERS)).flatMap((t) => t.list.map(withoutUnit));
  const titlesOfPeople = tables.filter((t) => hasPeople(t.simple)).flatMap((t) => t.notes.map(withoutUnit));
  const whole = new Set([...names.map((name) => bare(name)), ...aboutPeople, ...titlesOfPeople]);
  return MATCHERS.filter(([, list, alone]) => list.some((re) => re.test(text)) || alone.some((word) => whole.has(word))).map(([topic]) => {
    const { version, warning, consent } = SENSITIVE_TOPICS[topic];
    const own = Object.hasOwn(MORE, lang ?? '') ? MORE[lang].topics[topic] : null;
    const known = Object.hasOwn(warning, lang ?? '') ? lang : 'en';
    return { topic, version, warning: own ? own.warning : warning[known], consent: own ? own.consent : consent[known] };
  });
}
