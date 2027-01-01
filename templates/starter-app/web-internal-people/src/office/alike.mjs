// "You already have something like that" (T193, #1399): which apps have words in common with a wish. Only comparing of words: no AI, no network, no database. The caller gives only the apps this person sees anyway.
export const ALIKE_MAX = 3;
const WORD_MIN = 3, WHOLE_MIN = 6, NAME_WEIGHT = 2;

/** Words that say nothing about what an app is for, in the languages of the page and without accents. The longer ones count in their other forms too. */
const COMMON = `
  aby ale ani app apps asi bez bude budou bych bychom byl byla bylo byt chci chceme chtel chtela chteli chybi co dal dobre jak jako jeden jedna jen jeste jsem jsme jsou kazdy kde kdo kdy kdyz ktera ktere ktery mam mame mit moc mohl mohla mohli muze muzeme musi musim musime nam nas nase nebo neco neni nejaka nejaky pak pod podle pokud pomoci pomohla potrebuji potrebujeme pro proc proto pres pri prosim rad rada radi sam snadno take taky tak tam tato ten tento toho tohle tom tomu tuto tyto uz vam vas vase vsechno vsechny vsichni zda
  appka aplikace evidence evidovat firma nastroj prehled program seznam sprava spravovat system tabulka
  about all and any are but can could each every for from has have how into like more need needs not one our should some that the their them there these they this want was what when where which who will with would you your
  application company manage management overview program record software table tool tracking
  aber alle als auch auf aus bei bitte brauche brauchen das dass dem den der des die dies diese durch ein eine einen einer fur haben ich ihr ihre immer ist jede jeder kann kein konnen man mehr mir mit mochte muss nach nicht noch nur oder sein sich sie sind uber und uns unser von vom war was wenn wer wie wir wird wo zum zur
  anwendung firma liste programm ubersicht verwaltung werkzeug`;

/** What a word may end with in one of its forms (sklad, skladu; order, orders; Rechnung, Rechnungen). Anything longer or different is another word: Skladatelé is not a sklad. */
const ENDINGS = new Set(['', ...`a e i o u y ou em am um im ym ech ach ich ych emi ami imi ymi eho emu eme ete ej ova ove ovy ovou ovych ovym ace aci s es ed ing n en er ern`.split(' ')]);
const VOWEL = /^[aeiouy]?$/;

/** Small letters without accents, each word once; no short words, no plain numbers. */
export const wordsOf = (text) => [...new Set(String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].filter((w) => w.length >= WORD_MIN && !/^\p{N}+$/u.test(w));

/** How many letters two words have in common at the beginning, and what is left of each. */
function split(a, b) {
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same += 1;
  return [same, a.slice(same), b.slice(same)];
}
/** Two forms of one word: only their endings differ. Three letters in common are enough only for a vowel at the end (auto, auta). */
function sameForm(a, b) {
  const [same, x, y] = split(a, b);
  return same > WORD_MIN ? ENDINGS.has(x) && ENDINGS.has(y) : same === WORD_MIN && VOWEL.test(x) && VOWEL.test(y);
}
/** The same, or a long word at the beginning of a longer one (Urlaub, Urlaubsantrag). */
export function sameWord(a, b) {
  const [same, x, y] = split(a, b);
  return sameForm(a, b) || (same >= WHOLE_MIN && (!x || !y));
}

/** Words by their first letters: a long wish is compared only with words that can be the same. */
function index(words, same) {
  const groups = Map.groupBy(words, (w) => w.slice(0, WORD_MIN));
  return (word) => (groups.get(word.slice(0, WORD_MIN)) ?? []).filter((w) => same(w, word));
}
const common = index(wordsOf(COMMON), (known, word) => known === word || (known.length > WORD_MIN && sameForm(known, word)));

/** The apps most like the wish, the best first. A word in the name says more than one in "what it is for".
 *  @template {{ name: string, about?: string }} A @param {string} wish @param {A[]} apps @returns {A[]} at most ALIKE_MAX */
export function alike(wish, apps) {
  const inWish = index(wordsOf(wish).filter((w) => !common(w).length), sameWord);
  const hits = (text) => wordsOf(text).flatMap(inWish);
  return apps.map((app) => {
    const name = new Set(hits(app.name)), about = new Set(hits(app.about));
    return { app, score: name.size * NAME_WEIGHT + about.difference(name).size };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, ALIKE_MAX).map((r) => r.app);
}
